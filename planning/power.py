"""Цахилгаан хангамж, гадна гэрэлтүүлэг: ачаалал, дэд өртөөний байршил, 0.4 кВ-ын шугам, 10 кВ-ын цагираг, гудамжны гэрэл, нарны цахилгаан.

  python -B planning/power.py --plan soft --site A [--kva 630] [--count 16] [--chain 4] [--trade 30] [--ev 20] [--heatpump 10]

Тооцооны дараалал
  1. Ачаалал: айлын хувийн ачаалал × айлын тоо, лифт, насос, доод давхрын худалдаа, үйлчилгээ, сургууль, цэцэрлэг. Шугам, дэд өртөө бүрийн
     ачааллыг түүнд холбогдсон БҮХ хэрэглэгчийн нийлбэрээр дахин бодно; барилгуудын оргилыг шууд нэмэхгүй (оролцох итгэлцүүр).
  2. Гудамжны гэрэл: шинэ гудамж ба төслийн доторх гэрэлгүй одоогийн зам дагуу шон; гэрэлтэлтийн нормоор гэрэлтүүлэгчийн чадал.
  3. Дэд өртөө: гудамжны дэргэдэх чөлөөт цэгүүдээс ачаалал × гудамжаар хэмжсэн зайг хамгийн бага болгох байршил; нэг хувьсгуур тасрахад нөгөө нь
     бүх ачааллыг нормын хэт ачааллын хязгаарт даана. 2×400, 2×630, 2×1000 кВА-д өртөөний тоог нэгээр нэмж туршин, хамгийн бага индекстэйг авна.
  4. 0.4 кВ: дэд өртөө бүрээс гудамжаар салаалах трасс; ойролцоо барилгуудыг нэг шугамд нийлүүлж, хоёр кабелийн нэг нь тасарсан үеийн гүйдэл,
     хүчдэлийн алдагдлаар огтлолыг сонгоно.
  5. 10 кВ: хоёр өөр тэжээлийн цэгийн хооронд бүх дэд өртөөг дайрсан цагираг (нэг кабель даахгүй бол хэд хэдэн цагираг).
  6. Дээврийн нарны цахилгаан; цахилгаан автомашин, дулааны насосны хувилбарт дэд өртөөний тоо хэрхэн өсөх.
Одоогийн 10 кВ-ын шугам, эх дэд станцын чадал мэдэгдэхгүй: тэжээлийн цэгийг таамаглаж, шаардлагатай чадлыг гаргаад түгээх байгууллагаас асууна.
"""
import functools, itertools, math

import geopandas as gpd, numpy as np, shapely as sh
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

import norms
from lib import CRS, NET_RATIO, P, Report, ctx, elev, fmt, lim, main, read

COLS = ("hh", "lift", "pump", "shop", "office", "school", "kinder", "ev", "heat", "light")      # барилга бүрийн хэрэглэгч: айл, лифт, кВт, м², м², сурагч, ор, машин, кВт, кВт
# 17-р хүснэгтийн (мөр, багана): орон сууц, худалдаа, үйлчилгээ ба оффис, сургууль, цэцэрлэг (цэцэрлэгт мөр байхгүй)
KIND = (("apt_electric", "apt_electric"), ("trade", "trade_1_5_2_shift"), ("office", "office"), ("school_education_library", "school_training_centre"), (None, "kindergarten"))

# Хөнгөн цагаан судалтай, полиэтилен (XLPE) тусгаарлагатай кабель: огтлол, мм² → (газарт зөвшөөрөгдөх гүйдэл, А; 20°C-ийн эсэргүүцэл, Ом/км — үйлдвэрийн стандарт цуваа)
LV = {50: (155, .641), 70: (190, .443), 95: (225, .320), 120: (255, .253), 150: (285, .206), 185: (320, .164), 240: (375, .125)}
MV = {95: (205, .320), 120: (235, .253), 150: (265, .206), 185: (300, .164), 240: (345, .125)}
HOT, REACT = 1.2, .07                                # ажлын халуунд эсэргүүцлийн өсөлт; индукцийн эсэргүүцэл, Ом/км
U, UM, PAIRS = 380., 10., 4                          # В, кВ; нэг шугамд зэрэгцээ хос кабелийн дээд тоо

LIFT_FROM, LIFT_M2, LIFT_KW, PUMP_KW = 6, 400., 7., .05
FOOD = 1 / 3                                         # худалдааны танхимд хүнсний эзлэх хэсэг
HEAT_W, COP, COS_X = 50., 1.05, .95                  # халаалтын ачаалал Вт/м²; дулааны насосны итгэлцүүр хамгийн хүйтэн цагт; цэнэглэгч, насосны cosφ
TP_R, TP_KM = 5., {400: 2.4, 630: 3., 1000: 3.9}     # дэд өртөөг багтаах тойргийн радиус, м; 2×кВА дэд өртөө = хэдэн км кабельтай тэнцэх
CELL, ROAD_M, TRIES, MORE = 24., 30., 25, 12         # нэр дэвшигч цэгийн алхам; гудамж хүртэлх зай, м; солилтын цэг; хамгийн цөөнөөс нэмж турших тоо
MAST = {"А": 12., "Б": 10., "В": 8.}                 # гудамжны зэрэглэл → шонгийн өндөр, м
SPAN, KZ, EFF, LMW = 4., 1.7, .45, 130.              # шонгийн зай / өндөр (норм ≤ 5, саад тойрох нөөцтэй); гэрлийн нөөц; гэрлийн урсгал ашиглалт; лм/Вт
LAMPS = (20, 30, 40, 50, 60, 80, 100, 120, 150, 180, 200)
LIGHT_H = 4050.                                      # нар тэнгэрийн хаяанаас 4°-аас доош байх цаг (47.9° өргөрөг)
SUN_MJ, ROOF, PV_KW, PV_K = 4979., .4, .2, 1.        # хэвтээ гадаргын цацраг, МЖ/м²·жил; дээврийн ашиглах хэсэг; кВт/м²; налуу ба алдагдлын итгэлцүүр
TRY = (("Цэнэглэгчтэй зогсоол 0 %", "ev", 0), ("Цэнэглэгчтэй зогсоол 20 %", "ev", 20), ("Цэнэглэгчтэй зогсоол 50 %", "ev", 50),
       ("Орон сууцны 10 % дулааны насосоор халах", "heat", 10), ("Орон сууцны 30 % дулааны насосоор халах", "heat", 30))

OPTIONS = [("kva", 0, "нэг хувьсгуурын чадал, кВА: 400 | 630 | 1000 (0 = хотын сүлжээний чадлуудаас сонгоно)"),
           ("count", 0, "дэд өртөөний тоо (0 = хамгийн цөөнөөс нэмж туршин сонгоно)"),
           ("chain", 5, "0.4 кВ-ын нэг шугамд холбох барилгын дээд тоо"),
           ("rings", 0, "10 кВ-ын цагиргийн тоо (0 = кабелийн даацаар)"),
           ("trade", 20., "доод давхрын үйлчилгээний талбайд худалдааны танхимын эзлэх хувь, %"),
           ("ev", 0., "цэнэглэгчтэй зогсоолын хувь, % (0 = ногоон барилгын шалгуурын доод хувь)"),
           ("heatpump", 0., "орон сууцны халаалтад цахилгаан дулааны насосны эзлэх хувь, %")]


# ── Ачаалал (БД 43-102-26, 7-р бүлэг) ──
@functools.lru_cache(1)
def table():
    """Нормын хүснэгтүүд: k — оргилд оролцох итгэлцүүр (мөр: хамгийн их ачаалалтай төрөл), kw — хувийн ачаалал, tg — tgφ."""
    k, cos = lim("pw.coincidence")["k"], {**lim("pw.cosphi_home"), **lim("pw.cosphi"), "light": lim("pw.lighting_cosphi"), "extra": COS_X}
    kw = {r["type"]: r["kw"] for r in lim("pw.enlarged_load")["rows"]}; a, l = lim("pw.apt_load"), lim("pw.lift_demand")
    return {"k": np.array([[1. if i == j or not r else k[r][c] for j, (_, c) in enumerate(KIND)] for i, (r, _) in enumerate(KIND)]),
            "kw": np.array([kw["shop_food"] * FOOD + kw["shop_goods"] * (1 - FOOD), kw["office"], kw["school_electric_canteen_gym"], kw["kindergarten"]]),
            "tg": {n: math.tan(math.acos(c)) for n, c in cos.items() if isinstance(c, (int, float))},
            "apt": (a["apartments"], a["electric_kw"]), "lift": ([1] + l["lifts"], [1.] + l["k_floors_upto_12"]), "ev_kw": norms.fact("b.power.risvollan_ev", "ногдох оргил, ажлын өдөр 17"),
            "power": lim("pw.building_formula")["k_power"], "zone": lim("pw.region_factor"), "park": lim("pw.coincidence_parking"), "light": lim("pw.lighting_demand")}


