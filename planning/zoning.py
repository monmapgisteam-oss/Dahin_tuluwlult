"""Бүсчлэл, нягтрал, барилгажилт: талбай бүрийн үзүүлэлт → газрын баланс, нягтрал → 2040 оны бүс → барилга хоорондын зай → улаан шугам, гол гудамж, үйлдвэр → гудамжны хашилт → дэглэм.

  python -B planning/zoning.py --plan soft --site A [--no-end-windows] [--tall-gap 24] [--old-fire III]

Тооцооны дараалал
  1. Барилгажих талбай бүр: барилгажилтын хувь, коэффициент, хүн амын нягтрал, давхар, доод давхрын үйлчилгээ, ногоон. Цэцэрлэгт хүрээлэнд байрласан
     цэцэрлэгийн талбай = ижил дугаартай ногоон + барилга, түүний орчны зурвас.
  2. Газрын баланс: төлөвлөх газрыг давхцалгүй хуваана (үерийн зурвас → гудамж → талбай → ногоон → үлдэгдэл), нийлбэр нь төлөвлөх газартай тэнцэнэ.
  3. Нягтрал суурь бүрээр. Нормтой тулгах суурь нь хорооллын нутаг дэвсгэр: үерийн зурвас, эгц налуугийн ногооныг хассан талбай.
  4. 2040 оны бүс: талбай бүрийн зонхилох бүс, түүний коэффициент, хувь, нягтрал, давхрын хязгаар; хязгаарт багтаавал хэдэн өрх үлдэх.
  5. Барилга хоорондын зай: барилгын тууш, хөндлөн талыг тэгш өнцөгт хүрээнээс нь олж, бие бие рүү харсан хосыг ялгана. Цонхны зай 4 хүртэл давхарт заавал
     мөрдөх, түүнээс дээш давхарт зөвлөмж; галын зай хос бүрд. Хоорондоо 0.5 м-ээс ойр барилгыг галын ханатай нэг барилга гэж үзнэ.
  6. Улаан шугамаас ухралт; гол, туслах гудамжны ирмэгээс, үйлдвэр, аж ахуйн газраас барих зай.
  7. Гудамжны хашилт: тэнхлэгийн дагуу 10 м тутамд хоёр тийш эгц татаж фасад хоорондын өргөн, дундаж өндөр.
  8. Талбай бүрийн дэглэм, зөрчил; зөрчил бүрийг арилгах параметр, хүлээгдэх үр дүн.
Нарны тусгалыг green.py, зогсоол, галын машины орцыг transport.py, сургууль, цэцэрлэгийн эдэлбэр газрыг social.py тооцно.
"""
import json, math

import geopandas as gpd, numpy as np, pandas as pd, shapely as sh
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components

from lib import CRS, FLOOR_M, HH, ROOT, UNIT_M2, VARIANTS, Report, fmt, lim, main, read

TOUCH = .5                                           # энэ зайнаас ойр бол залгаа барилга, м
LONG, MIXED, ENDS, CORNER = "тууш – тууш", "тууш – хөндлөн", "хөндлөн – хөндлөн", "булангаар"      # бие бие рүү харсан талууд
INSIDE, ACROSS, BETWEEN = "талбай дотор", "гудамж дамнасан", "талбай хооронд"                    # хосын байрлал
SQUARE = 1.25                                        # талын харьцаа үүнээс бага бол (бараг квадрат) дөрвөн талыг бүгдийг тууш гэж үзнэ
STEP, SIGHT = 10., 25.                               # гудамжны хашилт: хэмжилтийн алхам, тэнхлэгээс фасад хайх зай, м
GRADE = {"trunk": "main_I", "primary": "main_II", "secondary": "secondary_I", "tertiary": "secondary_I", "perimeter": "local_main"}        # зэрэглэл: transport.py-тай ижил
STREET = {"main_I": "I зэрэглэлийн гол", "main_II": "II зэрэглэлийн гол", "secondary_I": "туслах", "local_main": "шинэ хүрээний"}
ROLE = {"res": "Орон сууц", "school": "Сургууль", "kinder": "Цэцэрлэг"}

OPTIONS = [("end-windows", True, "орон сууцны хөндлөн талын ханад өрөөний цонхтой; --no-end-windows: цонхгүй хана"),
           ("tall-gap", 0., "5 ба түүнээс дээш давхар барилгын тууш талуудын зай, м: нарны тусгалын тооцоогоор тогтоосон бол өгнө; 0 = зөвлөмжийн хүснэгт"),
           ("old-fire", "IV", "материал нь мэдэгдэхгүй, 1–2 давхар үлдэх барилгын гал тэсвэршилтийн зэрэг: II, III, IV")]


def flag(R, lots, text, must=False):
    """Талбайд зөрчил тэмдэглэнэ. must: заавал мөрдөх нормын заалт (бусад нь зөвлөмж, 2040 оны бүсчлэл)."""
    for k in set(lots) - {-1}: R.flags[k][text] = must


# ── Барилгажих талбай ──
def plots(plan):
    b, g = plan.bld, plan.green
    strip = 5.                                                                         # 05_scenarios: цэцэрлэгийн орчинд ногооноос хассан зурвас
    more = [{"lot": k, "role": "kinder", "geometry": sh.union_all([*q.geometry.buffer(strip), *g.geometry[(g.lot == k) & (g.role == "park")]])}
            for k, q in b[~b.lot.isin(plan.lots.lot)].groupby("lot")]
    L = pd.concat([plan.lots[["lot", "role", "geometry"]], gpd.GeoDataFrame(more, columns=["lot", "role", "geometry"], geometry="geometry", crs=CRS)], ignore_index=True)
    a = b.groupby("lot").agg(n=("id", "size"), fp=("fp", "sum"), gfa=("gfa", "sum"), gfa_com=("gfa_com", "sum"), hh=("hh", "sum"), pop=("pop", "sum"), floors=("floors", "max"), com=("com", "max"))
    L = L.join(a, on="lot").join((b.role == "kinder").groupby(b.lot).sum().rename("kinder"), on="lot").join(g[g.role == "court"].groupby("lot").area.sum().rename("court"), on="lot").fillna({"court": 0.})
    L["area"] = L.area
    L["bcr"], L["green"], L["far"], L["dens"], L["com_pct"] = L.fp / L.area * 100, L.court / L.area * 100, L.gfa / L.area, L["pop"] / L.area * 1e4, L.gfa_com / L.fp * 100
    return L.set_index("lot", drop=False).rename_axis(None)


def balance(plan, L):
    """Төлөвлөх газрын давхцалгүй хуваарилалт → [(түлхүүр, нэр, полигон)]"""
    s, g, left, out = plan.streets, plan.green, plan.zones.union_all(), []
    green, plot = (lambda r: g.geometry[g.role == r].union_all()), (lambda r: L.geometry[L.role == r].union_all())
    for key, name, geom in [("corridor", "Үерийн зурвас", plan.flood),
                            ("street", "Шинэ гудамжны зурвас", sh.union_all(sh.buffer(s.geometry.to_numpy(), s.width.to_numpy() / 2, cap_style="flat"))),
                            ("res", "Орон сууцны талбай", plot("res")), ("school", "Сургуулийн талбай", plot("school")), ("kinder", "Цэцэрлэгийн талбай, түүний ногоон", plot("kinder")),
                            ("park", "Цэцэрлэгт хүрээлэн", green("park")), ("pocket", "Жижиг ногоон талбай", green("pocket")), ("slope", "Хамгаалалтын ногоон, налуу", green("slope"))]:
        out.append((key, name, left.intersection(geom))); left = left.difference(geom)
    return out + [("rest", "Үлдэгдэл", left)]


