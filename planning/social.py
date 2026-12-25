"""Нийгмийн дэд бүтэц: хэрэгцээ → явган хүртээмж → суудлын хуваарилалт → эдэлбэр газар → доод давхрын үйлчилгээ → хувилбар → ашиглалтад оруулах дараалал.

  python -B planning/social.py --plan soft --site A [--embed] [--kinder-rate 95 --school-rate 230]

Тооцооны дараалал
  1. Хэрэгцээ: 1000 хүнд ногдох суудал (норм), өрхөд ногдох цэцэрлэг, сургуулийн тоо (хууль). Загварын таамаг, хорооны насны бүтэц, үлдэх айл,
     хөршийн дутагдалтай зэрэгцүүлнэ.
  2. Явган хүртээмж: барилга бүрээс явган замын сүлжээгээр сургууль, цэцэрлэг хүртэл. Том гудамжаар тасарсан хэсгийг тусад нь тогтооно.
  3. Хуваарилалт (тээврийн бодлого): эхлээд суудалгүй хүүхэд, дараа нь нормын зайнаас хол явах, том гудамж огтлох хүүхэд, эцэст нь нийт явах зай
     хамгийн бага. Суудалгүй хүүхдийг хамгийн ойрын байгууллагад нь нэмж ачааллыг гаргана: хүүхдийн нийлбэр хэрэгцээтэй яг тэнцэнэ.
  4. Эдэлбэр газар: сургуульд өөрийн талбай; цэцэрлэгт барилгыг тойрсон, хашаалж болох сул газрын дээд хэмжээ. Улаан шугам, хөрш барилга, давхар.
  5. Доод давхрын үйлчилгээ: нормын хэмжээ → цэгийн тоо → байршил (p-медиан: хүрээнээс гадуур үлдэх хүн, дараа нь явах замын нийлбэр хамгийн бага).
  6. Хувилбар: төлөвлөснөөр / доод давхрын цэцэрлэг / орон сууцны талбайг шилжүүлэх / хосолсон. Индексээр санал болгоно.
  7. Дараалал: айлын 25, 50, 75, 100 % орсон үед хэрэгтэй суудал.
Зөрчил бүрийг засах арга, командыг «levers» хүснэгтэд өгнө. Нормын шалгалт ямагт төлөвлөгөөний барилгаар (--embed өгвөл доод давхрын цэцэрлэгтэй) хийгдэнэ.
"""
import json, math
from types import SimpleNamespace

import geopandas as gpd, numpy as np, pandas as pd, shapely as sh
from scipy.optimize import linprog
from scipy.sparse.csgraph import dijkstra

from lib import CRS, VARIANTS, Report, csr_matrix, ctx, fmt, lim, main
from norms import fact

NOSEAT, FAR, CROSS = 1e4, 1e3, 300.          # хуваарилалтын жин, м: суудалгүй үлдэх, нормын зайнаас хол явах, том гудамж огтлох
NET, LOBBY, SHIFTS = .7, .15, 2              # үйлчилгээний цэвэр / нийт талбай; доод давхрын орц, шатны хувь; эмч, дугуйлангийн ээлж
GAP = 5.                                     # орон сууцны хана ба цэцэрлэгийн хашааны хооронд үлдээх зурвас, м
KLOT = (1500, 3200)                          # загвар цэцэрлэг болгодог жижиг орон сууцны талбай, м² (analysis/05_scenarios.py)
NAME = {"kinder": "Цэцэрлэг", "school": "Сургууль"}
OPEN = ["park", "court", "pocket"]

OPTIONS = [("embed", False, "дутуу цэцэрлэгийн суудал, тоог шинэ орон сууцны доод давхарт нормын зөвшөөрсөн жижиг цэцэрлэгээр гүйцээх"),
           ("kinder-rate", 0., "1000 хүнд ногдох цэцэрлэгийн суудал (0 = норм)"),
           ("school-rate", 0., "1000 хүнд ногдох сургуулийн суудал (0 = норм)"),
           ("reach", 40., "барилгаас хашаагаар гудамж руу шууд гарах зай, м")]


def whole(v):
    """Хүн, айл, суудлыг бүхэл тоогоор."""
    return fmt(int(round(float(v))))


# ── Явган зам ──
def doors(net, geoms, walls, reach):
    """Барилга → хананаас нь reach м доторх гудамж, замын зангилаанууд; төвөөс нь шулуун, өөр барилга огтлохгүй гарна. → барилга, зангилаа, урт"""
    geoms, c = np.asarray(geoms, object), sh.get_coordinates(sh.centroid(geoms))
    i, j = sh.STRtree(sh.points(net.xy)).query(geoms, predicate="dwithin", distance=reach)
    leg = sh.linestrings(np.stack([c[i], net.xy[j]], 1))
    a, b = sh.STRtree(walls).query(leg, predicate="intersects")
    cut = np.zeros(len(leg), bool); cut[a[sh.distance(walls[b], geoms[i[a]]) > .5]] = True
    lone = np.setdiff1d(np.arange(len(geoms)), i[~cut])                                   # гудамжнаас хол барилга: хамгийн ойрын зангилаа
    far = net.hook(geoms[lone])[0] if len(lone) else np.zeros(0, int)
    return np.r_[i[~cut], lone], np.r_[j[~cut], far], np.r_[sh.length(leg[~cut]), np.linalg.norm(c[lone] - net.xy[far], axis=1)]


def walk(net, homes, places, walls, reach):
    """Явган замын зай ба агаарын зай, м [айлын барилга × байр]; нэг хашаан дахь (reach м-ээс ойр) барилга руу хашаагаар шууд."""
    hi, hn, hl = doors(net, homes, walls, reach); pi, pn, pl = doors(net, places, walls, reach)
    n, P = net.n, len(places)
    g = csr_matrix((np.r_[net.len, net.len, pl], (np.r_[net.a, net.b, n + pi], np.r_[net.b, net.a, pn])), shape=(n + P, n + P))
    d = dijkstra(g, indices=np.arange(n, n + P))
    out = np.full((len(homes), P), np.inf); np.minimum.at(out, hi, (d[:, hn] + hl).T)
    a, b = np.asarray(homes, object), np.asarray(places, object)
    straight = sh.distance(sh.centroid(a)[:, None], sh.centroid(b)[None])
    return np.where(sh.distance(a[:, None], b[None]) < reach, np.minimum(out, straight), out), straight


def islands(plan, roads, geoms):
    """Гудамжаар (roads) бүрэн тасарсан хэсгийн дугаар: хоёр байр өөр хэсэгт байвал тэр гудамжийг заавал огтолно."""
    frame = plan.boundary.buffer(295).boundary
    f = sh.get_parts(sh.polygonize(sh.get_parts(sh.union_all(np.r_[roads.geometry.to_numpy(), [frame]]))))
    out = np.full(len(geoms), -1); i, j = sh.STRtree(f).query(sh.centroid(np.asarray(geoms, object)), predicate="intersects"); out[i] = j
    return out


# ── Хуваарилалт ──
def serve(need, seats, D, cross, far):
    """Хүүхдийг суудалд хуваарилах шугаман бодлого. x — суудалтай хүүхэд [барилга × байгууллага], none — суудалгүй үлдэх, all — суудалгүйг нь ойрынд нь нэмсэн."""
    H, P = D.shape; n = H * P; k = np.arange(n)
    cost = np.minimum(D, 5e3) + FAR * (D > far) + CROSS * cross
    each = csr_matrix((np.ones(n + H), (np.r_[np.repeat(np.arange(H), P), np.arange(H)], np.arange(n + H))), shape=(H, n + H))
    room = csr_matrix((np.ones(n), (np.tile(np.arange(P), H), k)), shape=(P, n + H))
    r = linprog(np.r_[cost.ravel(), np.full(H, NOSEAT)], A_ub=room, b_ub=seats, A_eq=each, b_eq=need, method="highs")
    x, none = r.x[:n].reshape(H, P), r.x[n:]
    everyone = x.copy(); everyone[np.arange(H), cost.argmin(1)] += none
    return {"none": none, "all": everyone, "load": everyone.sum(0), "cross": float(everyone[cross].sum()), "out": float(x[D > far].sum()), "inside": float(x[D <= far].sum() / need.sum()),
            "mean": float((x * np.where(x > 0, D, 0.)).sum() / x.sum())}


def embedded(D, need, left, near, cap, far, seats, count):
    """Доод давхрын цэцэрлэг: суудалгүй хүүхдийг far м дотроос хамгийн олноор авах, бусдын замыг хамгийн их богиносгох барилгыг дараалан нэмнэ.
    seats — дутуу суудал, count — дутуу тоо; cap — барилга бүрийн суудал. → сонгосон барилгууд"""
    left, near, got = left.copy(), near.copy(), []
    while len(got) < (cap > 0).sum():
        wide = need @ ((D <= far) & (near > far)[:, None]); wide[cap == 0] = 0; wide[got] = 0                       # хүрээнээс гадуур үлдсэн хүүхдийг оруулах нь
        if cap[got].sum() >= seats and len(got) >= count and wide.max(initial=0) < .5: break
        gain = np.minimum(np.where(D <= far, left[:, None], 0.).sum(0), cap) + need @ np.maximum(0, near[:, None] - D) / far + wide
        gain[cap == 0] = -1; gain[got] = -1
        j = int(gain.argmax()); got.append(j); near = np.minimum(near, D[:, j])
        o = np.argsort(D[:, j], kind="stable"); before = np.cumsum(left[o]) - left[o]
        left[o] -= np.where(D[o, j] <= far, np.clip(cap[j] - before, 0, left[o]), 0.)
    return got