def demand(v):
    """v[…, COLS] — нэг элементэд (барилга, шугам, дэд өртөө) холбогдсон хэрэглэгчдийн нийлбэр → (P, кВт; S, кВА). Томьёо (1), (5), (6), (13)."""
    t = table(); tg = t["tg"]; v = np.asarray(v, float)
    hh, lift, pump, *_, ev, heat, light = np.moveaxis(v, -1, 0)
    flat, up, pub = np.interp(hh, *t["apt"]) * hh, np.interp(lift, *t["lift"]) * lift * LIFT_KW, v[..., 3:7] * t["kw"]
    p = np.concatenate([((flat + t["power"] * (up + pump)) * t["zone"])[..., None], pub], -1)
    q = np.concatenate([((flat * tg["apt_electric"] + t["power"] * (up * tg["lifts"] + pump * tg["pumps_ventilation"])) * t["zone"])[..., None],
                        pub * [tg["shop"], tg["office"], tg["school_canteen"], tg["kindergarten_kitchen"]]], -1)
    near = p >= .9 * p.max(-1, keepdims=True)                        # бараг тэнцүү ачаалалтай бол аль их дүнг авна (хүснэгт 17, тайлбар 1)
    w = t["k"][np.where(near, (p[..., None, :] * t["k"]).sum(-1), -1.).argmax(-1)]
    x = t["park"] * ev * t["ev_kw"] + heat
    pp, qq = (w * p).sum(-1) + x + t["light"] * light, (w * q).sum(-1) + x * tg["extra"] + t["light"] * light * tg["light"]
    return pp, np.hypot(pp, qq)


def pq(v):
    p, s = demand(v)
    return np.stack([p, np.sqrt(np.maximum(s * s - p * p, 0))], -1)


def consumers(plan, trade, ev, heat, lamps):
    """Барилга бүрийн хэрэглэгч (барилга × COLS). Гудамжны гэрлийг хамгийн ойрын барилгын мөрөнд нэмнэ."""
    b = plan.bld; res, room = b.role == "res", b.gfa_com * NET_RATIO
    v = {"hh": b.hh, "lift": np.where(res & (b.floors >= LIFT_FROM), np.ceil(b.fp / LIFT_M2), 0), "pump": b.hh * PUMP_KW, "shop": room * trade / 100, "office": room * (1 - trade / 100),
         "school": b.seats * (b.role == "school"), "kinder": b.seats * (b.role == "kinder"), "ev": b.hh * plan.par["traffic"]["carsPerHh"] * ev / 100,
         "heat": b.gfa_res * HEAT_W / 1000 / COP * heat / 100, "light": np.bincount(cKDTree(b[["x", "y"]]).query(sh.get_coordinates(lamps.geometry))[1], lamps.w / 1000, len(b))}
    return np.column_stack([v[c] for c in COLS]).astype(float)


def first_class(V):
    """I зэрэглэлийн хэрэглэгчтэй (лифт; сургууль, цэцэрлэгийн гал, дохиолол) эсэх."""
    return V[..., [COLS.index(c) for c in ("lift", "school", "kinder")]].sum(-1) > 0


def total(V, who, n):
    G = np.zeros((n, V.shape[1])); np.add.at(G, who, V)
    return G


# ── Дэд өртөөний байршил ──
@functools.lru_cache(2)
def fences(plan):
    """Үлдэх нэгж талбар (хувийн хашаа)."""
    p = read("parcels")
    return sh.STRtree(p.geometry[~p.pid.isin(plan.land["gone"]["p"])].to_numpy())


def around(plan, xy):
    """Дэд өртөөний гадна талаас барилгын хана, эмнэлгийн барилга, үлдэх хашаа хүртэлх зай, м."""
    pts, old, c = sh.points(xy), plan.kept.geometry.to_numpy(), ctx("clinic")
    care = old[:0] if c is None else old[sh.STRtree(old).query_nearest(c.geometry.to_numpy(), max_distance=20., all_matches=False)[1]]
    near = lambda t: t.query_nearest(pts, return_distance=True, all_matches=False)[1] - TP_R if len(t.geometries) else np.full(len(pts), np.inf)
    return near(sh.STRtree(np.r_[plan.bld.geometry.to_numpy(), old])), near(sh.STRtree(care)), near(fences(plan))


def zone_m():
    return next(r for r in lim("pw.protection_zone")["rows"] if r["class"] == "ohl_1_20_kv")["substation_heat_centre_each_side_m"]