# ── 2040 оны бүс ──
def zones2040(L):
    """Талбай бүрийн зонхилох бүс, түүний хязгаар."""
    z = gpd.read_file(ROOT / "web/public/data/zones2040.geojson").to_crs(CRS)
    i, j = sh.STRtree(z.geometry.to_numpy()).query(L.geometry.to_numpy(), predicate="intersects")
    q = pd.DataFrame({"i": i, "j": j, "a": sh.area(sh.intersection(L.geometry.to_numpy()[i], z.geometry.to_numpy()[j]))}).sort_values("a").groupby("i").last()
    k = q.j.to_numpy()
    L.loc[L.index[q.index], ["zone", "zone_name"]] = z[["code", "name"]].to_numpy(object)[k]
    L.loc[L.index[q.index], ["z_far", "z_bcr", "z_dens", "z_floors"]] = np.c_[z.T_FAR.to_numpy()[k], z.T_BCR.to_numpy()[k] * 100, z.Pop_dens.to_numpy()[k], z.T_store.to_numpy()[k]]
    return z


# ── Барилга хоорондын зай ──
def sides(g):
    """Тэгш өнцөгт хүрээний 4 тал: эхлэл, чиглэл, гадагш нормал (n,4,2), урт, тууш тал эсэх (n,4)."""
    c = sh.get_coordinates(sh.oriented_envelope(g)).reshape(-1, 5, 2)
    a, v = c[:, :4], np.diff(c, axis=1)
    m = np.linalg.norm(v, axis=2); t = v / m[..., None]
    n = np.stack([t[..., 1], -t[..., 0]], 2)
    n *= np.sign(((a - a.mean(1, keepdims=True)) * n).sum(2))[..., None]
    return a, t, n, m, m >= m.max(1, keepdims=True) / SQUARE


def facing(A, B):
    """Хос барилгын бие бие рүү харсан тал. → (давхцах урт, A-гийн тал тууш уу, B-гийн тал тууш уу, давхцлын дундах цэг A дээр); харсан тал байхгүй бол урт < 0"""
    dot = lambda p, q: (p * q).sum(-1)
    (a, t, n, m, la), (b, u, k, w, lb) = A, B
    a, t, n, m = (x[:, :, None] for x in (a, t, n, m)); b, u, k, w = (x[:, None] for x in (b, u, k, w))
    e = b + u * w[..., None]
    s0, s1 = dot(b - a, t), dot(e - a, t)
    lo, hi = np.maximum(np.minimum(s0, s1), 0), np.minimum(np.maximum(s0, s1), m)
    front = (dot(n, k) < -.7) & (dot((b + e) / 2 - a, n) > 0) & (dot(a + t * m[..., None] / 2 - b, k) > 0)
    over = np.where(front, hi - lo, -1.)
    i = np.arange(len(over)); p, q = np.divmod(over.reshape(len(over), -1).argmax(1), 4)
    return over[i, p, q], la[i, p], lb[i, q], a[i, p, 0] + t[i, p, 0] * ((lo + hi)[i, p, q] / 2)[:, None]


def pairs(plan, reach):
    """Шинэ барилга бүрийн reach м доторх хөршүүд: d — зай, kind — харсан талууд, top — өндөр нь хэдэн давхар, home — хоёул орон сууц, one — залгаа нэг барилга,
    fa, fb — гал тэсвэршилтийн зэрэг ("" = мэдэгдэхгүй)."""
    b, k = plan.bld, plan.kept
    n = len(b)
    g = np.r_[b.geometry.to_numpy(), sh.force_2d(k.geometry.to_numpy())]
    floors = np.r_[b.floors.to_numpy(), k.floors.to_numpy()].astype(int)
    home = np.r_[(b.role == "res").to_numpy(), k.ug.isin(["apt", "mixedres", "house"]).to_numpy()]
    solid = np.r_[np.ones(n, bool), (k.ug.isin(["apt", "mixedres", "edu", "health"]) | (k.floors > 2)).to_numpy()]
    ids, lot = np.r_[b.id.to_numpy(object), ("үлдэх " + k.bid.astype(str)).to_numpy(object)], np.r_[b.lot.to_numpy(), np.full(len(k), -1)]
    use = np.r_[np.full(n, "шинэ", object), k.ug.to_numpy(object)]
    tree = sh.STRtree(g)
    i, j = tree.query(g[:n], predicate="dwithin", distance=reach)
    i, j = i[i < j], j[i < j]
    d, line = sh.distance(g[i], g[j]).round(2), sh.shortest_line(g[i], g[j])           # 1 см-ийн нарийвчлал: 19.99999 м-ийг 20 м-ээс дутуу гэж үзэхгүй
    near = d < TOUCH
    comp = connected_components(csr_matrix((np.ones(near.sum()), (i[near], j[near])), shape=(len(g),) * 2), directed=False)[1]
    x, y = tree.query(line, predicate="intersects")                                    # гуравдахь барилгаар тусгаарлагдсан хосыг тооцохгүй
    third = (y != i[x]) & (y != j[x]) & (sh.length(sh.intersection(line[x], g[y])) > .1)
    ok = ~near; ok[x[third]] = False
    i, j, d, line = i[ok], j[ok], d[ok], line[ok]
    S = sides(g); over, la, lb, mid = facing(*(tuple(v[q] for v in S) for q in (i, j)))
    better = sh.shortest_line(sh.points(mid), g[j])                                    # зэрэгцээ хананд зайг давхцлын дундуур зурна
    line = np.where((over > 1) & (np.abs(sh.length(better) - d) < .05), better, line)
    cross = sh.STRtree(np.r_[plan.streets.geometry.to_numpy(), plan.roads.geometry[plan.roads.cls != "walk"].to_numpy()]).query(line, predicate="intersects")[0]
    where = np.where(lot[i] == lot[j], INSIDE, BETWEEN).astype(object); where[np.unique(cross)] = ACROSS
    return gpd.GeoDataFrame({"a": ids[i], "b": ids[j], "lot_a": lot[i], "lot_b": lot[j], "kept": j >= n, "use": use[j], "d": d, "where": where, "top": np.maximum(floors[i], floors[j]),
                             "kind": np.where(over <= 1, CORNER, np.where(la & lb, LONG, np.where(la | lb, MIXED, ENDS))), "home": home[i] & home[j], "one": comp[i] == comp[j],
                             "fa": np.where(solid[i], "I-II", ""), "fb": np.where(solid[j], "I-II", "")}, geometry=line, crs=CRS)


def by_floors(cid, f):
    """Давхрын мужаар өгсөн заалтаас зай, м (мужид ороогүй давхарт 0)."""
    rows = lim(cid)["rows"]
    return np.select([(f >= r["floors_min"]) & (f <= r["floors_max"]) for r in rows], [float(r["dist_m"]) for r in rows], 0.)