# ── Газар ──
def fits(geoms, fp):
    """Суурь нь fp м² тэгш өнцөгт барилга талбайд багтах эсэх: урт тэнхлэгийн дагуу, 6 м торын цэг бүрт, загвартай ижил гурван хэлбэрээр."""
    out = np.zeros(len(geoms), bool)
    for i, g in enumerate(geoms):
        pad, c = sh.buffer(g, -2), sh.get_coordinates(sh.minimum_rotated_rectangle(g))
        if pad.is_empty: continue
        side = np.diff(c[:3], axis=0); L = np.hypot(*side.T); u = side[L.argmax()] / L.max(); x0, y0, x1, y1 = sh.bounds(pad)
        X, Y = np.meshgrid(np.arange(x0 + 3, x1, 6), np.arange(y0 + 3, y1, 6)); m = sh.contains_xy(pad, X, Y); at = np.c_[X[m], Y[m]]; sh.prepare(pad)
        for ln in (min(L.max() * .66, fp / 16), math.sqrt(1.6 * fp), math.sqrt(fp)):
            box = np.array([[1, 1], [1, -1], [-1, -1], [-1, 1]]) * [ln / 2, fp / ln / 2] @ np.array([u, [-u[1], u[0]]])
            out[i] |= bool(sh.covers(pad, sh.polygons(at[:, None] + box)).any())
    return out


def plots(plan, F, lanes):
    """Эдэлбэр газар, барилгын суурийн хамт. Өөрийн талбайгүй цэцэрлэгт: барилгатай залгаа ногоон газар + хананаас 6 м зурвас − гудамж, үерийн зурвас, бусад барилгын орчим."""
    own = plan.lots[plan.lots.role != "res"].set_index("lot").geometry
    green = plan.green[plan.green.role.isin([*OPEN, "yard"])].geometry.to_numpy()
    walls, out = np.r_[plan.bld.geometry.to_numpy(), plan.kept.geometry.to_numpy()], []
    for f in F.itertuples():
        if f.lot in own.index:
            out.append(own[f.lot]); continue
        d = sh.distance(walls, f.geometry)
        block = sh.union_all(np.r_[sh.buffer(walls[(d > .5) & (d < 200)], GAP), [lanes, plan.flood]])
        a = sh.union_all(np.r_[sh.buffer(green[sh.distance(green, f.geometry) < 6], .5), [f.geometry.buffer(6)]]).difference(block).union(f.geometry)
        parts = sh.get_parts(a); out.append(parts[sh.area(sh.intersection(parts, f.geometry)).argmax()])
    return np.array(out, object)


def band(rows, x, lo, hi, key):
    """Нормын хүснэгтээс x-д тохирох мөрийн утга; мөр хоорондын завсарт өмнөх (их утгатай) мөр."""
    r = [r for r in rows if r[lo] < x or r is rows[0]]
    return next((q[key] for q in r if q[hi] is not None and x <= q[hi]), r[-1][key])


def reserves(plan, every=False, only=None):
    """Гудамж, замын зурвас. every=False: улаан шугамтай тооцох нь (хашаан доторх орц, үйлчилгээний зам, явган замгүй); only — зөвхөн эдгээр одоогийн зам."""
    L, s, r = plan.par["scenario"]["land"], plan.streets, plan.roads
    s, r = (s[:0], only) if only is not None else (s, r[r.cls != "walk"]) if every else (s[s.cls != "access"], r[r.cls.isin(["arterial", "local"])])
    half = r.hw.map(lambda h: plan.par["roadWidth"].get(h, L["serviceRoadM"])).to_numpy() / 2 + L["roadMarginM"]
    return sh.union_all(np.r_[sh.buffer(s.geometry.to_numpy(), s.width.to_numpy() / 2), sh.buffer(r.geometry.to_numpy(), half)])


# ── Доод давхрын үйлчилгээ ──
def p_median(C, w, n, ok):
    """n цэгийг ok байранд тавьж w·(хамгийн ойрын C) нийлбэрийг хамгийн бага болгоно: дараалсан сонголт, дараа нь солилцоо. → баганын дугаарууд"""
    def pick(best, ban):
        t = w @ np.minimum(C, best[:, None]); t[~ok] = np.inf; t[ban] = np.inf
        return int(t.argmin()), float(t.min())
    on, best, now = [], np.full(len(C), 1e9), np.inf
    for _ in range(min(n, int(ok.sum()))):
        j, now = pick(best, on); on.append(j); best = np.minimum(best, C[:, j])
    moved = len(on) > 0
    while moved:
        moved = False
        for k in range(len(on)):
            rest = on[:k] + on[k + 1:]
            j, t = pick(C[:, rest].min(1) if rest else np.full(len(C), 1e9), rest)
            if t < now - 1e-6: on[k], now, moved = j, t, True
    return on


def settle(D, w, n, ok, far):
    """Цэгийн тоог n-ээс эхэлж, far м-ээс хол үлдэх хүн 1 %-иас дээш хувиар цөөрч байгаа цагт нэмнэ."""
    C = np.minimum(D, 5e3) + FAR * (D > far)
    over = lambda on: w[D[:, on].min(1) > far].sum()
    on = p_median(C, w, n, ok)
    while on and over(on) > 0 and len(on) < ok.sum():
        more = p_median(C, w, len(on) + 1, ok)
        if over(more) > over(on) - .01 * w.sum(): break
        on = more
    return on


# Нэг цэгийн жишиг нийт талбай, м² — ТААМАГЛАЛ. Нормд нэгжийн талбай нь байвал program() тэндээс авна
SIZE = {"sport": 500, "culture": 500, "food": 400, "goods": 300, "elderly": 300, "child": 250, "cafe": 150, "service": 100, "khoroo": 250, "repair": 150, "pharmacy": 80, "bank": 60}
OLD, OLD_M2 = .1, 5.                         # өдрийн төвд зэрэг ирэх ахмадын хувь; нэг суудлын цэвэр талбай, м²


def program(plan, pupils, A):
    """Нормын хэмжээ → [(түлхүүр, нэр, хэмжээ, нэгж, нэгжид ногдох цэвэр м², цэгийн тоо, нэг цэгийн нийт м², радиус м, заалт)]"""
    n, near = plan.pop / 1000, {r["object"]: float(np.max(r["m"])) for r in lim("so.service_radius")["rows"]}
    daily, c, shop = near["local shops, catering, household services, city"], lim("so.clinic"), lim("so.shops")
    visits = c["visits_per_day_per_1000_city"] * n; k = math.ceil(visits / (c["plot_ha_max"] / c["plot_ha_per_100_visits"] * 100))       # нэг төвийн хамгийн их үзлэг
    rooms, load = lim("so.clinic_rooms"), lim("so.clinic_doctor_load"); doctors = math.ceil(visits / k / (np.mean([load["local_adult"], load["local_child"]]) * SHIFTS))
    m2 = rooms["sum_m2_one_of_each"] + (doctors - 1) * rooms["rows"][0]["m2"]
    out = [("clinic", "Өрхийн эрүүл мэндийн төв", visits, "үзлэг/өдөр", m2 * k / visits, k, m2 / NET, near["local clinic, ambulatory"], "so.clinic")]
    seat, desk = lim("so.catering_seat_m2")["cafe_snack_beer_bar"], next(r["m2_per_workplace"] for r in lim("so.office_m2")["rows"] if "administrative-service" in r["staff"])
    for key, label, q, unit, each, far, cid in (
            ("sport", "Биеийн тамирын танхим", np.mean(lim("so.sports")["district_fitness_hall_m2_per_1000"]) * n, "м²", 1., near["fitness centre"], "so.sports"),
            ("culture", "Соёлын төв, номын сан", np.mean(lim("so.culture")["community_centre_m2_per_1000"]) * n, "м²", 1., lim("so.culture")["community_centre_radius_m"], "so.culture"),
            ("food", "Хүнсний дэлгүүр", shop["food_sales_m2_per_1000"] * n, "м² худалдааны", 1., daily, "so.shops"),
            ("goods", "Барааны дэлгүүр", shop["nonfood_sales_m2_per_1000"] * n, "м² худалдааны", 1., daily, "so.shops"),
            ("elderly", "Ахмадын өдрийн төв", A["old"] * n * OLD, "суудал", OLD_M2, daily, None),
            ("child", "Хүүхдийн дугуйлан, хөгжлийн төв", pupils * lim("so.school_extracurricular") / 100 / SHIFTS, "байр", lim("so.kinder_in_housing")["room_m2_per_child"], daily, "so.school_extracurricular"),
            ("cafe", "Нийтийн хоолны газар", lim("so.catering")["seats_per_1000"] * n, "суудал", seat, daily, "so.catering"),
            ("service", "Ахуйн үйлчилгээ", lim("so.household_service")["workplaces_per_1000_city"] * n, "ажлын байр", desk, daily, "so.household_service"),
            ("khoroo", "Хорооны захиргаа, цагдаагийн хэсэг", max(1, round(plan.pop / A["khoroo"])), "байр", 0., lim("so.admin_khoroo")["radius_m"], "so.admin_khoroo"),
            ("repair", "Орон сууцны ашиглалтын алба", math.ceil(plan.pop / lim("so.housing_maintenance")["people_per_object"]), "байр", 0., np.inf, "so.housing_maintenance"),
            ("pharmacy", "Эмийн сан", 1, "цэг", 0., near["pharmacy"], "so.pharmacy"),
            ("bank", "Банк, шуудангийн салбар", math.ceil(plan.pop / np.mean(lim("so.post_bank")["bank_rows"][1]["people_per_branch"])), "цэг", 0., near["post and savings-bank branch"], "so.post_bank")):
        gross = q * each / NET if each else q * SIZE[key]; k = max(1, round(gross / SIZE[key]))
        out.append((key, label, float(q), unit, each, k, gross / k, float(far), cid))
    return out