def sites(plan, park=True):
    """Дэд өртөө багтах цэг: төлөвлөх газар, гудамжны дэргэд; барилга, хашаанаас нормын зайтай, үерийн зурвас, эгц налуу, сургууль, цэцэрлэгийн талбай, цэцэрлэгт хүрээлэнгээс гадуур.
    Гудамж нь хамгийн ойрын хананаас ойр байх нөхцөл тээврийн замыг барилгаар таслуулахгүй. → xy, гудамжны зангилаа, түүн хүртэлх зай"""
    net, g, s = plan.net, plan.green, plan.streets
    bar = [sh.buffer(x, TP_R) for x in (plan.flood, *plan.lots.geometry[plan.lots.role != "res"], *g.geometry[g.role.isin(["corridor", "yard", "pocket"] + ["park"] * park)])]
    land = plan.zones.union_all().buffer(-TP_R).difference(sh.union_all(bar + list(sh.buffer(s.geometry.to_numpy(), s.width / 2 + TP_R))))
    x0, y0, x1, y1 = land.bounds
    xy = np.stack(np.meshgrid(np.arange(x0, x1, 6.), np.arange(y0, y1, 6.)), -1).reshape(-1, 2)
    sh.prepare(land); xy = xy[sh.contains(land, sh.points(xy))]
    wall, care, fence = around(plan, xy); gap = lim("pw.tp_distance"); node, d = net.nearest(xy)
    dz = np.hypot(elev(xy + [6, 0]) - elev(xy - [6, 0]), elev(xy + [0, 6]) - elev(xy - [0, 6])) / 12
    ok = np.flatnonzero((np.minimum(wall, fence) >= zone_m()) & (wall >= gap["housing_public_window_m"]) & (care >= gap["clinic_hospital_building_m"]) & (dz < .15)
                        & (d <= np.minimum(wall + TP_R, ROAD_M)) & ~sh.intersects(plan.flood, sh.points(net.xy[node])))
    ok = ok[np.argsort(d[ok], kind="stable")]
    ok = ok[np.unique((xy[ok] // CELL).astype(int), axis=0, return_index=True)[1]]
    if park and len(ok) < 40:                                        # чөлөөт зохиомжид үлдсэн ногоон бүр «park»: гудамжны захын ногоонд зөвшөөрнө
        return sites(plan, False)
    return xy[ok], node[ok], d[ok]


def share(V, n):
    """Барилга бүрийн ачаалалд оруулах хувь, кВА: n бүлгийн дундаж ачааллыг хэрэглэгчийн төрөл бүрийн нэмэгдлээр нь хуваарилна."""
    m = V.sum(0) / n; s = demand(m)[1]; step = np.maximum(m * .01, 1e-6)
    q = V @ ((demand(m + np.diag(step))[1] - s) / step)
    return q * s * n / q.sum()


def allocate(C, q, cap, limit=np.inf):
    """Барилга бүрийг хамгийн бага зардалтай дэд өртөөнд; хэтэрсэн өртөөнөөс нэг кВА-д ногдох нэмэлт нь хамгийн бага барилгыг зайтай өртөө рүү шилжүүлнэ.
    Зардал шилжүүлэх бүрд зөвхөн өсдөг тул limit-д хүрмэгц зогсоно. → зардал, хуваарилалт (багтахгүй, limit-ээс хэтэрвэл inf, None)"""
    who = C.argmin(0); load, cost = np.bincount(who, q, len(C)), C.min(0).sum()
    while load.max() > cap:
        j = load.argmax(); i = np.flatnonzero(who == j)
        c = np.where(load[:, None] + q[i] <= cap, C[:, i], np.inf); c[j] = np.inf
        k = ((c.min(0) - C[j, i]) / q[i]).argmin(); to = c[:, k].argmin(); cost += c[to, k] - C[j, i[k]]
        if not cost < limit:
            return np.inf, None
        who[i[k]] = to; load[j] -= q[i[k]]; load[to] += q[i[k]]
    return cost, who


def polish(C, q, who, cap):
    """Нэг барилга шилжүүлэх, хоёр барилга солих алхмаар багтаамжид нь багтаан сайжруулна."""
    ix, load = np.arange(len(q)), np.bincount(who, q, len(C))
    while True:
        now, W = C[who, ix], C[who]
        one = np.where(load[:, None] + q <= cap, C - now, 0.)
        room = load[who][:, None] - q[:, None] + q <= cap
        two = np.where(room & room.T, W + W.T - now - now[:, None], 0.)
        if min(one.min(), two.min()) > -1e-6:
            return who
        if one.min() <= two.min():
            j, i = np.unravel_index(one.argmin(), one.shape); who[i] = j
        else:
            i, k = np.unravel_index(two.argmin(), two.shape); who[i], who[k] = who[k], who[i]
        load = np.bincount(who, q, len(C))


def locate(C, q, cap, n, own):
    """Багтаамжтай n-медиан: шуналтай нэмж, солилтоор сайжруулна; өмнөх шийдлээс (own) ба хоосноос эхэлсэн хоёрын хямдыг авна. C[цэг, барилга] — зардал.
    → (сонгосон цэгүүд, хуваарилалт) эсвэл None"""
    def search(own):
        while len(own) < n:
            c = np.minimum(C, C[own].min(0) if own else np.inf).sum(1); c[own] = np.inf
            own.append(int(c.argmin()))
        best, who = allocate(C[own], q, cap); better = True
        while better:
            better = False
            for a in range(n):
                rest = own[:a] + own[a + 1:]
                low = np.minimum(C, C[rest].min(0) if rest else np.inf).sum(1); low[own] = np.inf      # багтаамжгүй үеийн зардал: түүнээс доош буухгүй тул шалгах шаардлагагүй
                for j in low.argsort(kind="stable")[:TRIES]:
                    if low[j] >= best - 1e-6:
                        break
                    o = own[:a] + [int(j)] + own[a + 1:]; c, w = allocate(C[o], q, cap, best - 1e-6)
                    if w is not None:
                        own, best, who, better = o, c, w, True
        return best, own, who
    best, own, who = min((search(s) for s in ([list(own)[:n], []] if len(own) else [[]])), key=lambda x: x[0])
    return None if who is None else (own, polish(C[own], q, who, cap))


def siting(S, V, kva, n, own=(), force=False):
    """n дэд өртөөний байршил, хуваарилалт (баруунаас зүүн рүү дугаарлана). force — ачаалал багтахгүй байсан ч гаргана. → (цэгүүд, хуваарилалт, өртөө бүрийн ачаалал кВА)"""
    cap, q = kva * lim("pw.tp_load_factor")["overload_limit_dry"], share(V, n)
    for slack in (1., .97, .94, .9) + ((1.1, 1.3, 2., 9.) if force else ()):                          # q нь шугаман ойролцоолол: яг томьёогоор хэтэрвэл чангална
        a = locate(S["D"] * q, q, cap * slack, n, own)
        if a:
            o = np.argsort(S["xy"][a[0], 0], kind="stable"); who = np.argsort(o)[a[1]]; s = demand(total(V, who, n))[1]
            if s.max() <= cap or slack > 1:
                return [a[0][k] for k in o], who, s


# ── 0.4 кВ ──
def loss_max():
    """Дэд өртөөний шингээс барилгын оруулга хүртэл зөвшөөрөх алдагдал, %: (хоёр кабель ажиллахад, нэг нь тасрахад)."""
    v = lim("pw.voltage_drop")
    return v["derived_substation_to_building_input_pct"], v["deviation_at_consumer_pct"] - v["building_input_to_farthest_lamp_pct"]


def drop(m, z):
    """ΔU, %. m — (ΣP·L, ΣQ·L), кВт·м, квар·м; z — кабелийн огтлол."""
    return 100 * (np.asarray(m) @ [LV[z][1] * HOT, REACT]) / U ** 2


def feeders(tr, node, V, group, cap, chain):
    """Захаас дэд өртөө рүү явж, уулзвар дээр нийлэх шугамуудыг cap кВА, chain барилгад багтах хүртэл нэг болгоно.
    → шугам бүр: [нийлбэр хэрэглэгч, барилгууд, [(зангилаа c, c → эх чиглэлд дамжих хэрэглэгч)]]"""
    at, done = {}, []
    for i in group:
        at.setdefault(node[i], []).append([V[i], [i], []])
    for c in reversed(tr.order):
        L, out = at.pop(c, []), []
        if tr.parent[c] < 0:
            done += L; continue
        for f in sorted(L, key=lambda f: -demand(f[0])[1]) if len(L) > 1 else L:
            g = next((g for g in out if len(g[1]) + len(f[1]) <= chain and demand(g[0] + f[0])[1] <= cap), None)
            if g:
                g[0], g[1], g[2] = g[0] + f[0], g[1] + f[1], g[2] + f[2]
            else:
                out.append(f)
        for f in out:
            f[2].append((c, f[0]))
        at.setdefault(tr.parent[c], []).extend(out)
    return done


def lv(plan, node, hl, V, S, own, who, chain):
    """Бүх дэд өртөөний 0.4 кВ-ын сүлжээ. Огтлолыг хоёр кабелийн нэг нь тасарсан (нөгөө нь бүх ачааллыг дамжуулах) үеэр сонгоно; хэвийн үеийн алдагдал үүний хагас."""
    net, amps, (both, one) = plan.net, max(a for a, _ in LV.values()), loss_max(); cap = math.sqrt(3) * U * amps / 1000
    lines, segs, du = [], [], np.zeros(len(V)); count, split = np.zeros(len(net.len), int), np.zeros(len(net.len), bool)
    for k, j in enumerate(own):
        group = np.flatnonzero(who == k)
        if not len(group): continue                                  # ачаалал оногдоогүй дэд өртөө
        root, stub = S["node"][j], S["stub"][j]; tr = net.tree([root], node[group])
        n, sec, far, flow = np.zeros(net.n, int), np.zeros(net.n, int), np.zeros(net.n), np.zeros((net.n, len(COLS)))
        for v0, blds, via in feeders(tr, node, V, group, cap, chain):
            c = np.array([a for a, _ in via], int); v = np.array([a for _, a in via]).reshape(-1, len(COLS)); w = pq(v)
            M = {root: pq(v0) * stub}                                # эхээс зангилаа хүртэлх моментын нийлбэр: P·L, Q·L
            for i in np.argsort(tr.d[c]):
                M[c[i]] = M[tr.parent[c[i]]] + w[i] * net.len[tr.e[c[i]]]
            end = np.array([M[node[i]] for i in blds]) + pq(V[blds]) * hl[blds][:, None]
            s = float(demand(v0)[1]); amp = s * 1000 / math.sqrt(3) / U
            m, z = next(((m, z) for m in range(1, PAIRS + 1) for z in LV if amp / m <= LV[z][0] and drop(end, z).max() / m <= min(one, 2 * both)), (PAIRS, max(LV)))
            du[blds] = drop(end, z) / m; L = float(net.len[tr.e[c]].sum()) + stub
            lines.append({"tp": k, "bld": blds, "sec": z, "pairs": m, "kva": s, "amp": amp / m, "far": float(max(tr.d[node[i]] + stub + hl[i] for i in blds)), "cable": 2 * m * (L + hl[blds].sum())})
            n[c] += 2 * m; sec[c] = np.maximum(sec[c], z); flow[c] += v; split[tr.e[c]] |= first_class(v)
            far[c] = np.maximum(far[c], [drop(M[i], z) / m for i in c])
        count[tr.e[tr.nodes]] += n[tr.nodes]; mine = [x for x in lines if x["tp"] == k]
        G = tr.segments(kw=np.where(n > 0, demand(flow)[0], 0).round(1), section=sec, cables=n)
        G["du_pct"] = far[G.n0].round(2); segs.append(G[["kw", "section", "cables", "len", "du_pct", "geometry"]].assign(tp=k + 1))
        segs.append(gpd.GeoDataFrame({"kw": [round(float(demand(V[group].sum(0))[0]), 1)], "section": [max(x["sec"] for x in mine)], "cables": [sum(2 * x["pairs"] for x in mine)], "len": [float(stub)],
                                      "du_pct": [0.], "tp": [k + 1]}, geometry=[sh.linestrings([S["xy"][j], net.xy[root]])], crs=CRS))
    return {"lines": lines, "segs": segs, "du": du, "count": count, "split": split, "cable": sum(x["cable"] for x in lines)}


# ── 10 кВ ──
def supply(plan, on):
    """Тэжээлийн хоёр цэг (ТААМАГЛАЛ): одоогийн хувьсгуурт хамгийн ойр гудамжны зангилаануудаас хоорондоо хамгийн хол хоёр. on — төслийн гудамжтай холбогдсон зангилаа."""
    t = ctx("transformer")
    if t is None:
        raise SystemExit("Одоогийн хувьсгуурын давхарга алга: python -B planning/fetch_context.py")
    ids = np.flatnonzero(on); n = np.unique(ids[cKDTree(plan.net.xy[ids]).query(sh.get_coordinates(t.geometry))[1]]); xy = plan.net.xy[n]
    i, j = np.unravel_index(np.linalg.norm(xy[:, None] - xy, axis=-1).argmax(), (len(n), len(n)))
    return sorted((int(n[i]), int(n[j])), key=lambda k: -plan.net.xy[k][1])


def tours(D, q, cap, k):
    """0, 1 — эх үүсвэр. Дэд өртөөнүүдийг k цагирагт (0 → … → 1) хувааж нийт уртыг богиносгоно. Дараалалд 1 гэсэн тоо цагиргийн зааг тул нэг жагсаалтын
    хэсгийг урвуулах, нэг гишүүнийг шилжүүлэх хоёр алхам цагираг хоорондын шилжүүлгийг ч хамарна. → цагираг бүрийн дараалал"""
    D, q = D.tolist(), q.tolist()

    def cost(s):
        c = w = a = 0
        for b in s + [1]:
            c += D[a][b]; w += q[b]; a = b
            if b == 1:
                c += 1e6 * max(0., w / cap - 1) + (0 if w else 1e6); w = a = 0
        return c

    def near(s):
        n = len(s)
        for i in range(n):
            for j in range(i + 2, n + 1): yield s[:i] + s[i:j][::-1] + s[j:]
            r = s[:i] + s[i + 1:]
            for j in range(n):
                if j != i: yield r[:j] + [s[i]] + r[j:]
    best = (np.inf, None)
    for rank in (D[0], D[1], [a - b for a, b in zip(D[0], D[1])]):   # гурван өөр эхлэл: ойроос хол руу, хойноос урагш
        o = sorted(range(2, len(q)), key=lambda i: rank[i]); s = sum(([1] + o[i * len(o) // k:(i + 1) * len(o) // k] for i in range(k)), [])[1:]; c = cost(s)
        while (n := min(((cost(x), x) for x in near(s)), key=lambda x: x[0], default=(np.inf, s)))[0] < c - 1e-6:
            c, s = n
        best = min(best, (c, s), key=lambda x: x[0])
    s = best[1] + [1]; cut = [-1] + [i for i, x in enumerate(s) if x == 1]
    return [s[a + 1:b] for a, b in zip(cut, cut[1:])]


def mv(plan, S, own, V, who, src, rings):
    """10 кВ-ын цагирагууд. Нэг эх үүсвэр тасрахад цагиргийн бүх ачаалал нэг талаас дамжина: огтлол, хүчдэлийн алдагдлыг үүгээр тооцно."""
    net = plan.net; at, stub = np.r_[src, S["node"][own]], np.r_[0., 0., S["stub"][own]]; xy = np.vstack([net.xy[src], S["xy"][own]])
    D, pre = dijkstra(net.graph(), indices=at, return_predecessors=True); D = D[:, at] + stub[:, None] + stub
    w = np.vstack([np.zeros((2, 2)), pq(total(V, who, len(own)))]); q = np.hypot(*w.T); cap = math.sqrt(3) * UM * max(a for a, _ in MV.values())
    for k in ([rings] if rings else itertools.count(math.ceil(q.sum() / cap))):
        R = tours(D, q, cap, k)
        if rings or all(q[r].sum() <= cap for r in R):
            break
    out, count = [], np.zeros(len(net.len), int)
    for r in R:
        way, legs = [0, *r, 1], []
        for a, b in zip(way, way[1:]):
            path = [at[b]]
            while path[-1] != at[a]:
                path.append(int(pre[a, path[-1]]))
            path = path[::-1]; np.add.at(count, [net.key[(min(p), max(p))] for p in zip(path, path[1:])], 1)
            legs.append({"a": a, "b": b, "len": float(D[a, b]), "geometry": sh.linestrings(np.vstack([xy[a:a + 1][:a > 1], net.xy[path], xy[b:b + 1][:b > 1]]))})
        amp = float(q[r].sum() / math.sqrt(3) / UM); sec = next((z for z in MV if amp <= MV[z][0]), max(MV)); run = np.cumsum([x["len"] for x in legs])
        far = [100 * (w[r].T @ d) @ [MV[sec][1] * HOT, REACT] / 1e6 / UM ** 2 for d in (run[:-1], run[-1] - run[:-1])]
        out.append({"tp": [x - 2 for x in r], "kva": float(q[r].sum()), "amp": amp, "sec": sec, "len": float(run[-1]), "du": float(max(far)), "legs": legs})
    return {"rings": out, "count": count, "cable": sum(r["len"] for r in out)}


def design(plan, S, node, hl, V, kva, count, src, rings, chain):
    """Нэг чадлын хувьсгуурын бүтэн хувилбар: дэд өртөөний тоог хамгийн цөөнөөс нэгээр нэмж, алдагдал хэтэрсэн барилга цөөн, дараа нь индекс бага тоог авна."""
    low = max(1, math.ceil(demand(V.sum(0))[1] / kva / lim("pw.tp_load_factor")["overload_limit_dry"])); best, own, worse = None, (), 0
    for n in ([count] if count else range(low, low + 8 * MORE)):      # хуваарилалт олдтол тоог нэмнэ; олдсоны дараа MORE-оос цааш явахгүй
        if best is not None and n >= low + MORE:
            break
        a = siting(S, V, kva, n, own, bool(count))
        if a is None:
            continue
        own, who, load = a; N = lv(plan, node, hl, V, S, own, who, chain)
        d = {"kva": kva, "n": n, "own": own, "who": who, "load": load, "lv": N, "bad": int((N["du"] > loss_max()[1] + 1e-9).sum()), "index": N["cable"] / 1000 + n * TP_KM[kva]}
        if best is None or (d["bad"], d["index"]) < (best["bad"], best["index"]):
            best, worse = d, 0
        else:
            worse += 1
        if worse == 2:
            break
    if best is None:
        return None
    best["mv"] = mv(plan, S, best["own"], V, best["who"], src, rings); best["index"] += best["mv"]["cable"] / 1000
    return best


# ── Гудамжны гэрэл ──
def lit_streets(plan):
    """Гэрэлтүүлэх гудамж: зэрэглэл, норм (лк), талын тоо, шонгийн зай, гэрэлтүүлэгчийн чадал. Гэрлийн урсгал = норм × талбай × нөөц / ашиглалт.
    Хөдөлгөөний эрчим тодорхойгүй: А, Б зэрэглэлд нормын их утгыг, дотоод гудамжид цагт 500 хүртэл нэгжийнхийг авна. Ижил гудамжуудыг уулзвараас уулзвар хүртэл
    нэгтгэж, төрөл бүрд нэг чадлын гэрэлтүүлэгч тавина; хамгийн том нь хүрэлцэхгүй бол шонг ойртуулна."""
    lux = {c: [r["lux"] for r in lim("pw.lighting_lux")["rows"] if r["class"] == c] for c in MAST}; yard = lim("pw.lighting_lux_ped")
    s, r, kind = plan.streets, gpd.clip(plan.roads[plan.roads.cls != "walk"], plan.boundary), {}
    r = r.assign(geometry=r.difference(sh.union_all(fences(plan).geometries))).explode(index_parts=False)      # хувийн хашаан доторх замыг эзэмшигч өөрөө гэрэлтүүлнэ
    for w, g in zip(s.width, s.geometry):
        kind.setdefault(("В", w, max(min(lux["В"]), yard["microdistrict_main_carriageway"]), True), []).append(g)
    for c, h, g in zip(r.cls, r.hw, r.geometry):
        k = "В" if c != "arterial" else "А" if h in ("trunk", "primary") else "Б"
        e = yard["microdistrict_secondary_carriageway_entrance_path"] if c == "service" else min(lux[k]) if k == "В" else max(lux[k])
        kind.setdefault((k, P["roadWidth"].get(h, P["roadWidth"]["residential"]), e, False), []).append(g)
    rows = [(*k, g) for k, gs in kind.items() for g in sh.get_parts(sh.line_merge(sh.union_all(gs))) if g.geom_type == "LineString" and g.length > 15]
    G = gpd.GeoDataFrame([x[:4] for x in rows], columns=["class", "width", "norm", "new"], geometry=[x[4] for x in rows], crs=CRS)
    G["len"] = G.length; G["h"] = G["class"].map(MAST); G["sides"] = np.where(G.width > lim("pw.lighting_sides"), 2, 1)
    need = G.norm * KZ * G.width / G.sides / EFF / LMW; span = np.minimum(SPAN * G.h, LAMPS[-1] / need)                       # нэг метрт шаардагдах Вт; шонгийн зай
    G["w"] = [next((x for x in LAMPS if x >= a - 1e-6), LAMPS[-1]) for a in need * span]
    G["n"] = np.ceil(G.len / span - 1e-6).astype(int)
    G["step"] = G.len / G.n; G["lux"] = G.norm * G.w / (need * G.step)
    return G


def lighting(plan):
    """Шон зорчих хэсгийн захад, хувийн хашаа, барилга, бусад гудамжны зорчих хэсгээс гадуур. Саадтай бол нормын зайнд багтаан гудамж дагуу шилжүүлж, хашлагад ойртуулж, эсвэл
    (нэг талдаа шонтой бол) нөгөө талд тавина. Өөр гэрлийн дэргэд давхар тавихгүй. Дараа нь гудамжны тэнхлэгийн цэг бүрээс хамгийн ойрын гэрэл хүртэлх зайг хэмжиж (хоёр дахин авбал
    дараалсан хоёр гэрлийн зай), нормоос хол бол хамгийн харанхуй цэгт шон нэмнэ. → шон, гудамж (gap — зай/өндөр, at — тэр хэсгийн хамгийн ойрын шон)"""
    G = lit_streets(plan); L, half, step, h, geo = G.len.to_numpy(), G.width.to_numpy() / 2, G.step.to_numpy(), G.h.to_numpy(), G.geometry.to_numpy()
    kerb, most = lim("pw.lighting_pole_offset"), lim("pw.lighting_pole_spacing")["spacing_to_height_max"]["one_sided_axial_rectangular"]
    far, close, move = kerb["kerb_arterial_min_m"], kerb["kerb_min_m"], np.maximum(0, .95 * most * h - step) / 2
    axis, clear = sh.STRtree(geo), half + np.where(G.new, -far, close) - .05                         # шинэ гудамжны өргөнд явган зам багтсан
    walls = sh.STRtree(np.r_[plan.bld.geometry.to_numpy(), plan.kept.geometry.to_numpy()])

    def free(xy):
        p = sh.points(xy); ok = np.ones(len(p), bool); i, j = axis.query(p, predicate="dwithin", distance=clear.max())
        ok[i[sh.distance(p[i], axis.geometries[j]) < clear[j]]] = False
        ok[walls.query(p, predicate="dwithin", distance=1.)[0]] = False; ok[fences(plan).query(p, predicate="within")[0]] = False
        return ok

    def place(i, at, side, two):
        """i гудамжны at м дээр шон тавих чөлөөт цэг; олдохгүй бол NaN."""
        xy = np.full((len(i), 2), np.nan)
        for f, e, s in itertools.product((1, -1), (far, close), (0, .25, -.25, .5, -.5, .75, -.75, 1, -1)):
            k = np.flatnonzero(np.isnan(xy[:, 0]) & ((f > 0) | ~two)); d = np.clip(at[k] + s * move[i[k]], 0, L[i[k]])
            a, b = (sh.get_coordinates(sh.line_interpolate_point(geo[i[k]], np.clip(d + x, 0, L[i[k]]))) for x in (-1, 1)); t = (b - a) / np.linalg.norm(b - a, axis=1)[:, None]
            p = (a + b) / 2 + np.c_[-t[:, 1], t[:, 0]] * ((half + np.where(G.new, -e, e))[i[k]] * side[k] * f)[:, None]; ok = free(p); xy[k[ok]] = p[ok]
        return xy
    i = np.repeat(np.arange(len(G)), G.n); at = np.concatenate([(np.arange(n) + .5) * l / n for n, l in zip(G.n, L)]); two = G.sides.to_numpy()[i] == 2
    side = np.r_[np.ones(len(i), int), np.full(two.sum(), -1)]; i, at, two = np.r_[i, i[two]], np.r_[at, at[two]], np.r_[two, two[two]]; xy = place(i, at, side, two)
    old = ctx("street_light"); old = np.zeros((0, 2)) if old is None else sh.get_coordinates(old.geometry); keep, put = list(old), []
    for k in np.lexsort((at, -L[i], G["class"].map("АБВ".index).to_numpy()[i])):
        if np.isfinite(xy[k, 0]) and (not keep or np.hypot(*(np.array(keep) - xy[k]).T).min() > (.3 if two[k] else .5) * step[i[k]]):
            keep.append(xy[k]); put.append(i[k])
    n = np.maximum(2, L // 2).astype(int); k = np.repeat(np.arange(len(G)), n); pos = np.concatenate([np.linspace(0, l, x) for l, x in zip(L, n)])
    probe, first = sh.get_coordinates(sh.line_interpolate_point(geo[k], pos)), np.r_[0, np.cumsum(n)[:-1]]
    while True:
        d, near = cKDTree(np.array(keep)).query(probe); worst = np.array([f + np.argmax(d[f:f + x]) for f, x in zip(first, n)]); gap = 2 * d[worst] / h
        j, was = np.flatnonzero(gap > most), len(keep)
        for x, p in zip(j, place(j, pos[worst[j]], np.ones(len(j), int), np.zeros(len(j), bool))):
            if np.isfinite(p[0]) and np.hypot(*(np.array(keep) - p).T).min() > .2 * step[x]:
                keep.append(p); put.append(x)
        if len(keep) == was:
            break
    xy = np.array(keep[len(old):]); A = gpd.GeoDataFrame({"street": put}, geometry=sh.points(xy), crs=CRS).join(G[["class", "w", "h", "norm", "new"]], on="street")
    o = np.lexsort((xy[:, 1], xy[:, 0])); A = A.iloc[o].reset_index(drop=True); A["id"] = [f"Ш{x + 1:04d}" for x in range(len(A))]; name = np.r_[np.full(len(old), "одоогийн гэрэл", object), A.id.to_numpy()[np.argsort(o)]]
    G["gap"], G["at"] = gap, name[near[worst]]
    return A, G


# ── Шуудуу, хувилбар ──
def trench(net, N, M, V, S, own, hl):
    """Кабелийн шуудуу, м. Нэг шуудуунд нормын дээд тооны кабель; I зэрэглэлийн барилгын харилцан нөөцлөх хоёр кабель тус тусдаа шуудуунд.
    → гудамжаар, дэд өртөөний гарц, барилгын оруулга; нэг шуудууны кабелийн их тоо"""
    most, n = lim("pw.cable_trench_max"), N["count"] + M["count"]; leave = np.full(len(own), 2)
    np.add.at(leave, [x["tp"] for x in N["lines"]], [2 * x["pairs"] for x in N["lines"]])
    k, ks = np.maximum(np.ceil(n / most), np.where(N["split"], 2, n > 0)), np.ceil(leave / most)
    return float((k * net.len).sum()), float((ks * S["stub"][own]).sum()), float((hl * np.where(first_class(V), 2, 1)).sum()), int(max((n / np.maximum(k, 1)).max(), (leave / ks).max()))


def scenarios(plan, S, V, lamps, kva, trade, ev, heat):
    """Цахилгаан автомашин, дулааны насосны хувилбарт ачаалалд хүрэлцэх хамгийн цөөн дэд өртөө (хүчдэлийн алдагдлаар нэмэхээс өмнөх тоо)."""
    rows = []
    for name, v in [("Энэ тооцоо", V)] + [(name, consumers(plan, trade, x if key == "ev" else ev, x if key == "heat" else heat, lamps)) for name, key, x in TRY]:
        s = float(demand(v.sum(0))[1]); low = math.ceil(s / kva / lim("pw.tp_load_factor")["overload_limit_dry"])
        cap = kva * lim("pw.tp_load_factor")["overload_limit_dry"]; big = float(demand(v)[1].max()) > cap      # ганц барилга нэг өртөөний чадлаас хэтэрвэл тоо нэмээд тусгүй
        n = None if big else next((n for n in range(max(1, low), low + 3 * MORE) if n <= len(S["xy"]) and siting(S, v, kva, n)), None)
        if n is None:
            rows.append([name, s / 1000, s / plan.hh, "багтахгүй", "—"]); continue
        rows.append([name, s / 1000, s / plan.hh, n, n - rows[0][3] if rows and isinstance(rows[0][3], int) else 0])
    return rows


def solar(plan):
    """→ чадал, кВт; жилийн үйлдвэрлэл, МВт·ц"""
    kw = float(plan.bld.fp.sum()) * ROOF * PV_KW
    return kw, kw * SUN_MJ / 3.6 * PV_K / 1000


# ── Гаралт ──
def build(plan, kva=0, count=0, chain=5, rings=0, trade=20., ev=0., heatpump=0.):
    if kva and kva not in TP_KM:
        raise SystemExit(f"--kva нь {', '.join(map(str, TP_KM))}-ын аль нэг байна")
    R = Report(plan, "power", "Цахилгаан хангамж, гадна гэрэлтүүлэг", {"kva": kva, "count": count, "chain": chain, "rings": rings, "trade": trade, "ev": ev, "heatpump": heatpump})
    net, b = plan.net, plan.bld; ev = ev or lim("pw.ev")["min_share_of_parking"] * 100
    lamps, lit = lighting(plan); V = consumers(plan, trade, ev, heatpump, lamps); node, hook = net.hook(b.geometry); hl = sh.length(hook)
    xy, at, stub = sites(plan); u, inv = np.unique(node, return_inverse=True)
    D = dijkstra(net.graph(), indices=u)[:, at].T[:, inv] + stub[:, None] + hl; ok = np.isfinite(D).all(1)
    S = {"xy": xy[ok], "node": at[ok], "stub": stub[ok], "D": D[ok]}; src = supply(plan, np.isfinite(net.dist([node[0]])))
    alts = [design(plan, S, node, hl, V, k, count, src, rings, chain) for k in ((kva,) if kva else TP_KM)]; alts = [a for a in alts if a]
    if not alts:
        raise ValueError("Дэд өртөөний хуваарилалт олдсонгүй")
    A = min([a for a in alts if a["kva"] in lim("pw.tp_city_sizes")] or alts, key=lambda a: (a["bad"], a["index"]))
    loads(R, plan, V, trade, ev, heatpump); network(R, plan, S, A, alts, V, hook, hl, src); streets(R, lamps, lit)
    outlook(R, plan, A, V, scenarios(plan, S, V, lamps, A["kva"], trade, ev, heatpump), src)
    return R


def loads(R, plan, V, trade, ev, heatpump):
    W = V.sum(0); p, s = demand(W); rows = []
    for name, unit, cols in (("Орон сууц (лифт, насостой)", "айл", ("hh", "lift", "pump")), ("Худалдааны танхим", "м²", ("shop",)), ("Үйлчилгээ, оффис", "м²", ("office",)), ("Сургууль", "сурагч", ("school",)),
                             ("Цэцэрлэг", "хүүхэд", ("kinder",)), ("Цахилгаан автомашин", "машин", ("ev",)), ("Дулааны насос", "кВт", ("heat",)), ("Гудамжны гэрэл", "кВт", ("light",))):
        v = np.where(np.isin(COLS, cols), W, 0.)
        if v.any():
            rows.append([name, round(float(W[COLS.index(cols[0])])), unit, float(demand(v)[0])])
    R.table("loads", "Ачаалал хэрэглэгчийн төрлөөр (тус бүрийн оргил; нэг цагт бүгд давхцахгүй)", ["Хэрэглэгч", "Хэмжээ", "Нэгж", "Оргил, кВт"], rows)
    R.kpi("load", "Төслийн нийт тооцоот ачаалал", float(s) / 1000, "МВА", f"{fmt(float(p) / 1000)} МВт"); R.kpi("load_flat", "Айлд ногдох оргил (лифт, насостой)", rows[0][3] / plan.hh, "кВт")
    small = int(next(r["type"] for r in lim("pw.reliability")["rows"] if r["type"].startswith("housing_electric_stove_upto")).split("_")[4])
    I = first_class(V); III = ~I & (plan.bld.hh.to_numpy() <= small)
    R.table("reliability", "Найдваржилтын зэрэглэл ба тэжээл", ["Зэрэглэл", "Барилга", "Тоо", "Тэжээл"],
            [["I", "лифттэй орон сууц, сургууль, цэцэрлэг (лифт, гал, дохиолол)", int(I.sum()), "хоёр хувьсгуур, тусдаа шуудуутай хоёр кабель, нөөцийг автоматаар залгана"],
             ["II", f"лифтгүй, {small}-аас олон айлтай орон сууц", int((~I & ~III).sum()), "хоёр хувьсгуур, хоёр кабель, нөөцийг жижүүр залгана"],
             ["III", f"{small} хүртэл айлтай орон сууц", int(III.sum()), "нэг тэжээл хүрэлцэнэ; энд хөрш барилгатай нэг шугамд орсон тул хоёр кабельтай"]])
    R.kpi("class1", "I зэрэглэлийн хэрэглэгчтэй барилга", int(I.sum()), "ш"); R.qty("avr", "Нөөц тэжээлийг автоматаар залгах төхөөрөмж (барилгын оруулга)", int(I.sum()), "ш")
    R.assume("lift", "Лифттэй барилга", LIFT_FROM, "давхраас", f"{fmt(LIFT_M2)} м² суурь тутамд нэг лифт, {fmt(LIFT_KW)} кВт хөдөлгүүр; лифтний норм (БНбД 31-01-10) норм, дүрмийн санд алга")
    R.assume("pump", "Насос, дулааны зангилаа, нэг айлд", PUMP_KW, "кВт", "зураг төсөл гарах хүртэлх ойролцоо утга")
    R.assume("trade", "Доод давхрын үйлчилгээний талбайд худалдааны танхим", trade, "%", f"талбайн {fmt(NET_RATIO * 100)} % нь ашигтай, танхимын гуравны нэг нь хүнсний; үлдсэнийг оффисын ачааллаар. Цахилгаан зуухтай хоолны газар орвол ачаалал өснө")
    R.assume("ev", "Цэнэглэгчтэй зогсоол", ev, "%", f"сайн дурын ногоон барилгын шалгуурын доод хувь (БД 25-102-24); оргилд нэг машинд {fmt(table()['ev_kw'])} кВт — Тронхеймын хорооллын хэмжилт")
    R.assume("heat", "Орон сууцны халаалтын ачаалал", HEAT_W, "Вт/м²", f"−39°C-ийн цагт; дулааны насосны хувиргалтын итгэлцүүр {fmt(COP)} (Улаанбаатарт хүйтэн өдөр хэмжсэн хамгийн бага, дундаж нь 1.86). Дулаан хангамжийн тооцоотой тулгана")


def network(R, plan, S, A, alts, V, hook, hl, src):
    net, b, N, M, n, kva, own, who = plan.net, plan.bld, A["lv"], A["mv"], A["n"], A["kva"], A["own"], A["who"]
    (both, one), top, du, xy, G = loss_max(), lim("pw.tp_load_factor")["overload_limit_dry"], N["du"], S["xy"][own], total(V, who, n)
    no, lines = [f"ДӨ-{k + 1}" for k in range(n)], N["lines"]; wall, care, fence = around(plan, xy); far = [max((x["far"] for x in lines if x["tp"] == k), default=0.) for k in range(n)]
    R.table("alternatives", "Хувьсгуурын чадлын хувилбар", ["Дэд өртөө", "Тоо", "Нэг өртөөнд айл", "0.4 кВ-ын кабель, км", "10 кВ-ын кабель, км", "Хамгийн хол барилга, м", "Алдагдал хэтэрсэн барилга", "Индекс, км", "Сонгосон"],
            [[f"2×{a['kva']} кВА", a["n"], plan.hh / a["n"], a["lv"]["cable"] / 1000, a["mv"]["cable"] / 1000, max(x["far"] for x in a["lv"]["lines"]), a["bad"], a["index"],
              "✓" if a is A else "" if a["kva"] in lim("pw.tp_city_sizes") else "хотын сүлжээний чадал биш, харьцуулалтад"] for a in alts])
    spot = {"court": "орон сууцны хашаа", "pocket": "жижиг ногоон талбай", "slope": "налуугийн ногоон зурвас"}; where = np.full(n, "хороолол доторх чөлөөт газар", object)
    i, j = sh.STRtree(plan.green.geometry.to_numpy()).query(sh.points(xy), predicate="within"); where[i] = [spot.get(r, where[0]) for r in plan.green.role.to_numpy()[j]]
    R.table("substations", "Дэд өртөө", ["Дугаар", "Газар", "Барилга", "Айл", "Ачаалал, кВА", "Хэвийн үед, %", "Нэг хувьсгуур тасрахад, %", "0.4 кВ-ын шугам", "Хамгийн хол барилга, м", "Барилгын хана хүртэл, м"],
            [[no[k], where[k], int((who == k).sum()), round(G[k, 0]), A["load"][k], 50 * A["load"][k] / kva, 100 * A["load"][k] / kva, sum(x["tp"] == k for x in lines), far[k], wall[k]] for k in range(n)])
    hard = sorted(lines, key=lambda x: -max(du[x["bld"]]))[:10]
    R.table("feeders", "0.4 кВ-ын хамгийн их алдагдалтай шугам", ["Дэд өртөө", "Барилга", "Ачаалал, кВА", "Кабель", "Хамгийн хол, м", "Алдагдал, хоёр кабельтай, %", "Алдагдал, нэг нь тасрахад, %"],
            [[no[x["tp"]], ", ".join(b.id[x["bld"]]), x["kva"], f"{2 * x['pairs']} × (4×{x['sec']} мм²)", x["far"], max(du[x["bld"]]) / 2, max(du[x["bld"]])] for x in hard])
    R.table("rings", "10 кВ-ын цагираг", ["Цагираг", "Дараалал", "Ачаалал, МВА", "Урт, км", "Кабель", "Гүйдэл, нэг талаас тэжээхэд, А", "Хүчдэлийн алдагдал, нэг талаас тэжээхэд, %"],
            [[k + 1, " – ".join(no[t] for t in r["tp"]), r["kva"] / 1000, r["len"] / 1000, f"3×{r['sec']} мм²", r["amp"], r["du"]] for k, r in enumerate(M["rings"])])
    st, out, house, per = trench(net, N, M, V, S, own, hl)
    R.kpi("tp", "Дэд өртөө", n, "ш", f"2×{kva} кВА, нэг өртөөнд дунджаар {fmt(plan.hh / n)} айл"); R.kpi("tp_load", "Дэд өртөөний хамгийн их ачаалал, хэвийн үед", 50 * A["load"].max() / kva, "%", "хоёр хувьсгуурын нийт чадалд")
    R.kpi("lv_km", "0.4 кВ-ын кабель", N["cable"] / 1000, "км", "шугам бүр харилцан нөөцлөх хоёр кабельтай; барилгын оруулга орсон"); R.kpi("mv_km", "10 кВ-ын кабель", M["cable"] / 1000, "км", f"{len(M['rings'])} цагираг")
    R.kpi("trench_km", "Кабелийн шуудуу", (st + out + house) / 1000, "км", f"үүнээс барилгын оруулга {fmt(house / 1000)} км"); R.kpi("far", "Дэд өртөөнөөс хамгийн хол барилга", max(far), "м", "гудамжаар"); R.kpi("du", "Хүчдэлийн алдагдал, хамгийн их", du.max() / 2, "%", f"нэг кабель тасрахад {fmt(du.max())} %")
    bad = b.id[du > one + 1e-9]
    R.check("0.4 кВ-ын хүчдэлийн алдагдал барилгын оруулга хүртэл, хоёр кабель ажиллахад", du.max() / 2, "<=", "pw.voltage_drop", limit=both, unit="%", where=b.id[du / 2 > both + 1e-9], total=len(b), note="барилга доторх 3 %-ийг хассан үлдэгдэл")
    R.check("0.4 кВ-ын хүчдэлийн алдагдал барилгын оруулга хүртэл, нэг кабель тасрахад", du.max(), "<=", "pw.voltage_drop", limit=one, unit="%", where=bad, total=len(b), note="хэрэглэгч дээрх зөвшөөрөгдөх хазайлтаас барилга доторх алдагдлыг хассан; дэд өртөөний шинд хэвийн хүчдэл байна гэж үзэв")
    R.check("Нэг хувьсгуур тасрахад нөгөөгийн ачаалал", A["load"].max() / kva, "<=", "pw.tp_load_factor", limit=top, unit="чадлын хувь", where=[no[k] for k in range(n) if A["load"][k] > kva * top + 1e-6], total=n, note="хуурай хувьсгуур")
    R.check("Дэд өртөөний ханаас орон сууц, олон нийтийн барилга хүртэл", wall.min(), ">=", "pw.tp_distance", limit=lim("pw.tp_distance")["housing_public_window_m"], where=[no[k] for k in np.flatnonzero(wall < lim("pw.tp_distance")["housing_public_window_m"] - 1e-9)], total=n, note=f"дэд өртөөг {fmt(TP_R)} м радиуст багтана гэж үзэв")
    if np.isfinite(care).any():
        R.check("Дэд өртөөний ханаас эмнэлгийн барилга хүртэл", care.min(), ">=", "pw.tp_distance", limit=lim("pw.tp_distance")["clinic_hospital_building_m"], total=n)
    R.check("Дэд өртөөний хамгаалалтын зурвас дахь барилга, үлдэх хашаа", min(wall.min(), fence.min()), ">=", "pw.protection_zone", limit=zone_m(), unit="м", total=n)
    R.check("Нэг хувьсгуурын чадал", kva, "<=", "pw.tp_max_kva"); R.check("Барилга бүрд орох харилцан нөөцлөх кабель", 2 * min(x["pairs"] for x in lines), ">=", "pw.category_rules", limit=lim("pw.category_rules")["II"]["single_cable_line_min_cables"], unit="ш", total=len(b))
    R.check("10 кВ-ын бие даасан тэжээлийн эх үүсвэр", None, ">=", "pw.fire_supply", limit=lim("pw.fire_supply")["independent_sources"], unit="ш", note="цагираг хоёр талаас тэжээгдэхээр төлөвлөсөн; хоёр цэг өөр дэд станцаас тэжээгдэх эсэх мэдэгдэхгүй")
    R.check("Нэг шуудууны кабель", per, "<=", "pw.cable_trench_max")
    R.qty(f"tp_{kva}", f"Дэд өртөө 2×{kva} кВА, хуурай хувьсгууртай", n, "ш")
    for z in sorted({x["sec"] for x in lines}):
        R.qty(f"lv_{z}", f"0.4 кВ-ын кабель 4×{z} мм²", sum(x["cable"] for x in lines if x["sec"] == z), "м")
    for z in sorted({r["sec"] for r in M["rings"]}):
        R.qty(f"mv_{z}", f"10 кВ-ын кабель 3×{z} мм²", sum(r["len"] for r in M["rings"] if r["sec"] == z), "м")
    R.qty("trench", "Кабелийн шуудуу", st + out + house, "м", depth=lim("pw.cable_depth")["kv_upto_20_m"], house=house)
    R.assume("cable", "Кабелийн даац", f"4×{min(LV)}–4×{max(LV)}; 3×{min(MV)}–3×{max(MV)}", "мм²", f"хөнгөн цагаан судалтай, полиэтилен тусгаарлагатай; гүйдлийг БД 43-101-03-ын 1.3.9-р хүснэгтийн ижил огтлолынхоос ихгүй, эсэргүүцлийг үйлдвэрийн цуваанаас, ажлын халуунд {HOT} дахин авав")
    R.assume("tp_index", "Дэд өртөөг кабельтай тэнцүүлэх жин", ", ".join(f"2×{k}: {fmt(v)}" for k, v in TP_KM.items()), "км", "хувилбар харьцуулах индекс = 0.4 ба 10 кВ-ын кабелийн км + өртөө бүрийн жин; төсвийн үнээр нягтална")
    R.assume("supply", "10 кВ-ын тэжээлийн цэг", 2, "ш", "одоогийн хувьсгууруудад ойр, хоорондоо хамгийн хол хоёр зангилаа; одоогийн 10 кВ-ын шугам мэдэгдэхгүй")
    if len(bad):
        R.table("levers", "Зөрчлийг засах боломж", ["Зөрчил", "Юуг өөрчлөх", "Команд", "Хүлээгдэх үр дүн"], [[f"{len(bad)} барилгад нэг кабель тасрахад алдагдал {fmt(du.max())} %", "дэд өртөө нэмж, ачааллын төвд ойртуулах", command(plan, f"--count {n + 2}"), "хамгийн хол шугам богиносно"],
                                                                                                                  [f"{len(bad)} барилгад нэг кабель тасрахад алдагдал {fmt(du.max())} %", "нэг шугамын барилгыг цөөлөх", command(plan, "--chain 3"), "шугамын ачаалал буурна, кабель уртасна"]])
    segs = gpd.pd.concat(N["segs"], ignore_index=True); at = {i: x for x in lines for i in x["bld"]}
    segs = gpd.pd.concat([segs, gpd.GeoDataFrame({"id": b.id, "kw": demand(V)[0].round(1), "section": [at[i]["sec"] for i in range(len(b))], "cables": [2 * at[i]["pairs"] for i in range(len(b))], "len": hl, "du_pct": du.round(2), "tp": who + 1}, geometry=hook, crs=CRS)], ignore_index=True)
    segs["du1_pct"] = segs.du_pct; segs["du_pct"] = (segs.du_pct / 2).round(2)                                    # du_pct — хоёр кабель ажиллахад, du1_pct — нэг нь тасрахад
    R.layer("power_04", segs); names = ["Тэжээл 1", "Тэжээл 2"] + no
    R.layer("power_10", gpd.GeoDataFrame([{"ring": k + 1, "a": names[x["a"]], "b": names[x["b"]], "section": r["sec"], "len": x["len"], "geometry": x["geometry"]} for k, r in enumerate(M["rings"]) for x in r["legs"]], crs=CRS))
    R.layer("substation", gpd.GeoDataFrame({"no": no, "kva": f"2×{kva}", "load_kva": A["load"].round(), "load_pct": (50 * A["load"] / kva).round(1), "one_pct": (100 * A["load"] / kva).round(1), "flats": G[:, 0].round(), "bld": np.bincount(who, minlength=n)}, geometry=sh.points(xy), crs=CRS))
    R.layer("power_source", gpd.GeoDataFrame({"no": names[:2]}, geometry=sh.points(net.xy[src]), crs=CRS))


def streets(R, lamps, lit):
    lit["poles"] = np.bincount(lamps.street, minlength=len(lit)); new = lamps.new; kw = lamps.w.sum() / 1000; ratio = lim("pw.lighting_pole_spacing")["spacing_to_height_max"]["one_sided_axial_rectangular"]
    R.table("lighting", "Гудамжны гэрэл", ["Гудамж", "Зэрэглэл", "Норм, лк", "Урт, км", "Шон", "Өндөр, м", "Гэрэлтүүлэгч, Вт", "Чадал, кВт"],
            [["шинэ" if k[0] else "одоогийн", k[1], k[2], g.len.sum() / 1000, int(g.poles.sum()), g.h.max(), f"{int(g.w.min())}–{int(g.w.max())}" if g.w.min() < g.w.max() else str(int(g.w.max())), (g.poles * g.w).sum() / 1000] for k, g in lit.groupby(["new", "class", "norm"], sort=True)])
    R.kpi("poles", "Гэрлийн шон", len(lamps), "ш", f"шинэ гудамжид {int(new.sum())}, одоогийн зам дагуу {int((~new).sum())}"); R.kpi("light_kw", "Гудамжны гэрэлтүүлэг", kw, "кВт", f"жилд {fmt(kw * LIGHT_H / 1000)} МВт·ц")
    wide = lit[lit.gap > ratio + 1e-6]
    R.check("Гэрлийн шонгийн зай, өндөрт харьцуулсан", lit.gap.max(), "<=", "pw.lighting_pole_spacing", limit=ratio, unit="дахин", where=sorted(set(wide["at"])), total=len(lit),
            note="одоогийн замд хашаа, барилга тулсан тул шон багтаагүй хэсэг; дугаар нь тэр хэсэгт хамгийн ойр шон" if len(wide) else "")
    g = lim("pw.lighting_height_glare"); flux = lamps.w * LMW; hmin = np.array(g["semi_wide_m"], float)[np.searchsorted([x or np.inf for x in g["flux_lm_upto"]], flux)]
    R.check("Шонгийн өндөр, гялбааны доод хэмжээнд харьцуулсан", (lamps.h / hmin).min(), ">=", "pw.lighting_height_glare", limit=1., unit="дахин", where=lamps.id[lamps.h < hmin], total=len(lamps))
    R.check("Дундаж гэрэлтэлт, нормд харьцуулсан", (lit.lux / lit.norm)[lit.poles > 0].min(), ">=", "pw.lighting_lux", limit=1., unit="дахин", note="шонгийн зураг төслийн зайгаар; А, Б зэрэглэлд нормын их утга")
    R.qty("pole_new", "Гэрлийн шон, шинэ гудамж", int(new.sum()), "ш"); R.qty("pole_old", "Гэрлийн шон, одоогийн зам", int((~new).sum()), "ш")
    for w, g in lamps.groupby("w"): R.qty(f"lamp_{w}", f"Диодон гэрэлтүүлэгч {w} Вт", len(g), "ш")
    R.qty("light_cable", "Гэрэлтүүлгийн кабель", (lit.len * lit.sides)[lit.poles > 0].sum(), "м")
    R.assume("light", "Диодон гэрэлтүүлэгч", LMW, "лм/Вт", f"гэрлийн урсгал ашиглалт {EFF}; нөөцийн итгэлцүүр {KZ} — БНбД 23-02-08, Хүснэгт 3, гудамж (хийн цахилалтын чийдэнд), санд бүртгэгдээгүй; шонгийн зай өндрөөс {fmt(SPAN)} дахин; жилд {fmt(LIGHT_H)} цаг асна (нар 4°-аас доош)")
    R.layer("light", lamps[["id", "w", "h", "class", "norm", "new", "geometry"]].rename(columns={"class": "cls"}))


def outlook(R, plan, A, V, scen, src):
    s = float(demand(V.sum(0))[1]) / 1000; kw, mwh = solar(plan); r = next(r for r in lim("pw.annual_kwh")["rows"] if (r["settlement"], r["stove"]) == ("city_over_500k", "stationary_electric"))
    year = r["kwh_per_person_year"] * plan.pop / 1000; rings = [x["kva"] / 1000 for x in A["mv"]["rings"]]
    R.table("scenarios", "Цахилгаан автомашин, дулааны насосны хувилбар", ["Хувилбар", "Ачаалал, МВА", "Айлд, кВА", f"Дэд өртөө 2×{A['kva']} кВА", "Нэмэгдэх"], scen)
    R.kpi("pv", "Дээврийн нарны цахилгаан (боломжит)", mwh, "МВт·ц/жил", f"{fmt(kw / 1000)} МВт; хотын жишиг хэрэглээний ({fmt(year)} МВт·ц) {mwh / year * 100:.0f} %"); R.qty("pv", "Дээврийн нарны цахилгаан (боломжит)", kw, "кВт")
    R.assume("pv", "Нарны хавтангийн талбай", ROOF * 100, "% дээвэр", f"{fmt(PV_KW * 1000)} Вт/м²; хэвтээ гадаргын цацраг {fmt(SUN_MJ / 3.6)} кВт·ц/м²·жил (БНбД 23-01-09, Хүснэгт 12, Улаанбаатар), өмнө зүгт налуулсны өсөлт алдагдалтай тэнцэнэ гэж үзэв")
    R.world("Айлд ногдох оргил (лифт, насостой)", R.d["kpi"][1]["value"], "кВт/айл", "b.power.risvollan_admd", "Нэг айлд ногдох оргил", "төвлөрсөн дулаантай хороолол; жишигт зогсоол, нийтийн талбай орсон")
    R.world("Нэг дэд өртөөнд ногдох айл", plan.hh / A["n"], "айл", "b.power.ub_district4", "Орон сууцны нэг дэд өртөөнд", "доод давхрын үйлчилгээний ачаалал их бол айл цөөрнө")
    R.world("Дэд өртөөний оргил ачаалал, хэвийн үед", 50 * A["load"].sum() / A["n"] / A["kva"], "%", "b.power.oversize_ru", "ачаалалтын үзүүлэлт", "жишиг нь нормоор хэмжээлсэн сүлжээний бодит ачаалал: хувийн ачааллыг орон нутгийн хэмжилтээр шалгавал дэд өртөө цөөрөх боломжтой")
    R.world("Нэг цагиргийн ачаалал", max(rings), "МВА", "b.power.helsinki_ring", "Нэг тэжээлийн шугамын чадал")
    R.world("1 кВт нарны хавтангийн жилийн үйлдвэрлэл", mwh * 1000 / kw, "кВт·ц", "b.power.pv_ub", "1 кВт-д ногдох жилийн үйлдвэрлэл", "жишиг нь газар дээрх станц")
    R.ask(f"10 кВ-ын хоёр тэжээлийн цэгийн тус бүр нь нөгөө нь тасрахад {fmt(s)} МВА-г бүтнээр, хэвийн үед хагасыг нь өгч чадах уу? Хоёр цэг өөр өөр дэд станцаас тэжээгдэх үү?", "цахилгаан түгээх байгууллага, техникийн нөхцөл", "цэгийг одоогийн хувьсгууруудын байрлалаар таамагласан; одоогийн 10 кВ-ын шугам, дэд станцын үлдэгдэл чадал мэдэгдэхгүй")
    if s >= lim("pw.connection_5mva"):
        R.ask(f"Нийт ачаалал {fmt(s)} МВА, {fmt(lim('pw.connection_5mva'))} МВА-аас их тул Диспетчерийн үндэсний төвийн горимын тооцоог хэзээ захиалах вэ?", "захиалагч", "техникийн нөхцөлийн хүсэлтэд заавал хавсаргана; нөхцөлийг эрчим хүчний асуудал эрхэлсэн яам олгоно (ЗГ 2020/97, 1-р хавсралт 1.4, 2.6.2)")
    R.ask("Дэд өртөөнд хуурай хувьсгуур тавих уу, тосон уу?", "захиалагч, цахилгаан түгээх байгууллага", "тооцоонд хуурай хувьсгуурын 1.2 хэт ачааллыг авсан; тосон хувьсгуурт үйлдвэрлэгчийн утга, ил тавивал галын зай хэрэгтэй")
    R.ask(f"Доод давхрын {fmt(plan.bld.gfa_com.sum())} м² үйлчилгээний талбайд ямар үйлчилгээ орох вэ (хоолны газар, супермаркет, оффис)?", "төлөвлөгч, захиалагч", "үйлчилгээний ачаалал нийт ачааллын гол хэсгийг тодорхойлж, дэд өртөөний тоонд нөлөөлнө")
    add = lambda x: f"дэд өртөө {x[4]}-ээр нэмэгдэнэ" if isinstance(x[4], int) else f"зарим барилга 2×{A['kva']} кВА-ын нэг дэд өртөөнд багтахгүй"
    N, M, L = A["lv"], A["mv"], R.d["kpi"]; k = {x["key"]: x["value"] for x in L}
    R.say(f"{fmt(round(plan.hh))} айл, доод давхрын үйлчилгээ, сургууль, цэцэрлэгийн нийт тооцоот ачаалал {fmt(s)} МВА, айлд ногдох оргил {k['load_flat']:.2f} кВт.")
    R.say(f"{A['n']} дэд өртөө (2×{A['kva']} кВА) хангана: хэвийн үед хамгийн ихдээ {k['tp_load']:.0f} %, нэг хувьсгуур тасрахад нөгөө нь {100 * A['load'].max() / A['kva']:.0f} % ачаална.")
    R.say(f"0.4 кВ-ын {N['cable'] / 1000:.1f} км, 10 кВ-ын {M['cable'] / 1000:.1f} км кабель, {len(rings)} цагираг; хамгийн хол барилга {k['far']:.0f} м, хүчдэлийн алдагдал {N['du'].max() / 2:.1f} % (нэг кабель тасрахад {N['du'].max():.1f} %).")
    R.say(f"Гэрэлгүй гудамжид {k['poles']} гэрлийн шон, {k['light_kw']:.0f} кВт; дээврийн нарны цахилгаан жилд {mwh:,.0f} МВт·ц өгөх боломжтой.")
    R.say(f"Орон сууцны 10 % нь дулааны насосоор халвал ачаалал {scen[-2][1]:.1f} МВА болж, {add(scen[-2])}; зогсоолын 50 % цэнэглэгчтэй бол {add(scen[-3])}.")


def command(plan, extra):
    return f"python -B planning/power.py --plan {plan.scen} --site {plan.site}" + (f" --variant {plan.variant}" if plan.variant else "") + f" {extra}"


if __name__ == "__main__":
    main("power", __doc__, build, OPTIONS)