def needs(T, end_windows=True, tall_gap=0., old_fire="IV"):
    """Хос бүрд шаардах зай, м (0 = хамаарахгүй): must — цонхны заавал мөрдөх зай, guide — заавал мөрдөх тоогүй давхарт зөвлөмж зай, fire — галын зай.
    Давхраар ялгаатай хосыг өндөр барилгаар нь шалгана (норм заагаагүй, хатуу тал)."""
    f, kind, low, walls = T.top.to_numpy(), T.kind.to_numpy(), max(r["floors_max"] for r in lim("pl.spacing_long")["rows"]), lim("pl.fire_dist")
    ends = np.isin(kind, [MIXED, ENDS]) & end_windows
    must = np.where(kind == LONG, by_floors("pl.spacing_long", f), np.where(ends & (f > 1) & (f <= low), lim("pl.spacing_end"), 0.)) * T.home
    guide = np.where(kind == LONG, tall_gap or by_floors("pl.spacing_long_adv", f), np.where(ends | (kind == MIXED), by_floors("pl.spacing_end_adv", f), 0.)) * T.home * (must == 0)
    M, old = {(r["a"], c): r[c] for r in walls["rows"] for c in ("I-II", "III", "IV")}, "I-II" if old_fire == "II" else old_fire
    fire = np.array([M[p or old, q or old] for p, q in zip(T.fa, T.fb)], float)
    fire = np.where(T.use.isin(["industrial", "aux"]), np.maximum(fire, lim("pl.fire_garage_dist")["garage_or_industry_I_II_m"]), fire)
    blind = (kind == ENDS) & ~T.kept & (not end_windows)                               # цонхгүй хана: I–II зэргийн барилгад бууруулалт зөвшөөрнө
    return pd.DataFrame({"must": must, "guide": guide, "fire": fire * np.where(blind, 1 - walls["windowless_reduction_max_pct"] / 100, 1) * ~T.one}, T.index)


# ── Улаан шугам, гол гудамж, үйлдвэр ──
def redlines(plan):
    """Барилга бүрээс хамгийн ойрын улаан шугам хүртэлх зай, м → (2, n): шинэ гудамж, одоогийн зам. Шинэ гудамжид зурвасын ирмэг, одоогийн замд өргөний тал + roadMarginM
    (талбайн хил, social.py-тай ижил). Хашаан доторх орц, үйлчилгээний зам улаан шугамгүй."""
    s, r, c = plan.streets[plan.streets.cls != "access"], plan.roads[plan.roads.cls.isin(["arterial", "local"])], plan.par["scenario"]["land"]
    axis = np.r_[s.geometry.to_numpy(), r.geometry.to_numpy()]
    half = np.r_[s.width.to_numpy() / 2, r.hw.map(plan.par["roadWidth"]).fillna(c["serviceRoadM"]).to_numpy(float) / 2 + c["roadMarginM"]]
    g = plan.bld.geometry.to_numpy()
    i, j = sh.STRtree(axis).query(g, predicate="dwithin", distance=150.)
    d, out = sh.distance(g[i], axis[j]) - half[j], np.full((2, len(g)), np.inf)
    np.minimum.at(out, ((j >= len(s)).astype(int), i), d)
    return out


def edges(plan, geoms, reach):
    """Объект бүрээс зэрэглэлтэй гудамжны ирмэг (одоогийн замд зорчих хэсэг, шинэ хүрээний гудамжид зурвас) хүртэлх зай → i, k — зэрэглэл, d"""
    s, r = plan.streets, plan.roads
    k, half = pd.concat([s.cls, r.hw]).map(GRADE).to_numpy(object), np.r_[s.width.to_numpy() / 2, r.hw.map(plan.par["roadWidth"]).to_numpy(float) / 2]
    g, ok = np.r_[s.geometry.to_numpy(), r.geometry.to_numpy()], pd.notna(k); g, k, half = g[ok], k[ok], half[ok]
    i, j = sh.STRtree(g).query(np.asarray(geoms), predicate="dwithin", distance=reach + 20)
    return pd.DataFrame({"i": i, "k": k[j], "d": sh.distance(np.asarray(geoms)[i], g[j]) - half[j]}).sort_values("d").drop_duplicates(["i", "k"])


def plants(plan):
    """Үлдэх үйлдвэр, аж ахуйн газар: ийм зориулалттай нэгж талбар; бусад талбарт бүртгэлтэй үйлдвэрлэлийн барилгыг өөрөөр нь."""
    p, k = read("parcels", "grp='industrial'"), plan.kept; p = p[~p.pid.isin(plan.land["gone"]["p"])]
    return np.r_[p.geometry.to_numpy(), sh.force_2d(k.geometry[k.use_src.str.contains("үйлдвэрлэл", case=False, na=False) & ~k.pid.isin(p.pid)].to_numpy())]