# ── Оролт ──
def ages(plan):
    """Төслийн хилтэй давхцах хороодын насны бүтэц, 1000 хүнд (5 насны бүлэг дотор жигд гэж үзэв); бага ангийн насныхны хувь; нэг хорооны хүн амын медиан."""
    k = ctx("khoroo"); s = k[k.intersection(plan.boundary).area > 1e4].drop(columns="geometry").sum(numeric_only=True)
    school = .8 * s.a5_9 + s.a10_14 + .6 * s.a15_19
    return {"kinder": (.6 * s.a0_4 + .2 * s.a5_9) / s["pop"] * 1000, "school": school / s["pop"] * 1000, "old": (s.a65_69 + s.a70) / s["pop"] * 1000,
            "primary": (.8 * s.a5_9 + .2 * s.a10_14) / school, "khoroo": float(k["pop"].median())}


def existing(plan, far):
    """Хилээс far м доторх одоогийн улсын сургууль, цэцэрлэг (хүчин чадал, суралцагч), өрхийн эрүүл мэндийн төв."""
    s, k, c = ctx("school_bzd"), ctx("kinder_bzd"), ctx("clinic")
    s = s[(s["type"] == 1) & (s.seats > 0)].assign(kind="school")
    k = k[k["type"] == 1].merge(ctx("kinder")[["name", "seats"]].rename(columns={"seats": "pupils"}), on="name", how="left").assign(kind="kinder")
    c = c[c.name.str.contains("ӨЭМТ|өрх", na=False)].assign(kind="clinic", seats=np.nan, pupils=np.nan)
    g = gpd.GeoDataFrame(pd.concat([d[["kind", "name", "seats", "pupils", "geometry"]] for d in (s, k, c)], ignore_index=True), crs=CRS)
    g = g.assign(dist=g.distance(plan.boundary)).sort_values("dist"); g = g[g.dist <= far]
    return g[(g.kind == "clinic") | ~g.duplicated(["kind", "seats", "pupils"])].reset_index(drop=True)                 # нэг сургуулийн хоёр байр тус бүрт бүх сурагчаа бичсэн


def build(plan, embed=False, kinder_rate=0., school_rate=0., reach=40.):
    R = Report(plan, "social", "Нийгмийн дэд бүтэц", {"embed": embed, "kinder_rate": kinder_rate, "school_rate": school_rate, "reach": reach})
    b, sc, sv, play = plan.bld, plan.par["scenario"], plan.par["service"], lim("so.kinder_playground")
    H, F = (b[m].reset_index(drop=True) for m in (b.role == "res", b.role != "res"))
    flat = plan.lots[(plan.lots.slope < sc["slopeLowRise"]) & (plan.lots.suit >= plan.par["suit"]["okMin"])]; lots = flat[flat.role == "res"].reset_index(drop=True)
    walls = np.r_[b.geometry.to_numpy(), plan.kept.geometry.to_numpy()]
    places = np.r_[F.geometry.to_numpy(), H.geometry.to_numpy(), lots.geometry.to_numpy()]
    D, straight = walk(plan.walk, H.geometry.to_numpy(), places, walls, reach)
    big = plan.roads[plan.roads.cls == "arterial"]
    X, M = ((i[:len(H), None] != i[None, len(H):]) for i in (islands(plan, r, np.r_[H.geometry.to_numpy(), places]) for r in (big, big[big.hw != "tertiary"])))
    T = SimpleNamespace(R=R, plan=plan, H=H, F=F, D=D, straight=straight, X=X, M=M, big=big, flat=flat, lots=lots, A=ages(plan), pop=H["pop"].to_numpy(), hh=H.hh.to_numpy(), nF=len(F), nH=len(H), K={}, gaps=[],
                        play=play["from_3y_m2_per_child"] * (1 - play["reduction_in_built_up_city_pct_max"] / 100))
    for k, own in (("kinder", kinder_rate), ("school", school_rate)):
        at, norm = np.flatnonzero(F.role == k), lim(f"so.{k}_per1000")
        if own: R.assume(f"{k}_rate", f"{NAME[k]}: 1000 хүнд ногдох суудал", own, "суудал", f"сонголтоор өгсөн утга; норм {fmt(norm)}")
        T.K[k] = {"need": T.pop * (own or norm) / 1000, "at": at, "seats": F.seats.to_numpy(float)[at], "far": float(lim(f"so.{k}_radius")["city_m"]),
                  "size": float(sv["kinderSeats"] if k == "kinder" else sv["schoolSeats"][plan.scen]), "fp": float(sv["kinderFp"] if k == "kinder" else sv["schoolFp"][plan.scen])}
    R.assume("reach", "Барилгаас гудамж руу хашаагаар шууд гарах зай", reach, "м", "орцны байршил зурагдаагүй; хананаас энэ зай доторх гудамжны аль ч цэгт өөр барилга огтлохгүй шулуун гарна")
    R.assume("weights", "Хуваарилалтын жин", f"суудалгүй {fmt(NOSEAT)}, хол {fmt(FAR)}, том гудамж {fmt(CROSS)}", "м", "эхлээд суудал, дараа нь нормын зай, дараа нь том гудамж огтлохгүй байх, эцэст нь явах зай гэсэн дараалал")
    T.room, T.cap, T.group = nests(T)
    T.alts, T.best = choices(T); T.cur = T.alts[1 if embed else 0][1]
    demand(T); access(T); land(T); ground(T); proposals(T); phases(T); closing(T)
    return R