def enclosure(plan):
    """Шинэ гудамж бүрийн тэнхлэгээс эгц хоёр тийш SIGHT м дотор хамгийн ойрын фасад. → гудамж бүрд өргөн w, дундаж өндөр h, хоёр талдаа барилгатай хувь both"""
    s = plan.streets; g = s.geometry.to_numpy()
    m = np.maximum(1, np.round(sh.length(g) / STEP)).astype(int); k = np.repeat(np.arange(len(g)), m)
    at = (np.arange(len(k)) - np.repeat(np.cumsum(m) - m, m) + .5) / m[k] * sh.length(g)[k]
    p, q = (sh.get_coordinates(sh.line_interpolate_point(g[k], at + e)) for e in (-.5, .5))
    t = (q - p) / np.linalg.norm(q - p, axis=1)[:, None]; c, n = (p + q) / 2, np.c_[-t[:, 1], t[:, 0]]
    rays = sh.linestrings(np.stack([np.r_[c, c], np.r_[c + n * SIGHT, c - n * SIGHT]], 1))
    b = np.r_[plan.bld.geometry.to_numpy(), sh.force_2d(plan.kept.geometry.to_numpy())]; h = np.r_[plan.bld.h.to_numpy(), plan.kept.floors.to_numpy() * FLOOR_M]
    i, j = sh.STRtree(b).query(rays, predicate="intersects")
    d = sh.distance(sh.points(np.r_[c, c][i]), sh.intersection(rays[i], b[j]))
    o = np.lexsort((d, i)); first = np.r_[True, np.diff(i[o]) > 0]; i, j, d = i[o][first], j[o][first], d[o][first]
    D, H = np.full((2, len(k)), np.nan), np.full((2, len(k)), np.nan)
    D[i // len(k), i % len(k)], H[i // len(k), i % len(k)] = d, h[j]
    P = pd.DataFrame({"k": k, "w": D.sum(0), "h": H.mean(0)}); P["both"] = P.w.notna()
    S = s[["cls", "width", "geometry"]].join(P.groupby("k").agg(w=("w", "mean"), h=("h", "mean"), both=("both", "mean")))
    S["no"], S["len"], S["hw"], S["both"] = [f"гудамж {i + 1}" for i in range(len(S))], S.length, S.h / S.w, S.both * 100
    return S


# ── Тайлан: нягтрал, газрын баланс ──
def density(plan, R, L):
    """→ суурьшлын газрын хэрэгцээнд багтах шинэ хүн ам"""
    parts = balance(plan, L); ha = {k: g.area / 1e4 for k, _, g in parts}; land, total, pop, stay = sum(ha.values()), plan.boundary.area / 1e4, plan.pop, plan.stay["pop"].sum()
    res, B = L[L.role == "res"], plan.bld; b = B[B.role == "res"]; gfa, com, storeys = B.gfa.sum() / 1e4, b.gfa_com.sum(), b.gfa.sum() / b.fp.sum()
    own, core = land - ha["corridor"] - ha["slope"] - ha["rest"], ha["res"] + ha["kinder"] + ha["street"]
    built, court = res.fp.sum() / 1e4, res.court.sum() / 1e4
    row = lambda n, a: [n, a, a / land * 100, a * 1e4 / pop]
    rows = [row(n, ha[k]) for k, n, _ in parts]; at = [k for k, _, _ in parts].index("res") + 1
    rows[at:at] = [row("үүнээс барилгын суурь", built), row("үүнээс хашаа", court), row("үүнээс орц, зогсоол, барилгын орчин", ha["res"] - built - court)]
    R.table("balance", "Төлөвлөх газрын баланс", ["Газар", "га", "%", "м²/хүн"], rows + [row("Нийт", land)])
    base = [("Орон сууцны талбай (цэвэр)", ha["res"], pop, plan.hh, res.gfa.sum() / 1e4), ("Орон сууц, цэцэрлэгийн талбай, гудамж", core, pop, plan.hh, B.gfa[B.role != "school"].sum() / 1e4),
            ("Хорооллын нутаг дэвсгэр (нормтой тулгах)", own, pop, plan.hh, gfa), ("Бүх төлөвлөх газар", land, pop, plan.hh, gfa), ("Төслийн хил, үлдэх айлтай", total, pop + stay, plan.hh + plan.stay.hh.sum(), np.nan)]
    R.table("density", "Нягтрал: ямар талбайд хуваасан", ["Талбай", "га", "хүн/га", "өрх/га", "Барилгажилтын коэффициент"], [[n, a, p / a, h / a, g / a] for n, a, p, h, g in base])
    R.kpi("pop", "Шинэ хүн ам", pop, "хүн"); R.kpi("hh", "Шинэ өрх", plan.hh, "өрх"); R.kpi("plots", "Барилгажих талбай", len(L), "ш", ", ".join(f"{n.lower()} {(L.role == k).sum()}" for k, n in ROLE.items()))
    R.kpi("dens", "Нягтрал, хорооллын нутаг дэвсгэрт", pop / own, "хүн/га", f"{fmt(own)} га"); R.kpi("dens_net", "Нягтрал, орон сууцны талбайд (цэвэр)", pop / ha["res"], "хүн/га", f"{fmt(ha['res'])} га")
    R.kpi("dens_land", "Нягтрал, бүх төлөвлөх газарт", pop / land, "хүн/га", f"{fmt(land)} га"); R.kpi("floors", "Орон сууцны дундаж давхар", storeys, "давхар", f"{b.floors.min()}–{b.floors.max()}")
    R.kpi("far", "Барилгажилтын коэффициент, орон сууцны талбайд", base[0][4] / ha["res"]); R.kpi("bcr", "Барилгажилтын хувь, орон сууцны талбайд", built / ha["res"] * 100, "%")
    R.kpi("com", "Доод давхрын үйлчилгээтэй хэсэг", com / b.fp.sum() * 100, "%", f"{fmt(com)} м², нэг хүнд {fmt(com / pop)} м²")
    R.assume("territory", "Нягтралыг нормтой тулгах талбай", own, "га", "орон сууц, сургууль, цэцэрлэгийн талбай, шинэ гудамж, цэцэрлэгт хүрээлэн, жижиг ногоон. Үерийн зурвас, эгц налууг байгалийн зааг гэж хасав (БНбД 30-01-04, хавсралт 9, тайлбар 1); үлдэх айлын газар ороогүй")
    R.check("Хорооллын хүн амын нягтрал", pop / own, "<=", "pl.density_max", note=f"{fmt(pop)} хүн ÷ {fmt(own)} га; бүх төлөвлөх газарт {fmt(pop / land)}, зөвхөн орон сууц, цэцэрлэгийн талбай, гудамжинд {fmt(pop / core)} хүн/га")
    base_m2, k1, m2 = lim("pl.housing_m2_person")["norm_m2"], lim("pl.area_coeffs")["k1_living_to_total"], UNIT_M2 / HH
    least = next(r["high_rise"] for r in lim("pl.density_district")["rows"] if r["climate_zone"] == lim("pl.climate_zone")[:-1])          # IIA дэд бүс → II мөр
    R.check("Хорооллын нягтралын доод хэмжээ", pop / own, ">=", "pl.density_district", limit=least * base_m2 / (m2 * k1[1]), note=f"нэг хүнд {base_m2} м² сууцны талбайтай үед {least}; манай {fmt(m2)} м² нийт талбайд хөрвүүлсэн (сууцны талбайн харьцаа {k1[1]}; {k1[0]} гэвэл {fmt(least * base_m2 / (m2 * k1[0]))})")
    R.check("Хорооллын нутаг дэвсгэрийн хэмжээ", own, "<=", "pl.district_size", limit=lim("pl.district_size")["new_complete_max_ha"], unit="га", note=f"бүх төлөвлөх газар {fmt(land)} га")
    q = lim("pl.land_per_person"); need = next(r["ha_per_1000"] for r in q["rows"] if round(storeys) <= r["floors_max"]) * (1 - q["cold_zone_reduction_max_pct"] / 100)
    R.check("Суурьшлын газар, 1000 хүнд", total / (pop + stay) * 1000, ">=", "pl.land_per_person", limit=need, note=f"төслийн хил {fmt(total)} га ÷ шинэ {fmt(pop)}, үлдэх {fmt(stay)} хүн; хүйтэн бүсийн {q['cold_zone_reduction_max_pct']} %-ийн бууруулалтыг бүрэн тооцсон урьдчилсан үзүүлэлт")
    R.check("Барилгажилтын коэффициент, хорооллын нутаг дэвсгэрт", gfa / own, "between", "pl.far", limit=lim("pl.far")["gross_far"], unit="м²/м²", note=f"бүх төлөвлөх газарт {fmt(gfa / land)}")
    R.check("Сууцнаас бусад зориулалтын талбай", 100 - b.gfa_res.sum() / gfa / 100, "between", "pl.mixed_use_share", note="доод давхрын үйлчилгээ, сургууль, цэцэрлэг")
    law, green = lim("pl.land_share_law"), plan.green.groupby("role").area.sum() / 1e4; soft = green.sum() - green.get("slope", 0) - green.get("corridor", 0)
    R.check("Ногоон байгууламж, төлөвлөх газарт", soft / land * 100, ">=", "pl.land_share_law", limit=law["green_min_pct"], unit="%", note=f"хашаа, цэцэрлэгт хүрээлэн, жижиг ногоон, сургуулийн хашаа {fmt(soft)} га; үерийн зурвас, эгц налууг оруулбал {fmt(green.sum() / land * 100)} %")
    R.check("Авто зогсоол, төлөвлөх газарт", None, ">=", "pl.land_share_law", limit=law["parking_min_pct"], unit="%", note=f"зогсоолын талбай загварт зураагүй; орон сууцны талбайн суурь, хашаанаас бусад газар {fmt(ha['res'] - built - court)} га ({fmt((ha['res'] - built - court) / land * 100)} %), орц, замтай нь")
    for key, label, v in (("gfa_res", "Орон сууцны нийт талбай", b.gfa_res.sum()), ("gfa_com", "Доод давхрын худалдаа, үйлчилгээний талбай", com), ("gfa_school", "Сургуулийн нийт талбай", B.gfa[B.role == "school"].sum()),
                          ("gfa_kinder", "Цэцэрлэгийн нийт талбай", B.gfa[B.role == "kinder"].sum())): R.qty(key, label, v, "м²")
    R.qty("flats", "Сууц", plan.hh, "айл"); R.qty("bld", "Шинэ барилга", len(B), "ш")
    R.say(f"{fmt(land)} га төлөвлөх газарт {fmt(plan.hh)} өрх, {fmt(pop)} хүн: хорооллын нутаг дэвсгэрт {fmt(pop / own)} хүн/га, орон сууцны талбайд {fmt(pop / ha['res'])} хүн/га; барилгажилтын коэффициент {fmt(base[0][4] / ha['res'])}, хувь {fmt(built / ha['res'] * 100)}.")
    R.world("Хорооллын нягтрал", pop / own, "хүн/га", "b.plan.ub_ahurp", "Эко хорооллын дундаж нягтрал", "гэр хорооллын эко хорооллын загвар; талбайг өөрөөр хэмжсэн байж болно")
    size = "4–6 давхар" if storeys <= 6 else "7–9 давхар"
    R.world("Барилгажилтын коэффициент, орон сууцны талбайд", base[0][4] / ha["res"], "", "b.plan.cn_gb50180", f"Блокийн барилгажилтын коэффициентийн (FAR) дээд хязгаар, {size}", "хүйтэн бүсийн блок")
    return total / need * 1000 - stay


def plot_rules(plan, R, L):
    """Талбай бүрт: хуулийн барилгажилтын хувь, ногоон; зөвлөмжийн коэффициент, хэмжээ, онцлох өндөр; үерийн зурвас."""
    res, law, G, b = L[L.role == "res"], lim("pl.land_share_law"), lim("pl.standards_handbook"), plan.bld

    def rule(title, v, cid, lo=None, hi=None, unit="", text="", must=False, note=""):
        """Талбай бүрийн утгын хамгийн муу нь хязгаарт багтах эсэх."""
        low, high = v < (-np.inf if lo is None else lo) - 1e-9, v > (np.inf if hi is None else hi) + 1e-9; bad = v[low | high]; flag(R, bad.index, text, must)
        R.check(title, v.min() if hi is None or low.any() else v.max(), "<=" if lo is None else ">=" if hi is None else "between", cid, limit=hi if lo is None else lo if hi is None else [lo, hi], unit=unit, where=bad.index.tolist(), total=len(v), note=note)
    rule("Барилгажилтын хувь, талбай бүрт", L.bcr, "pl.bcr", hi=lim("pl.bcr"), text="барилгажилтын хувь", must=True)
    rule("Зурсан ногоон (хашаа), орон сууцны талбай бүрт", res.green, "pl.land_share_law", lo=law["green_min_pct"], unit="%", text=f"хашааны ногоон {law['green_min_pct']} %-иас бага", must=True,
         note=f"суурь, хашаанаас бусад чөлөөт газар талбай бүрт {fmt((100 - res.bcr - res.green).min())} %-иас багагүй тул дэглэмээр нөхөх боломжтой")
    rule("Барилгажилтын коэффициент, орон сууцны талбай бүрт", res.far, "pl.far", *lim("pl.far")["block_far"], unit="м²/м²", text="барилгажилтын коэффициент (зөвлөмж)")
    rule("Орон сууцны талбайн хэмжээ", res.area / 1e4, "pl.standards_handbook", hi=G["plot_max_ha"]["apartments"], unit="га", text="талбай том (зөвлөмж)", note="гудамжаар хүрээлэгдсэн нэг талбайд")
    top = lim("pl.storeys_guide")["apartments"]; tall = res[res.floors > top]
    R.check(f"{top}-аас дээш давхар барилгатай талбайн хувь", len(tall) / len(res) * 100, "<=", "pl.standards_handbook", limit=G["accent_plots_max_pct"], unit="%", where=tall.index.tolist(), total=len(res), note="ийм барилгыг онцлох өндөр гэж үздэг")
    wet = b.id[sh.area(sh.intersection(b.geometry.to_numpy(), plan.flood)) > .1]
    R.check("Үерийн зурваст орсон барилга", len(wet), "<=", "pl.no_build_zones", limit=0, unit="ш", where=wet.tolist(), total=len(b))


# ── Тайлан: 2040 оны бүс ──
LIMITS = [("far", "барилгажилтын коэффициент"), ("bcr", "барилгажилтын хувь"), ("dens", "хүн амын нягтрал"), ("floors", "давхар")]


def fits(plan, L, cap=99, full=False):
    """Өрх: давхрыг cap, full бол 2040 оны бүсийн бүх хязгаарт багтаавал. Бүсгүй талбайд хязгаар тавихгүй."""
    b = plan.bld[plan.bld.role == "res"]; z = L.loc[b.lot].reset_index(drop=True); com = b.com.to_numpy()
    cut = np.fmin(np.minimum(b.floors.to_numpy(), cap), z.z_floors if full else np.nan)
    hh = b.hh.to_numpy() * np.maximum(cut - com, 0) / (b.floors.to_numpy() - com)
    if not full:
        return hh.sum()
    g = pd.DataFrame({"gfa": b.fp.to_numpy() * cut, "fp": b.fp.to_numpy(), "pop": hh * HH, "hh": hh}).groupby(b.lot.to_numpy()).sum(); z = L.loc[g.index]
    with np.errstate(divide="ignore", invalid="ignore"):
        k = np.fmin.reduce([np.ones(len(g)), z.z_far * z.area / g.gfa, z.z_bcr / 100 * z.area / g.fp, z.z_dens * z.area / 1e4 / g["pop"]])
    return (g.hh * k).sum()


def statutory(plan, R, L):
    """→ бүсүүдийн давхрын хязгаар, өндрөөс нь"""
    Z = zones2040(L); res = L[(L.role == "res") & (L.hh > 0)]; no = res[res.z_dens == 0]; yes = res[res.z_dens > 0]
    P, b, who = plan.zones.union_all(), plan.bld, "Нийслэлийн хот байгуулалтын байгууллага"
    i, j = sh.STRtree(Z.geometry.to_numpy()).query(sh.points(b.x, b.y), predicate="within")
    at = pd.Series(None, b.index, object); at.iloc[i] = Z.code.to_numpy()[j]
    rows = []
    for (code, name, f, c, d, s), q in Z.groupby(["code", "name", "T_FAR", "T_BCR", "Pop_dens", "T_store"]):
        a, v, r = q.union_all().intersection(P).area, b[at == code], res[res.zone == code]
        if a > 1: rows.append([f"{name} ({code.split('-')[1]})", a / 1e4, len(r), r.gfa.sum() / r.area.sum() if len(r) else None, v.gfa.sum() / a, f, v.fp.sum() / a * 100, c * 100, v["pop"].sum() / a * 1e4, d, int(v.floors.max()) if len(v) else None, s])
    R.table("zones2040", "2040 оны бүсийн хязгаартай харьцуулахад", ["Бүс", "Төлөвлөх газар, га", "Орон сууцны талбай, ш", "Коэффициент, талбайд", "Коэффициент, бүсэд", "хязгаар", "Барилгажилтын хувь, бүсэд", "хязгаар", "хүн/га, бүсэд", "хязгаар", "Хамгийн өндөр, давхар", "хязгаар"],
            sorted(rows, key=lambda r: -r[1]))
    over = pd.DataFrame({name: yes[k] > yes[f"z_{k}"] + 1e-9 for k, name in LIMITS})
    # Давхрын хязгаар барилга бүрд. Коэффициент, хувь, нягтрал нь бүсийн хилээр тогтоосон үзүүлэлт (zones2040: far, bcr, dens нь бүсийн полигоноор) тул үлдэх ба шинэ барилгыг нийлүүлж бүс бүрд тулгана;
    # шинэ барилга нэмээгүй бүсийг тоолохгүй. Талбай бүрд (цэвэр) тулгасан тоог тайлбарт хамт өгнө.
    for lot, r in over[["давхар"]][over["давхар"]].iterrows(): flag(R, [lot], "2040 оны бүсийн давхар")
    R.check("2040 оны бүсийн хязгаараас хэтэрсэн талбай: давхар", int(over["давхар"].sum()), "<=", "pl.partial_plan_law", limit=0, unit="талбай", where=yes.index[over["давхар"]].tolist(), total=len(yes))
    K, D = plan.kept.assign(geometry=plan.kept.geometry.centroid), plan.stay.assign(geometry=plan.stay.geometry.centroid); zg = Z.geometry.to_numpy(); area = sh.area(zg)
    inside = lambda pts, v: np.bincount((q := sh.STRtree(zg).query(np.asarray(pts), predicate="within"))[1], np.asarray(v, float)[q[0]], len(Z))
    xy = sh.points(b.x, b.y); new = inside(xy, np.ones(len(b))) > 0; homes_ = inside(xy, b.hh) > 0
    total = {"барилгажилтын коэффициент": ((inside(K.geometry, K.gfa) + inside(xy, b.gfa)) / area, Z.T_FAR.to_numpy(), new), "барилгажилтын хувь": ((inside(K.geometry, K.fp) + inside(xy, b.fp)) / area, Z.T_BCR.to_numpy(), new),
             "хүн амын нягтрал": ((inside(D.geometry, D["pop"]) + inside(xy, b["pop"])) / area * 1e4, Z.Pop_dens.to_numpy(float), homes_ & (Z.Pop_dens.to_numpy() > 0))}
    for name, (v, top, on) in total.items():
        on = on & (Z.T_store.to_numpy() > 0); bad = on & (v > top + 1e-9)
        R.check(f"2040 оны бүсийн хязгаараас хэтэрсэн бүс: {name}", int(bad.sum()), "<=", "pl.partial_plan_law", limit=0, unit="бүс", where=[f"{Z.name[i]} {v[i]:.2f}/{top[i]:g}" for i in np.flatnonzero(bad)], total=int(on.sum()),
                note=f"үлдэх, шинэ барилгыг нийлүүлж бүсийн хилээр; талбай бүрд (цэвэр) тулгавал {int(over[name].sum())}/{len(yes)} талбай хэтэрнэ")
    flag(R, no.index, "2040 оны бүсэд орон сууц төлөвлөөгүй")
    kinds = ", ".join(f"{n} {len(q)} талбай ({fmt(q.area.sum() / 1e4)} га)" for n, q in sorted(no.groupby("zone_name"), key=lambda x: -x[1].area.sum()))
    R.check("2040 оны бүсэд орон сууц төлөвлөөгүй талбай", len(no), "<=", "pl.partial_plan_law", limit=0, unit="талбай", where=no.index.tolist(), total=len(res), note=kinds)
    over, hh0, out = yes[over.any(axis=1)], plan.hh, b.hh[(b.role == "res") & b.lot.isin(no.index)].sum()
    caps = sorted({int(f) for f in yes.z_floors if f < b.floors[b.role == "res"].max()}, reverse=True); full = fits(plan, L, full=True)
    opts = [("Төлөвлөснөөр", hh0)] + [(f"Бүх барилга {c} давхраас ихгүй", fits(plan, L, c)) for c in caps] + [("Орон сууц төлөвлөөгүй бүсийг хасвал", hh0 - out), ("Талбай бүрийг бүсийнх нь бүх хязгаарт багтаавал", full)]
    R.table("capacity", "2040 оны бүсийн хязгаар өрхийн тоонд хэрхэн нөлөөлөх", ["Нөхцөл", "Өрх", "Хүн", "Төлөвлөснөөс, %"], [[n, h, h * HH, h / hh0 * 100] for n, h in opts])
    R.kpi("zone_over", "2040 оны бүсийн хязгаараас хэтэрсэн талбай", len(over), "ш"); R.kpi("zone_no", "2040 оны бүсэд орон сууц төлөвлөөгүй талбай", len(no), "ш", f"{fmt(no.area.sum() / 1e4)} га, {fmt(out)} өрх")
    R.kpi("hh_2040", "2040 оны бүсийн хязгаарт багтах өрх", full, "өрх")
    R.say(f"2040 оны бүсчлэлээр {len(res)} орон сууцны талбайн {len(no)} нь ({fmt(no.area.sum() / 1e4)} га) оршин суугч төлөвлөөгүй бүсэд, үлдсэн {len(yes)}-аас {len(over)} нь бүсийнхээ хязгаараас хэтэрсэн. Бүсийг өөрчлөхгүй бол {fmt(full)} өрх л багтана.")
    if len(no): R.ask(f"{len(no)} орон сууцны талбай 2040 оны ерөнхий төлөвлөгөөгөөр оршин суугч төлөвлөөгүй бүсэд орж байна: {kinds}. Бүсчлэлд өөрчлөлт оруулах уу, эсвэл эдгээр талбайг төлөвлөлтөөс хасах уу?", who, f"Хасвал {fmt(out)} өрх цөөрнө")
    R.ask(f"2040 оны бүсийн коэффициент, хувь, нягтралын хязгаарыг талбай бүрд баримтлах уу, бүсийн дундаж гэж үзэх үү? Төлөвлөх газрын {fmt(P.difference(Z.union_all()).area / 1e4)} га аль ч бүсэд хамаараагүй: төлөвлөсөн гудамж уу?", who, "Талбайгаар, бүсээр тооцсон хоёр утгыг «zones2040» хүснэгтэд өгөв")
    return caps


# ── Тайлан: барилга хоорондын зай ──
def spacing(plan, R, T, N):
    low, face, must, guide, fire = max(r["floors_max"] for r in lim("pl.spacing_long")["rows"]), T.kind == LONG, T.d < N.must, T.d < N.guide, T.d < N.fire

    def test(title, m, rule, text, cid, note=""):
        m = m & (N[rule] > 0); q, short = T[m], (N[rule] - T.d)[m]
        if not len(q): return
        i, bad = short.idxmax(), q[short > 0]; flag(R, [*bad.lot_a, *bad.lot_b], text, rule != "guide")
        old = f"зөрчлийн {bad.kept.sum()} нь үлдэх барилгатай" if bad.kept.any() and not bad.kept.all() else ""
        R.check(title, q.d[i], ">=", cid, limit=float(N[rule][i]), unit="м", where=(bad.a + " – " + bad.b).tolist(), total=len(q), note="; ".join(x for x in (note, old) if x))
    soft = f"{low + 1} ба түүнээс дээш давхарт заавал мөрдөх тоо нормд алга: нарны тусгалын тооцоогоор эцэслэнэ"
    test(f"Тууш талуудын зай, {low} хүртэл давхар", face, "must", "тууш талуудын зай", "pl.spacing_long"); test(f"Өрөөний цонхтой хөндлөн талын зай, {low} хүртэл давхар", ~face, "must", "цонх хоорондын зай", "pl.spacing_end")
    test(f"Тууш талуудын зай, {low + 1} ба түүнээс дээш давхар", face, "guide", "тууш талуудын зай (зөвлөмж)", "pl.spacing_long_adv", soft)
    test(f"Хөндлөн талын зай, {low + 1} ба түүнээс дээш давхар", ~face, "guide", "хөндлөн талын зай (зөвлөмж)", "pl.spacing_end_adv", soft)
    test("Галын зай, шинэ барилгууд", ~T.kept, "fire", "галын зай", "pl.fire_dist"); test("Галын зай, үлдэх барилгатай", T.kept, "fire", "галын зай, үлдэх барилгатай", "pl.fire_dist")
    R.table("spacing", "Барилга хоорондын зай", ["Хос", "Харсан тал", "Байрлал", "Нийт", "Хамгийн бага зай, м", "Дунд утга, м", "Заавал мөрдөх цонхны зай дутуу", "Зөвлөмж зай дутуу", "Галын зай дутуу"],
            [["үлдэх барилгатай" if kept else "шинэ барилгууд", kind, where, len(q), q.d.min(), q.d.median(), *(int(m[q.index].sum()) for m in (must, guide, fire))] for (kept, kind, where), q in T[N.max(axis=1) > 0].groupby(["kept", "kind", "where"])])
    R.kpi("gap_must", "Заавал мөрдөх цонхны зай дутуу хос", must.sum(), "ш"); R.kpi("gap_fire", "Галын зай дутуу хос", fire.sum(), "ш", f"шинэ барилгууд {(fire & ~T.kept).sum()}, үлдэх барилгатай {(fire & T.kept).sum()}")
    R.kpi("gap_guide", f"Зөвлөмж зай дутуу хос, {low + 1} ба түүнээс дээш давхар", guide.sum(), "ш", f"нийт {(N.guide > 0).sum()}")
    names = np.array(["цонхны зай", "цонхны зай (зөвлөмж)", "галын зай"], object); M = np.c_[must, guide, fire]; bad = M.any(1)
    T["need"], T["rule"], T["must"] = np.where(M, N[["must", "guide", "fire"]], 0).max(1), [", ".join(names[m]) for m in M], must | fire
    R.layer("spacing", T.loc[bad, ["a", "b", "kind", "where", "d", "need", "rule", "must", "geometry"]])
    R.say(f"Галын зай {fire.sum()} хосод ({(fire & T.kept).sum()} нь үлдэх барилгатай), {low} хүртэл давхрын цонхны зай {must.sum()} хосод дутуу. {low + 1} ба түүнээс дээш давхарт {guide.sum()} хос зөвлөмж зайнаас ойр тул нарны тусгалын тооцоо шийднэ.")
    q = T[face & ~T.kept & T.home & (T["where"] == INSIDE)]
    if len(q): R.world("Талбай доторх тууш талуудын зай ÷ өндөр давхрын өндөр", (q.d / q.top / FLOOR_M).median(), "", "b.plan.cn_sun", "Өвөл 2 цаг нар тусгах зай ÷ урд барилгын өндөр, Цицикар (47°20′)", "урд, хойд барилгын хооронд; зүүн, баруун харсан барилгад өөр")


# ── Тайлан: улаан шугам, гол гудамж, үйлдвэр ──
def frontage(plan, R, L):
    """→ барилга бүрийн зай: new, old — улаан шугам, gap — ойрынх нь, plant — үйлдвэрийн газар"""
    d, P, res = redlines(plan), plants(plan), L[(L.role == "res") & (L.hh > 0)]; b = plan.bld.assign(new=d[0], old=d[1], gap=d.min(0), plant=sh.distance(plan.bld.geometry.to_numpy(), sh.union_all(P)))
    R.table("setback", "Улаан шугамаас барилга хүртэлх зай, м", ["Барилга", "Тоо", "Хамгийн бага: шинэ гудамж", "Хамгийн бага: одоогийн зам", "Дунд утга"], [[ROLE[k], len(q), q.new.min(), q.old.min(), q.gap.median()] for k, q in b.groupby("role", sort=False)])
    L["setback"], q, flats = b.groupby("lot").gap.min(), b[b.role == "res"], b[(b.role == "res") & (b.com == 0)]
    R.kpi("setback", "Улаан шугамаас орон сууц хүртэлх хамгийн бага зай", q.gap.min(), "м")
    R.assume("red_line", "Одоогийн гудамжны улаан шугам", "замын өргөний тал + 2 м", "", "албан ёсны улаан шугамын өгөгдөл байхгүй; шинэ гудамжид зурвасын ирмэг. Талбайн хил, сургуулийн тооцоотой ижил")
    R.check("Улаан шугамаас орон сууц хүртэл", q.gap.min(), ">=", "pl.redline_housing", limit=lim("pl.redline_housing")["service_ground_floor_min_m"], unit="м", where=q.id[q.gap < -1e-9].tolist(), total=len(q),
            note="доод давхар нь үйлчилгээтэй бол тулж болно" + (f"; доод давхарт сууцтай {len(flats)} барилга хамгийн багадаа {fmt(flats.gap.min())} м зайтай (тоон доод хэмжээ нормд алга)" if len(flats) else ""))
    far = lim("pl.redline_setback")["school_kinder_city_m"]
    for k, title in (("school", "Улаан шугамаас сургуулийн барилга хүртэл"), ("kinder", "Улаан шугамаас цэцэрлэгийн барилга хүртэл")):
        q = b[b.role == k]; bad = q[q.gap < far - 1e-9]; flag(R, bad.lot, title[0].lower() + title[1:], True)
        if len(q): R.check(title, q.gap.min(), ">=", "pl.redline_setback", limit=far, unit="м", where=bad.id.tolist(), total=len(q))
    far, E = lim("pl.road_edge_to_building"), edges(plan, b.geometry, 150); E = E[E.k.isin(["main_I", "main_II"])].drop_duplicates("i"); bad = b.loc[E.i[E.d < far - 1e-9]]
    if len(E): R.check("Гол гудамжны зорчих хэсгийн ирмэгээс барилга хүртэл", E.d.min(), ">=", "pl.road_edge_to_building", where=bad.id.tolist(), total=len(b), note=f"{fmt(bad.hh.sum())} өрх; одоогийн гудамж хэвээр үлдэнэ")
    need, E = {r["road"]: r["m_min"] for r in lim("pl.road_edge_to_redline")["rows"]}, edges(plan, res.geometry, 100); E["short"] = E.k.map(need) - E.d; q = E[E.short > 1e-9]; near = res.iloc[q.i.unique()]
    kinds = ", ".join(f"{STREET[k]} гудамж ({need[k]} м) {n} талбай" for k, n in q.k.value_counts().items()); flag(R, [*bad.lot, *near.index], "гол, туслах гудамжнаас барих зай", True)
    if len(E): R.check("Гудамжны ирмэгээс орон сууцны талбай хүртэл, зэрэглэлээр", E.d[E.short.idxmax()], ">=", "pl.road_edge_to_redline", limit=need[E.k[E.short.idxmax()]], unit="м", where=near.index.tolist(), total=len(res), note=kinds)
    if len(near): R.ask(f"Гол, туслах гудамжны ирмэгээс орон сууцны талбай хүртэл {need['secondary_I']}–{need['main_II']} м, барилга хүртэл {far} м гэсэн заалт (БНбД 30-01-04, 6.18, 6.19)-ыг хэвээр үлдэх одоогийн гудамжинд хэрхэн мөрдөх вэ? Батлагдсан улаан шугам, гудамжны зэрэглэлийг өгнө үү.",
                           "Нийслэлийн хот байгуулалтын байгууллага", f"Бүрэн мөрдвөл {len(near)} талбай ({fmt(near.hh.sum())} өрх) хасагдах буюу ухарна; 2.13-аар доод давхар нь үйлчилгээтэй барилгыг улаан шугамд тулгаж болно")
    far, q = lim("pl.industrial_buffer"), b[(b.plant < lim("pl.industrial_buffer") - 1e-9) & ((b.hh > 0) | (b.role != "res"))]; flag(R, q.lot, "үйлдвэр, аж ахуйн газраас барих зай", True)
    own = b[(b.hh > 0) | (b.role != "res")]                                            # заалт нь орон сууц, сургууль, цэцэрлэг, эмнэлэг, амралтын бүсэд үйлчилнэ
    R.check("Үйлдвэр, аж ахуйн газраас шинэ орон сууц, сургууль, цэцэрлэг хүртэл", own.plant.min(), ">=", "pl.industrial_buffer", where=q.id.tolist(), total=len(own), note=f"үлдэх {len(P)} газар, барилга (зориулалтаар нь; үйл ажиллагаа явуулдаг эсэхийг шалгаагүй); {fmt(q.hh.sum())} өрх")
    if len(q): R.ask(f"Үлдэх үйлдвэр, аж ахуйн газраас {far} м дотор {len(q)} шинэ барилга орж байна. Эдгээр газар үйл ажиллагаа явуулдаг уу, нүүлгэх үү, зориулалтыг нь өөрчлөх үү?", "Захиалагч, дүүргийн газрын алба", f"{fmt(q.hh.sum())} өрх, {(q.role != 'res').sum()} сургууль, цэцэрлэгт хамаарна")
    return b


def street_walls(plan, R):
    S = enclosure(plan); w = S.len * S.both; name = {"perimeter": "хүрээний", "collector": "цуглуулах", "local": "орон нутгийн", "inner": "хороолол доторх", "link": "холбоос", "access": "орц"}
    med = lambda q: float(np.interp(.5, (np.cumsum(q.w8) - q.w8 / 2) / q.w8.sum(), q.hw)) if len(q) else None
    Q = S.assign(w8=w)[S.hw.notna()].sort_values("hw")
    R.table("streets", "Гудамжны хашилт", ["Гудамж", "Урт, м", "Зурвасын өргөн, м", "Хоёр талдаа барилгатай, %", "Фасад хоорондын өргөн, м", "Дундаж өндөр, м", "Өндөр ÷ өргөн"],
            [[name.get(k, k), q.len.sum(), q.width.mean(), np.average(q.both, weights=q.len), q.w.mean(), q.h.mean(), med(Q[Q.cls == k])] for k, q in S.groupby("cls")])
    both, hw = np.average(S.both, weights=S.len), med(Q)
    R.kpi("both", "Хоёр талдаа барилгатай гудамж", both, "%", "шинэ гудамжны уртаар"); R.kpi("hw", "Барилгын өндөр ÷ гудамжны өргөн, дунд утга", hw)
    lo, hi = lim("pl.street_height_ratio")["street_width_per_height"]; r = 1 / Q.hw; bad = (r < lo - 1e-9) | (r > hi + 1e-9)
    R.check("Гудамжны өргөн ÷ барилгын өндөр, хоёр талдаа барилгатай гудамж", r.min() if r.min() < lo else r.max(), "between", "pl.street_height_ratio", limit=[lo, hi], where=Q.no[bad].tolist(), total=len(Q))
    R.world("Барилгын өндөр ÷ гудамжны өргөн, дунд утга", hw, "", "b.plan.edmonton_winter", "Гудамж талын өндөр ÷ гудамжны өргөн, дээд хязгаар", "өвлийн хотын зааварт гудамжинд нар оруулахын тулд")
    R.layer("enclosure", S[["no", "cls", "width", "w", "h", "hw", "both", "len", "geometry"]])
    R.say(f"Шинэ гудамжны уртын {fmt(both)} % нь хоёр талдаа барилгатай; тэнд барилгын өндөр гудамжны өргөний дунджаар {fmt(hw)} дахин.")
    return Q[bad & (r < lo)]


# ── Дэглэм ──
def regulation(plan, R, L):
    """Талбай бүрийн дэглэмийн нэр: зориулалт, давхрын ангилал, доод давхрын үйлчилгээ; хязгаар нь ангийн дээд утгаар."""
    kind = lambda f: next(r["name"] for r in lim("pl.storey_class")["rows"] if f <= r["floors_max"]); law = lim("pl.land_share_law")
    L["rule"] = [{"school": "Сургуулийн эдэлбэр газар", "kinder": "Цэцэрлэгийн эдэлбэр газар"}.get(r.role) or f"{kind(r.floors)} давхрын орон сууц" + (", доод давхарт үйлчилгээ" if r.com else "") for r in L.itertuples()]
    L["zone2040"], L["flags"] = L.zone_name, ["; ".join(R.flags[k]) for k in L.index]
    R.table("rules", "Санал болгож буй дэглэм", ["Дэглэм", "Талбай, ш", "га", "Давхар, ихдээ", "Барилгажилтын хувь, ихдээ", "Коэффициент, ихдээ", "хүн/га, ихдээ", "Ногоон, багадаа, %", "Улаан шугамаас ухралт, багадаа, м", "Доод давхрын үйлчилгээ, суурийн %"],
            [[k, len(q), q.area.sum() / 1e4, int(q.floors.max()), math.ceil(q.bcr.max() / 5) * 5, math.ceil(q.far.max() * 10) / 10, math.ceil(q.dens.max() / 10) * 10, law["green_min_pct"], math.floor(q.setback.min()), q.gfa_com.sum() / q.fp.sum() * 100] for k, q in L.groupby("rule")])
    R.table("plots", "Барилгажих талбай бүрээр", ["Талбай", "Дэглэм", "м²", "Барилга", "Барилгажилтын хувь", "Коэффициент", "хүн/га", "Давхар", "Доод давхрын үйлчилгээ, %", "Хашаа, %", "Ухралт, м", "2040 оны бүс", "Зөрчил"],
            [[r.lot, r.rule, r.area, r.n, r.bcr, r.far, r.dens, r.floors, r.com_pct, r.green, r.setback, r.zone2040, r.flags] for r in L.itertuples()])
    R.kpi("lots_must", "Заавал мөрдөх заалт зөрчсөн талбай", sum(any(v.values()) for v in R.flags.values()), "ш", f"нийт {len(L)}; 2040 оны бүсчлэл, зөвлөмжийг оруулаагүй"); R.kpi("lot_kinder", "Орон сууцны талбайд байрласан цэцэрлэг", int(L.kinder[L.role == "res"].sum()), "ш")
    R.layer("zone_lot", L[["lot", "rule", "area", "far", "bcr", "dens", "floors", "com", "green", "setback", "zone2040", "flags", "geometry"]].assign(flags=L["flags"].where(L["flags"] != "", None)))


def build(plan, end_windows=True, tall_gap=0., old_fire="IV"):
    opt = {"end_windows": end_windows, "tall_gap": tall_gap, "old_fire": old_fire}
    R = Report(plan, "zoning", "Бүсчлэл, нягтрал, барилгажилт", opt)
    L = plots(plan); R.flags = {k: {} for k in L.index}
    most = density(plan, R, L); plot_rules(plan, R, L); caps = statutory(plan, R, L)
    T = pairs(plan, max(r["dist_m"] for r in lim("pl.spacing_long_adv")["rows"])); N = needs(T, **opt); spacing(plan, R, T, N)
    b = frontage(plan, R, L); dark = street_walls(plan, R); regulation(plan, R, L)
    return R


if __name__ == "__main__":
    main("zoning", __doc__, build, OPTIONS)