def nests(T):
    """Доод давхрын сул талбай, түүнд багтах цэцэрлэгийн суудал: нормын бүлэг, хүүхдийн тоо; залгаа ногоон газарт тоглох зай; том гудамж дагуу барилгад тавихгүй."""
    g, H, green = lim("so.kinder_in_housing"), T.H.geometry.to_numpy(), T.plan.green[T.plan.green.role.isin(OPEN)].geometry.to_numpy()
    size, group = g["children_per_group"], (g["children_per_group"] * g["room_m2_per_child"] + sum(lim("so.kinder_building_m2")["per_group_m2"].values())) / NET
    room = T.H.gfa_com.to_numpy() * (1 - LOBBY); i, j = sh.STRtree(green).query(H, predicate="dwithin", distance=GAP + 1)
    n = np.minimum(np.minimum(g["groups_max"], room // group), np.bincount(i, sh.area(green[j]), len(H)) // (size * T.play))
    n[(n < 2) | (sh.distance(H, reserves(T.plan, only=T.big)) < lim("so.kinder_dist")["red_line_city_m"])] = 0
    T.R.assume("lobby", "Доод давхрын орон сууцны орц, шат, инженерийн өрөөний хувь", LOBBY * 100, "%", "үйлчилгээний талбайгаас хасав; барилгын зураг гараагүй")
    T.R.assume("net", "Үйлчилгээний цэвэр талбайн нийт талбайд эзлэх хувь", NET * 100, "%", "норм цэвэр талбай, суудал, ажлын байрыг л өгдөг; агуулах, коридор, гал тогоо, хана нэмэгдэнэ")
    T.R.assume("nest", "Доод давхрын цэцэрлэгийн доод хэмжээ", 2, "бүлэг", f"нэг бүлэгтэй байгууллага тогоо, эмнэлгийн өрөөгөө дангаар даахгүй; залгаа хашаанд хүүхэд бүрд {fmt(T.play)} м² тоглох газартай барилгыг л сонгов")
    return room, n * float(size), group


# ── Хувилбар ──
def choices(T):
    """Дөрвөн хувилбарыг бүтнээр нь тооцно. → [(нэр, үр дүн)], индекс хамгийн бага хувилбарын дугаар"""
    K, D, X, hh, off = T.K, T.D, T.X, T.hh, T.nF + T.nH
    inside = T.H.lot.to_numpy()[:, None] == T.lots.lot.to_numpy()[None]
    size = K["school"]["size"]; T.compact = band(lim("so.ga_school_plot")["rows"], size, "pupils_min", "pupils_max", "b")
    T.norm = {"school": band(lim("so.school_plot")["rows"], size, "pupils_min", "pupils_max", "m2_per_pupil"),
              "kinder": band(lim("so.kinder_plot")["rows"], K["kinder"]["size"], "places_min", "places_max", "m2_per_place")}
    T.cand = {k: np.flatnonzero((T.lots.area >= K[k]["size"] * m) & fits(T.lots.geometry, K[k]["fp"])) for k, m in (("school", T.compact), ("kinder", T.norm["kinder"]))}

    def run(ls=(), lk=(), grow=False):
        """ls, lk — сургууль, цэцэрлэг болгох орон сууцны талбай; grow — дутууг доод давхрын цэцэрлэгээр гүйцээх."""
        gone = inside[:, [*ls, *lk]].any(1); o = {"ls": list(ls), "lk": list(lk), "got": [], "lost": float(hh[gone].sum()), "at": {}, "seats": {}, "out": {}, "need": {k: v["need"] * ~gone for k, v in K.items()}}

        def assign(k, more, seats):
            o["at"][k], o["seats"][k] = np.r_[o["at"].get(k, K[k]["at"]), more], np.r_[o["seats"].get(k, K[k]["seats"]), seats]
            o["out"][k] = serve(o["need"][k], o["seats"][k], D[:, o["at"][k]], X[:, o["at"][k]], K[k]["far"])
        for k, more in (("kinder", lk), ("school", ls)):
            assign(k, off + np.array(more, int), np.full(len(more), K[k]["size"]))
        if grow:
            need, law = o["need"]["kinder"], math.ceil(hh[~gone].sum() / lim("so.kinder_per_households"))
            o["got"] = embedded(D[:, T.nF:off], need, o["out"]["kinder"]["none"], D[:, o["at"]["kinder"]].min(1), T.cap * ~gone, K["kinder"]["far"], need.sum() - o["seats"]["kinder"].sum(), law - len(o["at"]["kinder"]))
            assign("kinder", T.nF + np.array(o["got"], int), T.cap[o["got"]])
        o["miss"] = {k: float(v["none"].sum()) for k, v in o["out"].items()}
        o["index"] = sum(o["miss"].values()) + .5 * sum(v["out"] for v in o["out"].values()) + o["lost"]
        return o

    def pick(k, ls):
        """Индексийг хамгийн их бууруулах талбайг нэг нэгээр нэмнэ; буурахаа болих эсвэл суудал хүрэлцэхэд зогсоно."""
        on, now = [], run(ls)
        while now["miss"][k] > .5:
            tries = [(run(*((on + [c],) if k == "school" else (ls, on + [c]))), c) for c in T.cand[k] if c not in on + ls]
            t = min(tries, key=lambda t: round(t[0]["index"], 3), default=None)
            if t is None or t[0]["index"] >= now["index"]: break
            now, on = t[0], on + [t[1]]
        return on
    ls = pick("school", []); lk = pick("kinder", ls)
    alts = [("Төлөвлөснөөр", run()), ("Доод давхрын цэцэрлэг нэмэх", run(grow=True)), ("Орон сууцны талбайг сургууль, цэцэрлэг болгох", run(ls, lk)),
            ("Доод давхрын цэцэрлэг нэмж, орон сууцны талбайг сургууль болгох", run(ls, grow=True))]
    return alts, min(range(len(alts)), key=lambda i: round(alts[i][1]["index"], 3))


# ── Үр дүн, нормын шалгалт ──
def demand(T):
    R, plan, K, A, cur, sv, stay = T.R, T.plan, T.K, T.A, T.cur, T.plan.par["service"], T.plan.stay
    ubb = "одоогийн хангамж үнэлэх жишиг (УББ 30-201-09)"
    bases = {"kinder": [("загварын таамаг", sv["kinderPer1000"]), (ubb, lim("so.kinder_per1000_ubb")), ("хорооны одоогийн 2–5 насны хүүхэд", A["kinder"]), ("төлөвлөлтийн норм", lim("so.kinder_per1000"))],
             "school": [("загварын таамаг", sv["schoolPer1000"]), ("төлөвлөлтийн норм", lim("so.school_per1000")), ("хорооны одоогийн 6–17 насны хүүхэд", A["school"]), (ubb, lim("so.school_per1000_ubb"))]}
    rows, T.old, T.law = [], existing(plan, K["school"]["far"]), {}
    for k in K:
        seats, need, n = cur["seats"][k].sum(), K[k]["need"].sum(), len(cur["seats"][k]); per, norm = lim(f"so.{k}_per_households"), lim(f"so.{k}_per1000"); T.law[k] = math.ceil(plan.hh / per)
        rows += [[NAME[k], what, float(v), plan.pop * v / 1000, seats, max(0., plan.pop * v / 1000 - seats)] for what, v in bases[k]]
        R.kpi(f"need_{k}", f"{NAME[k]}: шинэ оршин суугчдад хэрэгтэй суудал", need, "суудал", f"1000 хүнд {fmt(need / plan.pop * 1000)}")
        R.kpi(f"seats_{k}", f"{NAME[k]}: төлөвлөсөн суудал", seats, "суудал", f"{n} байгууллага; хуулийн өрхийн тоогоор {T.law[k]}")
        R.kpi(f"miss_{k}", f"{NAME[k]}: суудалгүй үлдэх хүүхэд", int(round(cur["miss"][k])), "хүүхэд")
        R.check(f"{NAME[k]}: 1000 хүнд ногдох суудал", seats / plan.pop * 1000, ">=", f"so.{k}_per1000", unit="суудал", note=f"{whole(max(0, norm * plan.pop / 1000 - seats))} суудал дутуу")
        R.check(f"{NAME[k]}: нэг байгууллагад ногдох айл", plan.hh / n, "<=", f"so.{k}_per_households", unit="айл", note=f"{whole(plan.hh)} шинэ айлд {T.law[k]} хэрэгтэй, {n} байна")
    R.table("demand", "Суудлын хэрэгцээ ямар суурьтай тооцохоос хамаарах нь", ["Байгууллага", "Суурь", "1000 хүнд", "Хэрэгтэй суудал", "Төлөвлөсөн суудал", "Дутуу суудал"], rows)
    old, visit, rate = T.old, lim("so.clinic")["visits_per_day_per_1000_city"] / 1000, [K[k]["need"].sum() / plan.pop for k in K]
    sums = lambda a, b: [float((g[a] - g[b]).clip(lower=0).sum()) for g in (old[old.kind == k] for k in K)]
    T.short, paid = sums("pupils", "seats"), ctx("school_bzd"); paid = paid[(paid["type"] == 2) & (paid.distance(plan.boundary) <= K["school"]["far"])]
    R.table("groups", "Хэрэгцээ хүн амын бүлгээр", ["Бүлэг", "Хүн", "Айл", "Цэцэрлэгийн суудал", "Сургуулийн суудал", "Өрхийн эмнэлгийн үзлэг, өдөрт"],
            [[what, p, h, *(p * r for r in rate), p * visit] for what, p, h in (("Шинэ оршин суугч", plan.pop, plan.hh), ("Төслийн хилд үлдэх айл", float(stay["pop"].sum()), float(stay.hh.sum())))]
            + [["Хөршийн дутагдал: 500 м доторх улсын байгууллагын суудлаас илүү суралцагч", None, None, *T.short, None], ["Мөн байгууллагуудын сул суудал", None, None, *sums("seats", "pupils"), None],
               ["Хувийн сургуулийн сул суудал (төлбөртэй тул хангамжид тооцоогүй)", None, None, None, float((paid.seats - paid.pupils).clip(lower=0).sum()), None],
               ["Төлөвлөсөн суудал", None, None, *(cur["seats"][k].sum() for k in K), None]])
    R.table("existing", "Хилээс 500 м доторх одоогийн улсын сургууль, цэцэрлэг, өрхийн эрүүл мэндийн төв", ["Төрөл", "Нэр", "Суудал", "Суралцагч", "Ачаалал, %", "Хил хүртэл, м"],
            [[NAME.get(g.kind, "Өрхийн эрүүл мэндийн төв"), g.name_, *((int(g.seats), int(g.pupils), g.pupils / g.seats * 100) if g.kind in NAME else (None,) * 3), g.dist] for g in old.rename(columns={"name": "name_"}).itertuples()])


def access(T):
    R, H, K, cur = T.R, T.H, T.K, T.cur
    share, rows, T.near = (lambda m: float(T.pop[m].sum() / T.pop.sum() * 100)), [], {}
    for k in K:
        o, at, far, rad = cur["out"][k], cur["at"][k], K[k]["far"], lim(f"so.{k}_radius"); d, s = T.D[:, at].min(1), T.straight[:, at].min(1); T.near[k] = share(d <= far)
        rows += [[NAME[k], what, r, share(d <= r), share(s <= r), int((d > r).sum())] for what, r in (("хүйтэн бүсэд 30 % бууруулж болох утга", rad["city_reduced_IIA_m"]), ("том хотын норм", rad["city_m"]), ("мөн нормын 13 дугаар хавсралт", rad["annex13_m"]))]
        R.kpi(f"near_{k}", f"{NAME[k]}: явган {fmt(far)} м дотор амьдрах оршин суугч", T.near[k], "%", f"агаарын зайгаар {fmt(share(s <= far))} %; {fmt(rad['annex13_m'])} м дотор {fmt(share(d <= rad['annex13_m']))} %")
        R.kpi(f"inside_{k}", f"{NAME[k]}: {fmt(far)} м дотор суудалтай хүүхэд", o["inside"] * 100, "%", f"суудалтай хүүхдийн дундаж зам {fmt(o['mean'])} м")
        R.check(f"{NAME[k]} хүртэлх явган зам, хамгийн хол барилгаас", d[T.pop > 0].max(), "<=", f"so.{k}_radius", limit=far, unit="м", where=H.id[(d > far) & (T.pop > 0)], total=int((T.pop > 0).sum()), note=f"оршин суугчдын {fmt(T.near[k])} % нь хүрээнд багтав")
        T.gaps += [{"kind": NAME[k], "role": k, "bld": H.id[i], "dist": float(d[i]), "limit": far, "people": T.pop[i], "noseat": float(o["none"][i])} for i in np.flatnonzero((d > far) & (T.pop > 0))]
    R.table("access", "Явган хүртээмж: хүрээний хязгаар бүрээр", ["Байгууллага", "Хязгаарын үндэс", "Хязгаар, м", "Явган замаар багтсан оршин суугч, %", "Агаарын зайгаар, %", "Гадуур үлдсэн барилга"], rows)
    o, at = cur["out"]["school"], cur["at"]["school"]; T.cross = o["cross"] * T.A["primary"]; m = o["all"] * T.M[:, at]
    R.assume("primary", "Сурагчдын дунд бага ангийн насныхны хувь", T.A["primary"] * 100, "%", "хорооны хүн амын 5 насны бүлгээс 6–10 ба 6–17 насыг жигд хуваарилж гаргав")
    R.kpi("cross", "Том гудамж заавал огтолж сургуульд явах бага ангийн сурагч", int(round(T.cross)), "сурагч", "дундын ба түүнээс дээш ангиллын гудамж; бүх сурагчаар " + whole(o["cross"]))
    R.check("Бага ангийн сурагчийн зам гол гудамжийг нэг түвшинд огтлох", int(round(m.sum() * T.A["primary"])), "<=", "so.school_crossing", limit=0, unit="сурагч", where=H.id[m.sum(1) > .5],
            note=f"гол гудамж гэж зургийн I, II зэргийн замыг авав; дундын ангиллын гудамж огтлох {whole(T.cross)} бага ангийн сурагчид гарц хэрэгтэй")


def land(T):
    R, plan, F, K, cur = T.R, T.plan, T.F, T.K, T.cur
    lanes = reserves(plan); own, geo = plots(plan, F, reserves(plan, True)), F.geometry.to_numpy()
    area, foot, red, school = sh.area(own), F.fp.to_numpy(float), sh.distance(geo, lanes), (F.role == "school").to_numpy()
    gap = np.sort(sh.distance(geo[:, None], np.r_[plan.bld.geometry.to_numpy(), plan.kept.geometry.to_numpy()][None]), axis=1)[:, 1]            # [0] нь өөрөө
    # Сургуулийн дутуу талбайг нөхөж болох ойрын цэцэрлэгт хүрээлэн: том гудамж огтлохгүй, хамгийн ойрын нэг сургуульд
    park, reach, extra = plan.green[plan.green.role.isin(["park", "pocket"])].geometry.to_numpy(), fact("b.social.no_yard", "Дутуу хашааг нөхөх нэмэлт талбай"), np.zeros(len(F))
    park = park[~sh.intersects(park, sh.union_all(own))]
    if len(park):
        cut = islands(plan, T.big, own[school])[:, None] != islands(plan, T.big, park)[None]
        away = np.where(cut, np.inf, sh.distance(own[school][:, None], park[None])); ok = away.min(0) <= reach
        extra[school] = np.bincount(away.argmin(0)[ok], sh.area(park[ok]), school.sum())
    R.assume("park_reach", "Сургуулийн дутуу талбайг нөхөж болох цэцэрлэгт хүрээлэн хүртэлх зай", reach, "м", "нормд «явган явж хүрэх» гэж л заасан (БНбД 31-25-22, 4.5); тоог Норвегийн заавраас авав")
    R.assume("gap", "Орон сууцны хана ба цэцэрлэгийн хашааны хоорондох чөлөөт зурвас", GAP, "м", "орц, цонхны өмнөх зам; цэцэрлэг тусдаа талбайгүй тул хашаалж болох газрын дээд хэмжээг ингэж тогтоов")
    R.assume("red_line", "Одоогийн гудамжны улаан шугам", "замын зурвасын өргөний тал + 2 м", "", "албан ёсны улаан шугамын өгөгдөл байхгүй; шинэ гудамжинд төлөвлөсөн зурвасын хил")
    per, load, catch, mean = area / F.seats.to_numpy(), np.zeros(len(F)), np.zeros(len(F)), np.zeros(len(F))
    for k in K:
        o, D = cur["out"][k], T.D[:, cur["at"][k]]; m = cur["at"][k] < T.nF; i = cur["at"][k][m]
        load[i], catch[i], mean[i] = o["load"][m], np.bincount(D.argmin(1), cur["need"][k], len(m))[m], (o["all"] * D).sum(0)[m] / np.maximum(o["load"][m], 1)
    R.table("facilities", "Төлөвлөсөн сургууль, цэцэрлэг (ачаалалд суудалгүй хүүхдийг хамгийн ойрынд нь нэмсэн)",
            ["Дугаар", "Төрөл", "Давхар", "Суудал", "Эдэлбэр газар, м²", "Нэг суудалд, м²", "Норм, м²", f"{reach} м доторх цэцэрлэгт хүрээлэнг нэмбэл, м²", "Газрын налуу, %", "Улаан шугам хүртэл, м", "Хөрш барилга хүртэл, м",
             "Хүүхэд", "Ачаалал, %", "Ойрын бүх хүүхэд ирвэл, %", "Дундаж зам, м"],
            [[f.id, NAME[f.role], int(f.floors), int(f.seats), area[i], per[i], T.norm[f.role], (area[i] + extra[i]) / f.seats if school[i] else None, float(f.slope), red[i], gap[i],
              int(round(load[i])), load[i] / f.seats * 100, catch[i] / f.seats * 100, mean[i]] for i, f in enumerate(F.itertuples())])
    for k in K:
        m, cap, d = school if k == "school" else ~school, lim(f"so.{k}_capacity"), lim(f"so.{k}_dist"); size, all_, red_min = F.seats[m], int(m.sum()), d["red_line_city_m"]
        top = lim("so.kinder_floors")["seismic_max"] if k == "kinder" else lim("so.school_floors")["intensity_ge7_max" if lim("so.ub_intensity")["intensity_min"] >= 7 else "intensity_le6_max"]
        R.kpi(f"plot_{k}", f"{NAME[k]}: нэг суудалд ногдох эдэлбэр газар, дундаж", area[m].sum() / size.sum(), "м²", f"норм {fmt(T.norm[k])} м²" + ("; хашаалж болох дээд хэмжээ" if k == "kinder" else ""))
        R.check(f"{NAME[k]}: нэг суудалд ногдох эдэлбэр газар, хамгийн бага", per[m].min(), ">=", f"so.{k}_plot", limit=T.norm[k], unit="м²", where=F.id[m & (per < T.norm[k])], total=all_,
                note=f"нийт {fmt(area[m].sum() / 1e4)} га байна, нормоор {fmt(size.sum() * T.norm[k] / 1e4)} га" + ("; тусдаа талбай заагаагүй тул барилгатай залгаа хашаалж болох газар" if k == "kinder" else ""))
        R.check(f"{NAME[k]}: улаан шугамаас барилга хүртэл, хамгийн бага", red[m].min(), ">=", f"so.{k}_dist", limit=red_min, unit="м", where=F.id[m & (red < red_min)], total=all_)
        R.check(f"{NAME[k]}: давхрын тоо", int(F.floors[m].max()), "<=", f"so.{k}_floors", limit=top, unit="давхар", where=F.id[m & (F.floors > top)], total=all_, note="Улаанбаатар газар хөдлөлийн 7 ба түүнээс дээш балын бүс")
        if k == "school": R.check("Сургууль: нэг барилгын сурагч", int(size.max()), "<=", "so.school_capacity", limit=cap["pupils_max_single_building"], unit="сурагч"); continue
        R.check("Цэцэрлэг: нэг барилгын хүчин чадал", int(size.min()), "between", "so.kinder_capacity", limit=[cap["places_min_multistorey"], cap["places_max_fire_class_I_II"]], unit="суудал", note="тусдаа барилга")
        R.check("Цэцэрлэг: хөрш барилга хүртэл, хамгийн бага", gap[m].min(), ">=", "so.kinder_dist", limit=d["adjacent_building_m"], unit="м", where=F.id[m & (gap < d["adjacent_building_m"])], total=all_)
        sport = [next(sum(r["grounds_m2"]) for r in lim("so.kinder_sportground")["rows"] if n <= r.get("places_max", 1e9)) for n in F.seats]; play = (area - foot - sport) / F.seats
        R.check("Цэцэрлэг: нэг хүүхдэд ногдох тоглоомын талбай, хамгийн бага", max(0., play[m].min()), ">=", "so.kinder_playground", limit=T.play, unit="м²", where=F.id[m & (play < T.play)], total=all_, note="сул газраас нормын спортын талбайг хассан; барилгажсан хотод зөвшөөрөх бууралттай хязгаар")
        side = m & (sh.distance(own, reserves(plan, only=T.big[T.big.hw != "tertiary"])) < 1)
        R.check("Цэцэрлэгийн газар гол гудамжтай шууд залгах", int(side.sum()), "<=", "so.kinder_no_arterial", limit=0, unit="ш", where=F.id[side], total=all_, note="зургийн I, II зэргийн зам")
    g, free = lim("so.school_sportground"), area - foot
    need = np.array([next(v for c, v in zip(g["columns"], g["rows"][0]["m2"]) if c.startswith("full") and (c.endswith("+") or n <= int(c.split("/")[1]))) for n in F.seats])
    R.check("Сургууль: барилгагүй газар спортын талбайд хүрэлцэх, хамгийн бага", free[school].min(), ">=", "so.school_sportground", limit=int(need[school].max()), unit="м²", where=F.id[school & (free < need)], total=int(school.sum()),
            note="багтахгүй бол спортын бүсийг явган хүрэх тусдаа талбайд гаргаж болно (БНбД 31-25-22, 4.5)")
    for k, m in (("school", school), ("kinder", ~school)):
        q, text = F[m], f"Шинэ {NAME[k].lower()}"
        R.qty(k, text, len(q), "ш"); R.qty(f"{k}_seats", f"{text}, суудал", int(q.seats.sum()), "суудал"); R.qty(f"{k}_m2", f"{text}, барилгын нийт талбай", float(q.gfa.sum()), "м²"); R.qty(f"{k}_yard", f"{text}, гадаа талбайн тохижилт", float(free[m].sum()), "м²")
    T.per, T.area = per, area
    pts = [(NAME[f.role], f.id, True, "тусдаа барилга", "", f.seats, load[i], per[i], sh.point_on_surface(f.geometry)) for i, f in enumerate(F.itertuples())]
    pts += [(NAME["kinder"], T.H.id[i], True, "орон сууцны доод давхар", "", T.cap[i], n, None, sh.point_on_surface(T.H.geometry[i])) for i, n in zip(cur["got"], cur["out"]["kinder"]["load"][len(cur["seats"]["kinder"]) - len(cur["got"]):])]
    pts += [(NAME[g.kind], "", False, "одоогийн", g.name_, g.seats, g.pupils, None, sh.centroid(g.geometry)) for g in T.old[T.old.kind != "clinic"].rename(columns={"name": "name_"}).itertuples()]
    q = gpd.GeoDataFrame(pts, columns=["kind", "bld", "new", "form", "name", "seats", "assigned", "m2_seat", "geometry"], geometry="geometry", crs=CRS)
    R.layer("social_school", q.assign(seats=q.seats.astype(int), assigned=q.assigned.round(), load_pct=q.assigned / q.seats * 100))


def spots(geom, n):
    """Барилгын урт тэнхлэг дагуу n цэг: нэг барилга дахь үйлчилгээнүүд зурагт давхцахгүй."""
    c = sh.get_coordinates(sh.minimum_rotated_rectangle(geom)); a = int(np.linalg.norm(c[1] - c[0]) > np.linalg.norm(c[2] - c[1]))
    axis = sh.linestrings([(c[a] + c[a + 1]) / 2, (c[a + 2] + c[(a + 3) % 4]) / 2])
    return sh.get_point(sh.shortest_line(geom.buffer(-1), sh.line_interpolate_point(axis, (np.arange(n) + .5) / n, normalized=True)), 0)


def ground(T):
    """Доод давхрын сул талбайд нормын үйлчилгээг байрлуулж, хүрээ, хэмжээг эцсийн байрлалаас дахин хэмжинэ."""
    R, H, cur, A, G = T.R, T.H, T.cur, T.A, lim("so.kinder_in_housing")
    D, room, pts, rows, S, branch = T.D[:, T.nF:T.nF + T.nH], T.room.copy(), [], [], {}, []
    for i, n in zip(cur["got"], cur["out"]["kinder"]["load"][len(cur["seats"]["kinder"]) - len(cur["got"]):]):
        a = T.cap[i] / G["children_per_group"] * T.group; room[i] -= a; pts.append((i, "kinder", NAME["kinder"], a, n))
    for key, label, q, unit, one, n, each, far, cid in sorted(program(T.plan, cur["need"]["school"].sum(), A), key=lambda r: (not r[7] < np.inf, r[6])):      # хүрээтэй үйлчилгээг, жижгээс нь эхэлж байрлуулна
        while (room >= each).sum() < n and each > 40: n, each = n + 1, each * n / (n + 1)                      # том байр хүрэлцэхгүй бол олон жижиг цэгт хуваана
        on = settle(D, T.pop, n, room >= each, far); on = on if len(on) else np.array([int(room.argmax())])      # багтах байр үлдээгүй: хамгийн сул барилгад тавьж, дутууг нийлбэрт үлдээнэ
        near = D[:, on].min(1); room[on] -= each
        S[key] = {"m2": each * len(on), "n": len(on), "near": near, "far": far, "per": round(each * len(on) * NET / one / T.plan.pop * 1000, 3) if one else None}
        lone = T.pop * (near > far)                                                                             # гол цэгүүдийн хүрээнээс гадуур айлд салбар: жижиг байр
        small = max(40., .3 * each)
        while lone.sum() > 0 and far < np.inf:
            won = lone @ (D <= far); won[room < small] = 0; won[on] = 0
            if won.max() <= 0: break
            i = int(won.argmax()); room[i] -= small; branch.append((i, key, label + ", салбар", small, float(won[i]))); near = np.minimum(near, D[:, i]); lone = lone * (D[:, i] > far); S[key]["near"] = near; S[key]["m2"] += small
        pts += [(i, key, label, each, w) for i, w in zip(on, np.bincount(D[:, on].argmin(1), T.pop, len(on)))]
        rows.append([label, q, unit, len(on), each, each * len(on), far if far < np.inf else None, float(T.pop[near <= far].sum() / T.pop.sum() * 100), float(near.max()), cid or "нормд хэмжээ алга"])
        R.qty(f"service_{key}", label, S[key]["m2"], "м²", count=len(on) + sum(q[1] == key for q in branch))
    pts += branch
    first = [r[1] for r in program(T.plan, cur["need"]["school"].sum(), A)]; rows.sort(key=lambda r: first.index(r[0]))
    R.assume("size_m2", "Нэг цэгийн жишиг нийт талбай", ", ".join(f"{label.lower()} {SIZE[k]}" for k, label in (("food", "Хүнсний дэлгүүр"), ("goods", "барааны дэлгүүр"), ("cafe", "хоолны газар"), ("pharmacy", "эмийн сан"), ("bank", "банк, шуудан"), ("khoroo", "хорооны захиргаа, цагдаа"), ("repair", "ашиглалтын алба"))),
             "м²", "норм нийт хэмжээг л өгсөн эсвэл зургийн даалгаварт үлдээсэн")
    R.assume("khoroo", "Нэг хорооны хүн ам", A["khoroo"], "хүн", "ойр орчмын хороодын медиан; хорооны хэмжээг норм заагаагүй")
    R.assume("elderly", "Ахмадын өдрийн төвд зэрэг ирэх 65-аас дээш насны хүн", OLD * 100, "%", f"өдрийн төвийн норм алга; хороодод 65-аас дээш настан 1000 хүнд {fmt(A['old'])}, нэг суудалд {fmt(OLD_M2)} м²")
    R.assume("shifts", "Эмчийн үзлэг, дугуйлангийн ээлж", SHIFTS, "ээлж", "норм ээлжийн тоог заагаагүй")
    R.table("services", "Доод давхрын үйлчилгээ", ["Үйлчилгээ", "Нормын хэмжээ", "Нэгж", "Цэг", "Нэг цэг, м²", "Нийт, м²", "Хүрээ, м", "Хүрээнд багтсан оршин суугч, %", "Хамгийн хол, м", "Заалт"], rows)
    T.S, T.supply, T.used = S, float(T.room.sum()), float(T.room.sum() - room.sum())
    R.kpi("service_have", "Доод давхрын үйлчилгээний талбай", T.supply, "м²", f"{int((T.room > 0).sum())} барилгад; орц, шатны хувийг хассан")
    R.kpi("service_need", "Нормын үйлчилгээнд хэрэгтэй талбай", T.used, "м²", f"{len(pts)} цэг; нийтийн {fmt(T.used / T.supply * 100)} %")
    R.kpi("clinics", "Өрхийн эрүүл мэндийн төв", S["clinic"]["n"], "ш", f"өдөрт {whole(rows[0][1])} үзлэг, нэг нь {whole(rows[0][4])} м²")
    for keys, label, note in ((["clinic"], "Өрхийн эрүүл мэндийн төв", "нормын 500–750 м-ийн дээд утгаар"), (["food", "cafe", "service"], "Хүнсний дэлгүүр, хоолны газар, ахуйн үйлчилгээ", ""), (["pharmacy"], "Эмийн сан", ""), (["sport"], "Биеийн тамирын танхим", ""), (["bank"], "Банк, шуудангийн салбар", "")):
        far, near = S[keys[0]]["far"], np.max([S[k]["near"] for k in keys], axis=0)
        R.check(f"{label} хүртэл, хамгийн хол барилгаас", near[T.pop > 0].max(), "<=", "so.service_radius", limit=far, unit="м", where=H.id[(near > far) & (T.pop > 0)], total=int((T.pop > 0).sum()), note=note)
    for keys, label, cid, limit, unit in ((["food", "goods"], "Дэлгүүрийн худалдааны талбай", "so.shops", "total_sales_m2_per_1000_min", "м²"), (["cafe"], "Нийтийн хоолны суудал", "so.catering", "seats_per_1000", "суудал"),
                                          (["service"], "Ахуйн үйлчилгээний ажлын байр", "so.household_service", "workplaces_per_1000_city", "ажлын байр"), (["sport"], "Биеийн тамирын танхим", "so.sports", "district_fitness_hall_m2_per_1000", "м²")):
        R.check(f"{label}, 1000 хүнд", sum(S[k]["per"] for k in keys), ">=", cid, limit=float(np.min(lim(cid)[limit])), unit=unit, note="доод давхарт хуваарилснаар")
    n, club, care = T.plan.pop / 1000, lim("so.culture")["club_seats_per_1000"], lim("so.elderly")["beds_per_1000_pensioners"]
    R.table("district", "Дүүрэг, хотын түвшинд шийдэх хэрэгцээ", ["Үйлчилгээ", "Норм, 1000 хүнд", "Хэрэгцээ", "Нэгж", "Заалт"],
            [["Эмнэлгийн ор", lim("so.hospital_beds")["beds_per_1000_city"], n * lim("so.hospital_beds")["beds_per_1000_city"], "ор", "so.hospital_beds"], ["Ахмадын асрамжийн ор (65-аас дээш 1000 хүнд)", care, n * A["old"] / 1000 * care, "ор", "so.elderly"],
             ["Нийтийн спортын заал", float(np.mean(lim("so.sports")["public_sports_hall_large_city_m2_per_1000"])), n * float(np.mean(lim("so.sports")["public_sports_hall_large_city_m2_per_1000"])), "м²", "so.sports"], ["Клубын суудал", club, n * club, "суудал", "so.culture"]])
    R.check("Гал унтраах анги хүртэлх зам", None, "<=", "so.fire_station", limit=lim("so.fire_station")["radius_km_max"], unit="км", note="ангийн байршлын өгөгдөл алга")
    c = S["clinic"]; T.gaps += [{"kind": "Өрхийн эрүүл мэндийн төв", "role": "clinic", "bld": H.id[i], "dist": float(c["near"][i]), "limit": c["far"], "people": T.pop[i], "noseat": None} for i in np.flatnonzero((c["near"] > c["far"]) & (T.pop > 0))]
    at = {}
    for p in pts: at.setdefault(p[0], []).append(p)
    R.layer("social_point", gpd.GeoDataFrame([{"kind": label, "role": k, "m2": float(m2), "bld": H.id[i], "people": round(float(w)), "geometry": g} for i, ps in sorted(at.items()) for (_, k, label, m2, w), g in zip(ps, spots(H.geometry[i], len(ps)))], geometry="geometry", crs=CRS))
    if T.gaps: R.layer("social_gap", gpd.GeoDataFrame(T.gaps, geometry=pd.DataFrame(T.gaps).bld.map(dict(zip(H.id, sh.point_on_surface(H.geometry.to_numpy())))).to_list(), crs=CRS))


def proposals(T):
    """Хувилбарын хүснэгт, засах арга ба команд, санал болгож буй байршил."""
    R, plan, K, lots, sv, best, scen = T.R, T.plan, T.K, T.lots, T.plan.par["service"], T.alts[T.best][1], T.plan.scen
    used, me = (lambda o: float(T.cap[o["got"]].sum() / lim("so.kinder_in_housing")["children_per_group"] * T.group)), f"--plan {scen} --site {plan.site}"
    R.assume("index", "Хувилбарын индекс", "суудалгүй хүүхэд + ½ × нормын зайнаас хол суудалтай хүүхэд + баригдахгүй айл", "", "нэг айлын сууцыг нэг хүүхдийн суудалтай тэнцүү үзэв; жинг төлөвлөгч өөрчилж болно")
    R.table("options", "Сургууль, цэцэрлэгийн хувилбарууд", ["Хувилбар", "Цэцэрлэг", "Цэцэрлэгийн суудал", "Суудалгүй хүүхэд", "300 м дотор суудалтай, %", "Сургууль", "Сургуулийн суудал", "Суудалгүй сурагч", "500 м дотор суудалтай, %",
                                                                "Баригдахгүй айл", "Доод давхраас, м²", "Индекс", "Санал"],
            [[name] + [v for k in K for v in (len(o["seats"][k]), int(o["seats"][k].sum()), round(o["miss"][k]), o["out"][k]["inside"] * 100)] + [round(o["lost"]), round(used(o)), round(o["index"]), "✓" if i == T.best else ""] for i, (name, o) in enumerate(T.alts)])

    old = {k: v[1] for k, v in json.loads((VARIANTS / f"{plan.variant}.json").read_text(encoding="utf8"))["changes"].items()} if plan.variant else {}
    make = lambda n, par, why: f"python -B planning/variant.py {me} --name {scen}-{plan.site.lower()}-social{n} --set " + " ".join(f"{k}={v:g}" for k, v in (old | par).items()) + f' --why "{why}"'
    area, homes = T.flat.area.to_numpy(), T.H.groupby("lot").hh.sum().reindex(T.flat.lot).to_numpy()
    mean = lambda on: float(np.nanmean(homes[on])) if np.isfinite(homes[on]).any() else 0.

    def search(fp, n, lows):
        """Загвар сургуулийн талбайг [L, 3L] хооронд хайдаг: n сургууль багтах хамгийн том L, тохирох талбайн тоо, нэг талбайн дундаж айл."""
        ok = fits(T.flat.geometry, fp)
        for L in lows:
            on = ok & (area >= L) & (area <= 3 * L)
            if on.sum() >= n: break
        return L, int(on.sum()), mean(on)
    S, G, alt, rows, red = K["school"], K["kinder"], T.alts[1][1], [], lim("so.kinder_dist")["red_line_city_m"]; close = int((sh.distance(T.H.geometry.to_numpy()[alt["got"]], reserves(plan)) < red).sum())
    if not T.cur["got"] and alt["got"]:
        rows.append(["Цэцэрлэгийн суудал, тоо, хүрээ", "Дутууг орон сууцны доод давхрын жижиг цэцэрлэгээр гүйцээх", f"python -B planning/social.py {me}" + (f" --variant {plan.variant}" if plan.variant else "") + " --embed",
                     f"{len(alt['seats']['kinder'])} цэцэрлэг, {whole(alt['seats']['kinder'].sum())} суудал; суудалгүй {whole(alt['miss']['kinder'])} хүүхэд; хүрээнд суудалтай {fmt(alt['out']['kinder']['inside'] * 100)} %; доод давхраас {whole(used(alt))} м², айл хасагдахгүй; {close} нь гудамжны улаан шугамаас {fmt(red)} м-ээс ойр"])
    rate = {k: round(float(K[k]["need"].sum()) / plan.pop * 1000, 1) for k in K}; n = math.ceil(G["need"].sum() / G["size"])
    if n > len(G["at"]):
        rows.append(["Цэцэрлэгийн суудал", "Тусдаа цэцэрлэгийг нэмэх", make(1, {"kinderPer1000": rate["kinder"]}, "цэцэрлэгийн суудлыг нормд хүргэх"),
                     f"{n} тусдаа цэцэрлэг, {whole(n * G['size'])} суудал; загвар эхлээд хүрээлэн, хашаанд, дараа нь жижиг орон сууцны талбайд тавина: {whole((n - len(G['at'])) * mean((area >= KLOT[0]) & (area <= KLOT[1])))} орчим айл цөөрнө"])
    low, size, fp, now, par = int(sv["schoolLotM2"][scen]), S["size"], S["fp"], len(S["at"]), {"schoolPer1000": rate["school"]}; n = math.ceil(S["need"].sum() / size)
    if n < T.law["school"]: n = T.law["school"]; size = math.ceil(S["need"].sum() / n / 10) * 10; fp *= size / S["size"]; par |= {"schoolSeats": size, "schoolFp": round(fp, -1)}
    _, have, hh0 = search(fp, n, [low]); fit = lambda have, lost: f"тохирох тэгш талбай {have}" + (f", {n - have} сургууль багтахгүй" if have < n else "") + f"; {whole(max(0, lost))} орчим айл цөөрнө"
    if n > now: rows.append(["Сургуулийн суудал, тоо", "Сургууль нэмэх", make(2, par, "сургуулийн суудлыг нормд хүргэх"), f"{n} сургууль, {whole(n * size)} суудал; " + fit(have, (n - now) * hh0)])
    top, floors, tall = lim("so.school_floors")["intensity_ge7_max"], sv["schoolFloors"][scen], ""
    if floors > top: fp *= floors / top; par |= {"schoolFloors": top, "schoolFp": round(fp, -1)}; tall = f"; {floors} давхрыг {top} болгож, суурийг томруулах"
    dense, norm = (band(lim(cid)["rows"], size, "pupils_min", "pupils_max", key) for cid, key in (("so.ga_school_plot", "b"), ("so.school_plot", "m2_per_pupil")))
    L, have, hh = search(fp, n, range(max(low, int(dense * size // 100) * 100), low - 1, -100))
    rows.append(["Сургуулийн эдэлбэр газар" + (", давхар" if tall else ""), f"Сургуульд {whole(L)} м²-ээс багагүй талбай сонгох (одоо {whole(low)})" + tall, make(3, par | {"schoolLotM2": L}, "сургуулийн талбайг томруулах"),
                 f"{n} сургууль, нэг суудалд {fmt(L / size)} м²-ээс багагүй; " + fit(have, n * hh - now * hh0) + f"; байршил өөрчлөгдөж, хүрээнд багтах хувь буурч болно. Гарын авлагын нягт хотын хэмжээ {fmt(dense)}, норм {fmt(norm)} м²: "
                 f"нормоор нэг сургуульд {whole(norm * size)} м² хэрэгтэй, хамгийн том тэгш талбай {whole(area.max())} м²"])
    rows.append(["Цэцэрлэгийн эдэлбэр газар", f"Цэцэрлэг бүрд {whole(T.norm['kinder'] * G['size'])} м² тусдаа талбай нөөцлөх", "загварт ийм параметр алга", f"тохирох орон сууцны талбай {len(T.cand['kinder'])}; санал болгох байршлыг social_site давхаргаас харна"])
    R.table("levers", "Зөрчлийг засах арга", ["Зөрчил", "Юуг өөрчлөх", "Команд", "Хүлээгдэх үр дүн"], rows)

    site = [(NAME[k], K[k]["size"], float(lots.area[i]), f"талбай {lots.lot[i]}", float(T.hh[T.H.lot == lots.lot[i]].sum()), lots.geometry[i]) for k, js in (("school", best["ls"]), ("kinder", best["lk"])) for i in js]
    site += [(NAME["kinder"], T.cap[i], float(T.cap[i] / lim("so.kinder_in_housing")["children_per_group"] * T.group), T.H.id[i], 0., T.H.geometry[i]) for i in best["got"] if not T.cur["got"]]
    if site: R.layer("social_site", gpd.GeoDataFrame(site, columns=["kind", "seats", "m2", "place", "lost_hh", "geometry"], geometry="geometry", crs=CRS))


def phases(T):
    """Айл орох хувь бүрд хэрэгтэй суудал, байгууллагын тоо; төлөвлөсөн суудал хэдэн хувьд дүүрэх."""
    R, K, hh = T.R, T.K, T.plan.hh; need, seats = {k: K[k]["need"].sum() for k in K}, {k: T.cur["seats"][k].sum() for k in K}
    R.table("stages", "Ашиглалтад оруулах дараалал: айл орох хувиар", ["Орсон айл, %", "Айл"] + [f"{NAME[k]}: {x}" for k in K for x in ("хэрэгтэй суудал", "хуулийн тоо", "дутах суудал")],
            [[p, round(p / 100 * hh)] + [v for k in K for v in (round(p / 100 * need[k]), math.ceil(p / 100 * hh / lim(f"so.{k}_per_households")), round(max(0, p / 100 * need[k] - seats[k])))] for p in (25, 50, 75, 100)])
    for k in K: R.kpi(f"full_{k}", f"{NAME[k]}: төлөвлөсөн суудал дүүрэх үе", min(100., seats[k] / need[k] * 100), "% айл орсон", f"{whole(K[k]['size'] / need[k] * hh)} айл орох бүрд {whole(K[k]['size'])} суудал бэлэн байх ёстой")


def closing(T):
    R, plan, K, cur, F, (name, best) = T.R, T.plan, T.K, T.cur, T.F, T.alts[T.best]
    seats, need, m = {k: cur["seats"][k].sum() for k in K}, {k: K[k]["need"].sum() for k in K}, (F.role == "school").to_numpy(); near = T.old[T.old.kind == "school"]
    R.say(f"{whole(plan.pop)} шинэ оршин суугчид нормоор {whole(need['kinder'])} цэцэрлэгийн, {whole(need['school'])} сургуулийн суудал хэрэгтэй. {'Доод давхрын цэцэрлэгийг оруулбал' if cur['got'] else 'Төлөвлөсөн нь'} {whole(seats['kinder'])} ба {whole(seats['school'])}: {whole(cur['miss']['kinder'])} хүүхэд, {whole(cur['miss']['school'])} сурагч суудалгүй үлдэнэ.")
    R.say(f"Хуулийн өрхийн тоогоор {T.law['kinder']} цэцэрлэг, {T.law['school']} сургууль хэрэгтэй, төлөвлөгөөнд {len(cur['seats']['kinder'])} ба {len(cur['seats']['school'])} байна. Хилээс 500 м доторх улсын {len(near)} сургуульд суудлаасаа {whole(T.short[1])} илүү сурагч сурч байгаа тул тэнд сул суудал алга.")
    R.say(f"Оршин суугчдын {fmt(T.near['kinder'])} % нь цэцэрлэгээс {fmt(K['kinder']['far'])} м, {fmt(T.near['school'])} % нь сургуулиас {fmt(K['school']['far'])} м дотор амьдарна. Сургуулийн эдэлбэр газар нэг суудалд {fmt(T.per[m].min())}–{fmt(T.per[m].max())} м², норм {fmt(T.norm['school'])} м².")
    R.say(f"Дөрвөн хувилбараас «{name}» хамгийн бага индекстэй ({whole(best['index'])}; төлөвлөснөөр {whole(T.alts[0][1]['index'])}): {whole(best['miss']['kinder'])} хүүхэд, {whole(best['miss']['school'])} сурагч суудалгүй үлдэж, {whole(best['lost'])} айлын сууц баригдахгүй.")
    R.say(f"Доод давхрын {whole(T.supply)} м² талбайн {fmt(T.used / T.supply * 100)} % нь нормын үйлчилгээнд хангалттай; үлдэх {whole(T.supply - T.used)} м²-д оффис, цех зэрэг өөр хэрэглээ олох ёстой.")
    R.world("Шинэ 100 айлд ногдох цэцэрлэгийн суудал", seats["kinder"] / plan.hh * 100, "суудал", "b.social.sthlm_ratio", "100 шинэ сууцанд", f"манай норм 100 айлд {fmt(need['kinder'] / plan.hh * 100)}; Стокгольм мөн доод давхарт байрлуулдаг")
    R.world("Нэг сурагчид ногдох сургуулийн газар", T.area[m].sum() / F.seats[m].sum(), "м²", "b.social.toronto_campus", "Нэг сурагчид ногдох газар", "тэнд 3.1 га цэцэрлэгт хүрээлэн залгаа; хүрээлэнгүй бол шууд жишихгүй")
    R.world("Сургуулийн барилгагүй газар, нэг сурагчид", (T.area - F.fp)[m].sum() / F.seats[m].sum(), "м²", "b.social.sthlm_compact", "Нэг хүүхдэд ногдох хашаа", "дээврийн талбай, залгаа хүрээлэн ашигласан туйлын доод жишээ")
    R.world("Сургуулийн барилгын талбай, нэг суудалд", F.gfa[m].sum() / F.seats[m].sum(), "м²", "b.social.ub_new_schools", "Нэг суудалд ногдох барилгын талбай", "заал, хоолны газар, урлагийн танхимтай сургууль")
    R.world("Анхан шатны эрүүл мэндийн талбай, 1000 хүнд", T.S["clinic"]["m2"] / plan.pop * 1000, "м²", "b.social.beijing_norm", "анхан шатны эрүүл мэндийн барилга")
    pr = ctx("school_projects"); pr = pr.assign(d=pr.distance(plan.boundary)).sort_values("d"); pr = pr[pr.d <= K["school"]["far"]]
    hit = plan.bld.id[sh.intersects(plan.bld.geometry.to_numpy(), sh.union_all(pr.geometry.to_numpy()))]
    if len(pr): R.ask("Хотын төлөвлөсөн барилгууд хэрэгжсэн үү: " + "; ".join(f"{p.type.lower()}{f', {p.capacity:.0f} суудал' if p.capacity == p.capacity else ''}, {p.end} он, {'хилийн дотор' if p.d < 1 else f'хилээс {p.d:.0f} м'}" for p in pr.itertuples()) + "?",
                      "нийслэлийн Хөрөнгө оруулалтын газар, дүүргийн Боловсролын газар", "Хэрэгжвэл суудлын дутагдал багасна; хангамжид тооцоогүй" + (f". Төлөвлөсөн {', '.join(hit)} барилгатай давхцаж байна" if len(hit) else ""))
    R.ask("Хуулийн өрх тутмын тоонд доод давхрын, хувийн, одоо байгаа цэцэрлэг орох уу? Улаан шугамаас 25 м зай доод давхрын цэцэрлэгт үйлчлэх үү?", "Хот байгуулалт, барилга, орон сууцжуулалтын яам", f"Орохгүй бол {T.law['kinder']} тусдаа цэцэрлэг хэрэгтэй (хууль, 12.6.4). Гудамжны дагуу барилга 25 м зайг хангахгүй (БНбД 31-24-22, 4.1.6)")
    R.ask(f"Суудлыг нормоор (1000 хүнд {fmt(lim('so.kinder_per1000'))} ба {fmt(lim('so.school_per1000'))}) уу, хорооны насны бүтцээр ({fmt(T.A['kinder'])} ба {fmt(T.A['school'])}) уу? Сургууль хэдэн ээлжтэй вэ?", "дүүргийн Боловсролын газар, төлөвлөгч", "Норм 10 жилийн сургуулийн үеийнх, ээлжийг заагаагүй; энд нэг ээлжээр тооцов")
    R.ask("Үйлчлэх хүрээг цэцэрлэгт 300, сургуульд 500 м-ээр авах уу, 13 дугаар хавсралтын 500 ба 750 м-ээр үү?", "төлөвлөгч, магадлал", "Нэг нормын хоёр хэсэг зөрүүтэй (БНбД 30-01-04, 5.4 ба 13 дугаар хавсралт); хатууг нь авав")
    R.ask("Одоогийн сургууль, цэцэрлэг, өрхийн эрүүл мэндийн төвийн бодит хүчин чадал, гудамжны албан ёсны улаан шугам, гал унтраах ангийн байршлыг өгнө үү.", "дүүргийн Боловсрол, Эрүүл мэндийн байгууллага, нийслэлийн Хот байгуулалт, хөгжлийн газар, Онцгой байдлын газар", "Нэг эх өгөгдөлд сурагч, суудлын тоо ижил, үзлэгийн тоо 0; улаан шугамыг замын өргөнөөс баримжаалав")


if __name__ == "__main__":
    main("social", __doc__, build, OPTIONS)
