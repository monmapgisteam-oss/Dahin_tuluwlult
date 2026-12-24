"""Дулаан хангамж: ачаалал → жилийн дулаан → трасс, хотын шугамын холболт → дулаан хуваарилах төвийн схем, голч → даралтын бүс → нөөц холбоос.

  python -B planning/heat.py --plan soft --site A [--scheme house] [--schedule 130/70] [--drop 100] [--demand 0.8]

Тооцооны дараалал
  1. Ачаалал: халаалт, агаар сэлгэлтийг нормын хувийн ачааллаар (давхар, тооцооны температур), халуун усыг хүний тоогоор.
  2. Жилийн дулаан: халаалтын улирлын урт, дундаж температураар.
  3. Трасс: гудамжаар салаалсан мод. Барилгын хананд ойр ба үерийн зурвас дахь хэсгийг үнэтэй болгож тойруулна, барилга доогуур оруулахгүй.
  4. Схем: house — байр бүрд өөрийн төв; central — төвлөрсөн төв, дөрвөн хоолойт түгээх сүлжээ; low — цөөн төв, бага температурын хоёр
     хоолойт сүлжээ, айл бүрд холболтын төхөөрөмж. Гурвыг даралтын хувийн алдагдлын хэд хэдэн утгаар бүтнээр нь тооцож, бүх зардлыг шугамын
     уртад шилжүүлсэн индекс хамгийн багыг сонгоно.
  5. Голч: нормын тооцооны зарцуулалт; үлдсэн даралтыг алсын хэрэглэгч хүртэлх замд жигд хуваана.
  6. Даралтын бүс, нөөц холбоос, шугаман нягт, барилга хүртэлх зай, орлуулах нүүрс.
Хотын шугамын даралт, температур, үлдэгдэл чадал мэдэгдэхгүй: шаардлагатай утгыг гаргаж УБДС-аас асууна.
"""
import itertools, math, re

import geopandas as gpd, numpy as np, shapely as sh
from scipy.sparse.csgraph import connected_components, dijkstra

from existing import candidates, choose
from lib import CRS, ROOT, Report, csr_matrix, fmt, lim, main

# DN: (гадна голч, ханын зузаан, дулаалгын бүрээсийн голч), мм — урьдчилан дулаалсан ган хоолойн үйлдвэрийн стандарт цуваа (2-р зузаан дулаалга)
PIPE = {32: (42.4, 2.6, 125), 40: (48.3, 2.6, 125), 50: (60.3, 2.9, 140), 65: (76.1, 2.9, 160), 80: (88.9, 3.2, 180), 100: (114.3, 3.6, 225), 125: (139.7, 3.6, 250), 150: (168.3, 4., 280),
        200: (219.1, 4.5, 355), 250: (273., 5., 450), 300: (323.9, 5.6, 500), 350: (355.6, 5.6, 560), 400: (406.4, 6.3, 630), 500: (508., 6.3, 800), 600: (610., 7.1, 900)}
DN = np.array(list(PIPE)); OUT, WALL, CASE = np.array(list(PIPE.values())).T / 1000; BORE = OUT - 2 * WALL
RHO, NU = 965., .33e-6                               # 90 °C орчмын ус: нягт, кг/м³; кинематик зунгааралт, м²/с
PUR, SOIL, DEPTH, BETWEEN = .030, 1.5, 1.2, .15      # дулаалга, хөрсний дулаан дамжуулалт, Вт/(м·К); хоолойн тэнхлэгийн гүн, бүрээс хоорондын зай, м (ТААМАГЛАЛ)
HALF, BOX, QUIET = .35, 8., 100.                     # трасс хайхад авах хос хоолойн хагас өргөн; тусдаа төвийн барилгын хагас хэмжээ; дуу чимээнээс хамгаалах зардал, шугамын м
CAP, LOCAL, EFF = 300., .3, .65                      # салбар шугамын хувийн алдагдлын дээд хязгаар, Па/м; хэсгийн эсэргүүцлийн хувь; насосны ашигт үйлийн коэффициент
SURGE = 1.5                                          # ослын горимд сүлжээний даралтын алдагдал тооцооныхоос хэд дахин их байж болох (ТААМАГЛАЛ)
HOUSE, LOW, HOT = (95., 70.), (70., 40.), (60., 50.)  # өгөх, буцах усны температур, °C: барилгын халаалт; бага температурын сүлжээ; халуун усны түгээх сүлжээ (ТААМАГЛАЛ)
GROUND, DUCT, PLOT, HEAD = 2.5, .2, 400., 102.       # хөрсний жилийн дундаж температур, °C; сувгийн хана, завсар, м; тусдаа төвийн газар, м²; 1 МПа-д харгалзах усны багана, м
DROPS = (60., 100., 160., 250.)                      # гол чиглэлийн дундаж хувийн алдагдал, Па/м: бүгдийг туршина
# Индексийн жин: DN100 хос шугамын 1 м-тэй тэнцүүлсэн (ТААМАГЛАЛ). Шугамын 1 м-ийн өөрийн жин = 0.5 + DN / 200
WEIGHT = {"house": 40., "node": 12., "point": 300., "mw": 60., "flat": 1.5, "twin": .6, "loss": .3, "pump": 1.2}

OPTIONS = [("scheme", "", "схем: house (байр бүрд төв), central (төвлөрсөн төв), low (бага температур); хоосон бол гурвыг харьцуулж сонгоно"),
           ("schedule", "130/70", "хотын сүлжээний температурын график, өгөх/буцах °C"),
           ("drop", 0., "гол чиглэлийн дундаж хувийн алдагдал, Па/м (0 = хувилбаруудаас сонгоно)"),
           ("t0", 0., "халаалтын тооцооны гадна температур, °C (0 = норм)"),
           ("demand", 1., "халаалт, агаар сэлгэлтийн ачааллыг нормын түвшинд харьцуулсан хувь (дулаалга сайн бол 1-ээс бага)"),
           ("litres", 0, "нэг хүний хоногийн халуун ус, л (0 = нормын хүснэгтийн сонгосон мөр)"),
           ("pn", 1.6, "сүлжээний хоолой, солилцуурын зөвшөөрөх даралт, МПа"),
           ("lost", 0., "нэг хэсэг тасрахад дулаангүй үлдэж болох ачааллын дээд хувь (0 = нормын ослын горимоос; 100 = нөөц холбоосгүй)")]


# ── Норм ──
def rules():
    """Нормын утгууд, тооцоонд хэрэгтэй хэлбэрээр."""
    q, d, f, L, s, p, g, r, u = (lim("ht." + k) for k in ("q_heat", "dhw", "dhw_formula", "load_formulas", "network_temps", "pressure_drop", "dist_building", "reserve", "ctp"))
    return {"t0": lim("ht.t_design")["ulaanbaatar"], "tm": lim("ht.t_mean_season"), "days": lim("ht.season_days"), "ti": lim("ht.t_indoor"),
            "t": q["t"], "q0": [(r["floors_max"], r["q"]) for r in q["rows"]], "k1": lim("ht.k_public")["k1"], "k2": lim("ht.k_public")["k2"],
            "qh": dict(zip(d["l"], zip(d["res"], d["all"]))), "litres": 105, "kmax": f["kmax"], "beta": f["beta"], "year": f["days"], "tc": f["tc"], "tcs": f["tcs"], "th": f["th"],
            "c": L["c"], "Z": L["Z"], "k3": L["k3"], "small": L["small"] * 1000, "t3": L["t3"], "mean": s["schedules"], "back": s["ret"], "tmin": s["min_supply"],
            "ke": p["ke"], "ke_hot": p["ke_hot"], "inlet": p["inlet"] * 1e6, "fill": p["fill"], "dmin": lim("ht.min_dn"), "gap": g,
            "wall": u["wall"], "quiet": u["wall_quiet"], "mw": [x * 1000 for x in u["mw"]], "least": u["least"] * 1000, "house": u["house"], "accident": (r["t"], r["supply"]), "dead": (r["t"], r["dead_km"])}


# ── Ачаалал ──
def loads(plan, N, t0, litres, demand):
    """Барилга бүрийн ачаалал, кВт: o халаалт, v агаар сэлгэлт, h халуун усны дундаж, m халуун усны хамгийн их."""
    b = plan.bld
    q0 = np.array([np.interp(-t0, -np.array(N["t"]), next(q for top, q in N["q0"] if n <= top)) for n in b.floors])
    public = np.where(b.role == "res", b.gfa_com, b.gfa)
    home, all_ = N["qh"][litres]
    h = (home * b["pop"].to_numpy() + (all_ - home) * plan.pop * public / public.sum()) / 1000       # нийтийн барилгын халуун ус талбайд нь хуваагдана
    return {"o": q0 * b.gfa.to_numpy() * demand / 1000, "v": N["k2"] * q0 * public * demand / 1000, "h": h, "m": N["kmax"] * h}


def annual(Q, N, t0):
    """Жилийн дулаан, МВт·ц (халаалт, агаар сэлгэлт, халуун ус)."""
    f, n = (N["ti"] - N["tm"]) / (N["ti"] - t0), N["days"]
    summer = (N["th"] - N["tcs"]) / (N["th"] - N["tc"]) * N["beta"]
    return {"o": 24 * n * f * Q["o"] / 1000, "v": N["Z"] * n * f * Q["v"] / 1000, "h": 24 * (n + (N["year"] - n) * summer) * Q["h"] / 1000}


# ── Трасс ──
def route(plan, net, N):
    """→ барилгууд, ирмэг бүрээс хамгийн ойрын хана хүртэлх зай (0 = барилга дор), ирмэгийн жин."""
    walls = np.r_[plan.bld.geometry.to_numpy(), plan.kept.geometry.to_numpy()]
    line = sh.linestrings(np.stack([net.xy[net.a], net.xy[net.b]], 1)); d = np.zeros(len(line))
    i, near = sh.STRtree(walls).query_nearest(line, return_distance=True, all_matches=False); d[i[0]] = near
    free, chan = N["gap"]["free"][0][1] + HALF, N["gap"]["channel"][0][1] + HALF
    w = net.len * (1 + (d < free) + 6 * (d < chan) + net.flood)      # сувагт хийх, хана тойруулах, үерээс хамгаалах нэмэлт зардал (ТААМАГЛАЛ)
    return walls, d, np.select([d == 0, d < 1], [1e5 * net.len, 1e3 * net.len], w)


def connect(plan, net, walls, under):
    """Барилга бүрийг ойрын зангилаатай холбоно; холболтын шугам өөр барилга, сургуулийн талбайг огтлохгүй. → зангилаа, шугам"""
    b = plan.bld; geo = b.geometry.to_numpy(); n, k = len(geo), 24
    _, cand = net.kd.query(sh.get_coordinates(sh.centroid(geo)), k=k)
    line = sh.shortest_line(sh.points(net.xy[cand]), geo[:, None]); cost = sh.length(line) + 1000. * under[cand]
    i, j = sh.STRtree(walls).query(line.ravel(), predicate="intersects"); i = i[j != i // k]
    cost.ravel()[i] += 1000
    a = cost.argmin(1), np.arange(n)
    return cand[a[1], a[0]], line[a[1], a[0]]


# ── Гидравлик, дулааны алдагдал ──
def friction(G, D, ke):
    """Үрэлтийн хувийн алдагдал, Па/м ба хурд, м/с. G — кг/с, D — дотор голч, м."""
    v = G / (RHO * math.pi * D * D / 4)
    return .11 * (ke / D + 68 * NU / np.maximum(v * D, 1e-9)) ** .25 * RHO * v * v / 2 / D, v


def heat_loss(ts, tr, tg):
    """Газарт шууд булсан хос хоолойн нийлбэр алдагдал, Вт/м, DN бүрээр: дулаалга, хөрс, хоёр хоолойн харилцан нөлөөний эсэргүүцэл."""
    ri, rs = np.log(CASE / OUT) / (2 * math.pi * PUR), np.log(4 * DEPTH / CASE) / (2 * math.pi * SOIL)
    return (ts + tr - 2 * tg) / (ri + rs + np.log(np.hypot(1, 2 * DEPTH / (CASE + BETWEEN))) / (2 * math.pi * SOIL))


def flow(o, h, m, dt, N):
    """Тооцооны зарцуулалт, кг/с. Ачаалал бага хэсэгт халуун усыг хамгийн их, томд нь дундаж утгаар (нормын дүрэм). dt — температурын зөрүү: халаалт, халуун ус."""
    return (o / dt[0] + np.where(o + h <= N["small"], m, N["k3"] * h) / dt[1]) / N["c"]


def grade(net, c, ke):
    """Сонгосон голчоор хурд, хэрэглэгч бүр хүртэлх даралтын алдагдлыг (өгөх + буцах) бодно."""
    t = c["tree"]; R, c["v"] = friction(c["G"], BORE[c["k"]], ke); c["down"] = np.zeros(net.n)
    for n in t.order:
        if (p := t.parent[n]) >= 0: c["down"][n] = c["down"][p] + R[n] * c["L"][n]
    Rs, c["vs"] = friction(c["own"], BORE[c["ks"]], ke)
    c["lost"] = 2 * (1 + LOCAL) * (c["down"][c["node"]] + Rs * c["stub"])
    return c


def circuit(net, tree, node, stub, q, dt, drop, dmin, ke, N):
    """Нэг хүрээний голч сонголт. node, stub, q — хэрэглэгч бүрийн зангилаа, оруулгын урт, ачаалал (халаалт + агаар сэлгэлт, халуун ус дундаж, хамгийн их; кВт).
    Үлдсэн даралтыг алсын хэрэглэгч хүртэлх замд жигд хувааж, түүнд багтах хамгийн нарийн хоолойг авна. drop — гол чиглэлийн дундаж хувийн алдагдал, Па/м."""
    own = flow(*q, dt, N); o, h, m = (tree.flow(np.bincount(node, x, net.n)) for x in q); G = flow(o, h, m, dt, N)
    far, L = np.zeros(net.n), np.where(tree.e >= 0, net.len[tree.e], 0.); np.maximum.at(far, node, stub)
    for n in reversed(tree.order):
        if (p := tree.parent[n]) >= 0: far[p] = max(far[p], far[n] + L[n]); G[p] = max(G[p], G[n])
    k, left = np.zeros(net.n, int), np.zeros(net.n)
    def fit(g, most):
        r = friction(g, BORE, ke)[0]; ok = (DN >= dmin) & (r <= most); j = int(ok.argmax()) if ok.any() else len(DN) - 1
        return j, r[j]
    for n in tree.order:
        p = tree.parent[n]
        if p < 0: left[n] = drop * far[n]; continue
        same = tree.parent[p] >= 0 and G[p] == G[n]                   # салаагүй хэсэгт голч өөрчлөгдөхгүй
        k[n], r = (k[p], friction(G[n], BORE[k[p]], ke)[0]) if same else fit(G[n], min(CAP, left[p] / (far[n] + L[n])))
        left[n] = left[p] - r * L[n]
    ks = np.array([fit(g, min(CAP, max(left[a], 1.) / max(x, .1)))[0] for g, a, x in zip(own, node, stub)])
    return grade(net, {"tree": tree, "node": node, "stub": stub, "load": q[0] + q[1], "hot": q[1], "q": o + h, "G": G, "own": own, "k": k, "ks": ks, "L": L}, ke)


# ── Схемүүд ──
def feeds(S, node, q):
    """Хотын гол шугамд холбох цэгийн хувилбарууд: шугам хамгийн богино шийдэл (existing.choose) ба ачааллыг 1, 2, 3 цэгт хамгийн ойрт нь хуваасан шийдлүүд.
    Цэг бүрийн ачаалал том сүлжээнд холбох нормын доод хэмжээнээс багагүй. → холболтууд, мод"""
    plan, net, w, least = S["plan"], S["net"], S["w"], S["N"]["least"]; cand = candidates(plan, "heat"); D = dijkstra(net.graph(w), indices=[c["node"] for c in cand])[:, node]
    def moment(C):
        d = D[list(C)]; return float((q * d.min(0)).sum()) if len(C) == 1 or np.bincount(d.argmin(0), q, len(C)).min() >= least else np.inf
    sets = [min(itertools.combinations(range(len(cand)), k), key=moment) for k in (1, 2, 3)]; seen = set()
    for src, tree in [choose(plan, "heat", node, w), *(([cand[i] for i in C], None) for C in sets if np.isfinite(moment(C)))]:
        key = frozenset(c["node"] for c in src); tree = tree or net.tree(list(key), node, w)
        if key in seen or len(key) > 1 and np.bincount(np.unique(tree.root[node], return_inverse=True)[1], q).min() < least: continue
        seen.add(key); yield src, tree


def sites(plan, net, walls, N):
    """Тусдаа байрлах төвийн боломжит байр: төлөвлөх газарт, барилгын хананаас нормын зайд, үер, эгц налуу, гудамж, сургуулийн талбайгаас гадуур.
    → цэг, зангилаа, зангилаа хүртэлх зай"""
    st, lots = plan.streets, plan.lots
    block = sh.union_all([plan.flood, lots[lots.role == "school"].union_all(), sh.union_all(sh.buffer(plan.roads.geometry.to_numpy(), 5.)), sh.union_all(sh.buffer(st.geometry.to_numpy(), st.width.to_numpy() / 2))])
    free = plan.zones.union_all().difference(block).buffer(-BOX); sh.prepare(free)
    x0, y0, x1, y1 = free.bounds; xy = np.stack(np.meshgrid(np.arange(x0, x1, 15), np.arange(y0, y1, 15)), -1).reshape(-1, 2)
    xy = xy[sh.contains(free, sh.points(xy)) & ~sh.intersects(plan.steep, sh.points(xy))]; tree = sh.STRtree(walls)
    wall = tree.query_nearest(sh.points(xy), return_distance=True, all_matches=False)[1] - BOX; xy, wall = xy[wall >= N["quiet"]], wall[wall >= N["quiet"]]
    node, d = net.nearest(xy)
    clear = np.ones(len(xy), bool); clear[tree.query(sh.linestrings(np.stack([xy, net.xy[node]], 1)), predicate="intersects")[0]] = False
    near = d + QUIET * (wall < N["wall"]); o = np.flatnonzero(clear); o = o[np.argsort(near[o], kind="stable")]; o = o[np.unique(node[o], return_index=True)[1]]      # зангилаа бүрд хамгийн сайныг нь
    return xy[o], node[o], d[o], near[o]


def groups(D, q, k, lo, hi):
    """k төвийн байр: ачааллаар жигнэсэн зай + чадлын хязгаараас (lo–hi, кВт) гарсны торгууль хамгийн бага. D — байр × барилга. → сонгосон байрууд, барилга бүрийн төв"""
    def cost(C):
        a = D[C].argmin(0); s = np.bincount(a, q, len(C))
        return float((q * D[C].min(0)).sum() + 1e4 * (np.maximum(0, lo - s) + np.maximum(0, s - hi)).sum())
    C = []
    for _ in range(k):
        C.append(min(range(len(D)), key=lambda j: cost(C + [j])))
    best = cost(C)
    while True:                                                      # байр солих хайлт
        new, i, j = min((cost(C[:i] + [j] + C[i + 1:]), i, j) for i in range(k) for j in range(len(D)))
        if new >= best - 1e-6: return C, D[C].argmin(0)
        C[i], best = j, new


def layouts(S, kinds):
    """Схем бүрийн бүтэц: төвүүд, анхдагч (хотын шугамаас төв хүртэл) ба түгээх (төвөөс барилга хүртэл) мод."""
    plan, net, q = S["plan"], S["net"], S["q"]; need = q[0] + q[1]
    if "house" in kinds:
        for src, tree in feeds(S, S["node"], need):
            yield {"kind": "house", "src": src, "at": None, "of": None, "main": ("main", tree, S["node"], S["stub"], q), "local": []}
    if set(kinds) - {"house"}:
        xy, at, d, near = sites(plan, net, S["walls"], S["N"])
        D = dijkstra(net.graph(S["w"]), indices=at)[:, S["node"]] + near[:, None]
    for kind in kinds:
        lo, hi = S["N"]["mw"] if kind == "central" else (S["N"]["least"], S["N"]["mw"][0])
        few, mid = max(1, math.ceil(need.sum() / hi)), max(1, round(need.sum() / (lo * hi) ** .5))
        for k in sorted({few, mid, mid + 1}) if kind != "house" else ():
            C, of = groups(D, need, k, lo, hi)
            if np.bincount(of, minlength=k).min() == 0: continue
            sub = [(net.tree([at[c]], S["node"][of == i], S["w"]), S["node"][of == i], S["stub"][of == i], [x[of == i] for x in q]) for i, c in enumerate(C)]
            local = [(n, *t[:3], [x * y for x, y in zip(t[3], on)]) for t in sub for n, on in ((("heat", (1, 0, 0)), ("hot", (0, 1, 1))) if kind == "central" else (("low", (1, 1, 1)),))]
            for src, tree in feeds(S, at[C], np.bincount(of, need, k)):
                yield {"kind": kind, "src": src, "at": xy[C], "of": of, "main": ("main", tree, at[C], d[C], [np.bincount(of, x, k) for x in q]), "local": local}


def solve(S, L, drop):
    """Нэг бүтцийг нэг хувийн алдагдлаар бүрэн тооцох: голч, алдагдал, даралт, насос, индексийн бүрдэл."""
    net, N, n = S["net"], S["N"], len(S["node"]); m, out = {}, {**L, "drop": drop, "run": [], "loss": 0., "pump": 0., "kw": 0.}
    for name, tree, node, stub, q in [L["main"], *L["local"]]:
        dt, (ts, tr), days, ke = S["T"][name]
        c = circuit(net, tree, node, stub, q, dt, drop, N["dmin"], ke, N); c["name"] = name
        i = tree.nodes; x = np.bincount(c["k"][i], c["L"][i], len(DN)) + np.bincount(c["ks"], stub, len(DN)); m[name] = m.get(name, 0.) + x
        out["loss"] += float((x * heat_loss(ts, tr, S["tg"])).sum()) * days * 24 / 1e6
        g = c["G"][np.unique(tree.root[node])].sum(); c["head"] = c["lost"].max() + N["inlet"]
        kw = g * c["head"] / RHO / EFF / 1000; out["pump"] += kw * N["days"] * 24 / 1000
        if name != "main": out["kw"] += kw
        out["run"].append(c)
    price = .5 + DN / 200
    house, k = L["kind"] == "house", 0 if L["at"] is None else len(L["at"])
    part = {"house": n * house, "node": n * (not house), "point": k, "mw": 0. if house else float((S["q"][0] + S["q"][1]).sum()) / 1000, "flat": S["hh"] * (L["kind"] == "low"),
            "twin": float((m.get("hot", 0 * DN) * price).sum()), "loss": out["loss"], "pump": out["pump"]}
    out |= {"m": m, "part": part, "pipe": float(sum((v * price).sum() for a, v in m.items() if a != "hot")), "k": k}
    return out


def index(A, **change):
    """Бүх зардлыг DN100 шугамын уртад шилжүүлсэн нийлбэр, км. change — жингийн өөрчлөлт (мэдрэмжийн шалгалтад)."""
    w = {**WEIGHT, **change}
    return (A["pipe"] + sum(w[k] * v for k, v in A["part"].items())) / 1000


# ── Нөөц, даралтын бүс, нягт ──
def exposed(net, use, src, load, dup=None):
    """Нэг хэсэг тасрахад дулаангүй үлдэх хамгийн их ачааллын хувь (0–1): хоёр талаас тэжээгдэхгүй хамгийн том салаа."""
    if dup is not None: src = [*src, *np.unique(np.r_[net.a[dup], net.b[dup]])]      # хос шугамтай хэсэг: нэг нь тасрахад нөгөө нь тэжээнэ
    core, _ = net.core(use, src); e = np.flatnonzero(use)
    a, b = net.a[e], net.b[e]; m = ~core[a] & ~core[b]
    lab = connected_components(csr_matrix((np.ones(m.sum()), (a[m], b[m])), shape=(net.n, net.n)), directed=False)[1]
    return float(np.bincount(lab, np.where(core, 0., load)).max() / load.sum())


def reserve(S, c, src, share, supply):
    """Нөөц холбоос: ачааллын share-ээс ихийг тэжээдэг хэсэг бүрийг хоёр талаас тэжээгдэхээр хамгийн бага зардлаар холбож, аль ч хэсэг тасрахад
    дулааны supply хувийг өгөх голчийг олно. → холбоосын ирмэгүүд, ирмэг бүрийн голч (өмнө, дараа), алдагдах хувь (өмнө, дараа), нэмэлт холболт, ослын даралтын зөрүү"""
    net, t, N = S["net"], c["tree"], S["N"]; load = np.bincount(c["node"], c["load"], net.n); n = t.nodes; F = c["q"]
    use, trunk = np.zeros(len(net.len), bool), np.zeros(len(net.len), bool); use[t.e[n]] = True
    big = n[F[n] > .95 * share * load.sum()]; trunk[t.e[big]] = True
    spare = [x["node"] for x in candidates(S["plan"], "heat") if not t.inn[x["node"]]]
    ring, _ = net.loop(trunk, src + spare, 1., most=5., w0=np.where(use, .4 * net.len, S["w"]))         # байгаа салааг бүдүүрүүлэх нь шинэ шугамаас хямд
    full, link = ring | use, ring & ~use; extra = [x for x in spare if (link & ((net.a == x) | (net.b == x))).any()]
    k0, g0 = np.zeros(len(net.len), int), np.zeros(len(net.len)); k0[t.e[n]], g0[t.e[n]] = c["k"][n], c["G"][n]; k1 = k0.copy(); (do, dh), *_, ke = S["T"]["main"]
    g = np.bincount(c["node"], (supply * (c["load"] - c["hot"]) / do + c["hot"] / dh) / N["c"], net.n)
    most = np.array([np.interp(CAP, friction(x := np.linspace(.01, 6 * RHO * d * d, 400), d, ke)[0], x) for d in BORE])                   # голч бүрийн даах зарцуулалт
    cases = []
    for e in t.e[[m for m in big if t.parent[t.parent[m]] < 0 or c["G"][t.parent[m]] != c["G"][m]]]:      # гол хэсэг бүрийг нэг нэгээр нь тасална
        on = np.flatnonzero(full & (np.arange(len(full)) != e))
        G = csr_matrix((np.r_[net.len[on], net.len[on]], (np.r_[net.a[on], net.b[on]], np.r_[net.b[on], net.a[on]])), shape=(net.n, net.n))
        d, pre, _ = dijkstra(G, indices=src + extra, min_only=True, return_predecessors=True); f = g.copy()
        way = [(m, int(pre[m])) for m in np.argsort(-np.where(np.isfinite(d), d, -1.)) if pre[m] >= 0]
        for m, p in way: f[p] += f[m]
        cases.append([(net.key[(min(m, p), max(m, p))], m, p, f[m]) for m, p in way])
        steep = SURGE * c["lost"].max() / (2 * (1 + LOCAL) * d[np.isfinite(d)].max())                    # ослын замд ногдох хувийн алдагдал
        e, *_, f = zip(*cases[-1]); e = np.array(e); need = np.minimum(np.searchsorted(most * min(1., steep / CAP) ** .5, f), len(DN) - 1)
        k1[e] = np.where(np.array(f) > g0[e], np.maximum(k1[e], need), k1[e])                               # тооцооныхоос их ус урсах хэсгийг л бүдүүрүүлнэ
    head = 0.
    for way in cases:                                                 # ослын горимын даралтын алдагдал
        down = np.zeros(net.n)
        for e, m, p, f in reversed(way): down[m] = down[p] + friction(f, BORE[k1[e]], ke)[0] * net.len[e]
        head = max(head, 2 * (1 + LOCAL) * down.max())
    safe, _ = net.core(full, src + extra); dup = trunk & ~(safe[net.a] & safe[net.b])      # тойрох гудамжгүй гол хэсэг: зэрэгцээ хоёр дахь хос хоолой
    before, after = exposed(net, use, src, load), exposed(net, full, src + extra, load, dup)
    return {"dup": dup, "link": link, "wide": use & (k1 > k0), "k0": k0, "k1": k1, "before": before, "after": after, "extra": extra, "head": head + N["inlet"], "share": share}


def zones(z, top, span):
    """Даралтын бүс, дээрээс доош: бүсийн түвшин = хамгийн өндөр хэрэглэгчийг дүүргэх түвшин; түүнээс span м-ээс доогуур барилга дараагийн бүсэд. → барилга бүрийн бүс"""
    zone, span = np.full(len(z), -1), max(span, float((top - z).max()))
    while (left := zone < 0).any():
        zone[left & (z >= top[left].max() - span)] = zone.max() + 1
    return zone


def branches(net, c, heat, limit):
    """Салаа бүрийн шугаман нягт = жилийн дулаан / салааны бүх шугам (оруулгатай), МВт·ц/(м·жил). → нягт (зангилаагаар), босгод хүрэхгүй хамгийн том салаанууд"""
    t = c["tree"]; E = t.flow(np.bincount(c["node"], heat, net.n)); L = t.flow(np.bincount(c["node"], c["stub"], net.n) + c["L"])
    den = E / np.maximum(L, 1e-9); weak, st = [], list(np.unique(t.root[c["node"]])); busy = set(c["node"])
    while st:
        n = st.pop()
        for k in t.kids[n]:
            if (len(t.kids[n]) > 1 or t.parent[n] < 0 or n in busy) and den[k] < limit: weak.append(k)
            else: st.append(k)
    return den, weak


def below(t, n):
    """n зангилаа ба түүнээс зах руу орших бүх зангилаа."""
    out = [n]
    for x in out: out += t.kids[x]
    return out


# ── Тайлан ──
NAME = {"house": "Байр бүрд дулаан хуваарилах төв", "central": "Төвлөрсөн төв, дөрвөн хоолойт түгээх сүлжээ", "low": "Бага температурын цөөн төв, айл бүрд холболтын төхөөрөмж"}
PART = {"house": "Байрын дулаан хуваарилах төв", "node": "Төвөөс тэжээгдэх барилгын зангилаа", "point": "Тусдаа төвийн барилга", "mw": "Тусдаа төвийн тоноглол, 1 МВт", "flat": "Айлын холболтын төхөөрөмж",
        "twin": "Хос шугамын хажууд халуун усны хос нэмэхэд (хувь)", "loss": "Дулааны алдагдал, 1 МВт·ц/жил", "pump": "Насосны цахилгаан, 1 МВт·ц/жил"}


def report_loads(R, S, E, t0, demand):
    b, N, Q = S["plan"].bld, S["N"], S["Q"]; s = {k: float(v.sum()) / 1000 for k, v in Q.items()}; e = {k: float(v.sum()) for k, v in E.items()}
    gfa, home = float(b.gfa.sum()), b.gfa_res.to_numpy(); q0 = Q["o"] * 1000 / b.gfa.to_numpy(); mean = float((q0 * home).sum() / home.sum())
    big = {"o": mean * home.sum() * (1 + N["k1"]) / 1e6, "v": N["k1"] * N["k2"] * mean * home.sum() / 1e6}
    peak, year = s["o"] + s["v"] + s["h"], sum(e.values())
    R.kpi("mw", "Тооцооны дулааны ачаалал", peak, "МВт", "халуун усыг хоногийн дундаж цагаар"); R.kpi("wm2", "Барилгын 1 м²-д ногдох ачаалал", peak * 1e6 / gfa, "Вт/м²")
    R.kpi("gwh", "Жилийн дулаан", year, "МВт·ц/жил"); R.kpi("kwh_m2", "Халаалтын хувийн хэрэглээ", e["o"] * 1000 / gfa, "кВт·ц/м²·жил", f"халуун ус, агаар сэлгэлттэй нийлээд {fmt(year * 1000 / gfa)}")
    R.table("loads", "Ачаалал ба жилийн дулаан", ["Хэрэглээ", "Барилга бүрээр, МВт", "Нормын томсгосон томьёогоор, МВт", "Жилийн дулаан, МВт·ц"],
            [["Халаалт", s["o"], big["o"], e["o"]], ["Агаар сэлгэлт", s["v"], big["v"], e["v"]], ["Халуун ус, цагийн дундаж", s["h"], None, e["h"]], ["Халуун ус, цагийн хамгийн их", s["m"], None, None]])
    return s, e, peak, year


def report_schemes(R, S, A, alts, year):
    """Схемүүдийн харьцуулалт, жингийн мэдрэмж, голчийн бүрэлдэхүүн."""
    best = {}
    for a in alts:
        if a["kind"] not in best or index(a) < index(best[a["kind"]]): best[a["kind"]] = a
    best[A["kind"]] = A; far = lambda a, *names: float(sum(a["m"][n].sum() for n in names if n in a["m"]) / 1000)
    R.table("options", "Дулаан хангамжийн схемийн хувилбарууд",
            ["Схем", "Төв", "Гол чиглэлийн хувийн алдагдал, Па/м", "Анхдагч сүлжээ, км", "Түгээх сүлжээ, км", "Хамгийн том голч, мм", "Дулааны алдагдал, МВт·ц/жил", "Алдагдал, %", "Холболтод шаардах даралтын зөрүү, МПа",
             "Насосны цахилгаан, МВт·ц/жил", "Тусдаа төвийн газар, м²", "Индекс, км", "Сонгосон"],
            [[NAME[k], a["k"] or len(S["node"]), a["drop"], far(a, "main"), far(a, "heat", "low"), int(max(DN[c["k"]].max() for c in a["run"])), a["loss"], a["loss"] / (year + a["loss"]) * 100, a["run"][0]["head"] / 1e6,
              a["pump"], a["k"] * PLOT, index(a), "✓" if a is A else ""] for k, a in best.items()])
    R.table("drops", "Голчийн сонголт: гол чиглэлийн хувийн алдагдлаар", ["Хувийн алдагдал, Па/м", "Хамгийн том голч, мм", "Шаардах даралтын зөрүү, МПа", "Дулааны алдагдал, МВт·ц/жил", "Насосны цахилгаан, МВт·ц/жил", "Индекс, км", "Сонгосон"],
            [[a["drop"], int(DN[a["run"][0]["k"]].max()), a["run"][0]["head"] / 1e6, a["loss"], a["pump"], index(a), "✓" if a is A else ""] for a in alts if a["kind"] == A["kind"] and a["k"] == A["k"]])
    if len(best) > 1:
        win = lambda **w: NAME[min(best.values(), key=lambda a: index(a, **w))["kind"]]
        R.table("weights", "Индексийн жин ба мэдрэмж", ["Зүйл", "Жин, шугамын м", "Жин хоёр дахин бага бол", "Жин хоёр дахин их бол"], [[PART[k], v, win(**{k: v / 2}), win(**{k: v * 2})] for k, v in WEIGHT.items()])
        R.table("diameters", "Хос шугамын урт голчоор, м (оруулгатай)", ["DN, мм", *(NAME[k] for k in best)], [[int(d), *(float(sum(m[i] for m in a["m"].values())) for a in best.values())] for i, d in enumerate(DN) if any(sum(m[i] for m in a["m"].values()) for a in best.values())])


def lines(S, A, den):
    """Сүлжээний шугамууд: ижил голчтой дараалсан хэсэг нэг шугам. zone — анхдагч сүлжээнд холболтын цэгийн, түгээх сүлжээнд төвийн дугаар."""
    out, net, no = [], S["net"], {c["node"]: i + 1 for i, c in enumerate(A["src"])}
    for i, c in enumerate(A["run"]):
        if c["name"] == "hot": continue
        t = c["tree"]; zone = np.array([no.get(r, 0) for r in t.root]) if i == 0 else np.full(net.n, 1 + (i - 1) // (2 if A["kind"] == "central" else 1))
        pair = {"dn2": DN[A["run"][i + 1]["k"]]} if c["name"] == "heat" else {}
        g = t.segments(dn=DN[c["k"]], zone=zone, **pair); g["kind"] = "анхдагч" if i == 0 else "түгээх"; g["q"], g["v"] = c["q"][g.n0] / 1000, c["v"][g.n0]
        if c["node"] is S["node"] or i: g["den"] = den[i][g.n0]
        out.append(g)
    W = gpd.GeoDataFrame(gpd.pd.concat(out, ignore_index=True), geometry="geometry", crs=CRS)
    tree = sh.STRtree(S["walls"]); (_, near), d = tree.query_nearest(W.geometry.to_numpy(), return_distance=True, all_matches=False)
    W["gap"], W["near"] = d - W.dn.map(dict(zip(DN, CASE + BETWEEN / 2))), near
    return W.drop(columns=["n0", "n1"])


def report_network(R, S, A, W, gap, hook, year):
    """Урт, голч, алдагдал, барилга хүртэлх зай, угсралтын төрөл."""
    net, N, b, main = S["net"], S["N"], S["plan"].bld, A["run"][0]; every = [c for c in A["run"] if c["name"] != "hot"]
    e = np.concatenate([c["tree"].e[c["tree"].nodes] for c in every]); k = np.concatenate([c["k"][c["tree"].nodes] for c in every]); L = net.len[e]
    half = np.concatenate([(CASE[c["k"][c["tree"].nodes]] + BETWEEN / 2) * (2 if c["name"] == "heat" else 1) for c in every]); far = gap[e] - half
    of = lambda table: np.array([next(m for dn, m in table if d <= dn) for d in DN[k]]); free, duct = far >= of(N["gap"]["free"]), far - DUCT >= of(N["gap"]["channel"]); bad = ~free & ~duct
    where = sorted({b.id[j] if j < len(b) else f"одоогийн барилга {S['plan'].kept.bid.iloc[j - len(b)]}" for j in W.near[W.gap - DUCT < N["gap"]["channel"][0][1]]})
    i = np.argmin(far - DUCT - of(N["gap"]["channel"])); hidden = float(L[gap[e] == 0].sum()); share = A["loss"] / (year + A["loss"]) * 100; trunk = float(W.len.sum())
    R.kpi("km", "Дулааны сүлжээ, хос шугам", trunk / 1000, "км", f"шинэ гудамжаар {fmt(float(W.len[W.new].sum() / 1000))} км, одоогийн замаар {fmt(float(W.len[~W.new].sum() / 1000))} км"); R.kpi("house_km", "Барилгын оруулга", float(S["stub"].sum() / 1000), "км")
    R.kpi("dn", "Хамгийн том голч", int(W.dn.max()), "мм"); R.kpi("flow", "Сүлжээний усны тооцооны зарцуулалт", sum(float(main["G"][c["node"]]) for c in A["src"]) * 3.6, "т/ц")
    R.kpi("head", "Холболтын цэгт шаардах даралтын зөрүү", main["head"] / 1e6, "МПа"); R.kpi("loss", "Сүлжээний дулааны алдагдал", A["loss"], "МВт·ц/жил", f"нийт өгсөн дулааны {fmt(share)}%")
    R.kpi("channel", "Сувагт тавих хэсэг", float(L[~free].sum()), "м", "суваггүй тавих зай барилгын хананаас хүрэлцэхгүй"); R.kpi("flood", "Үерийн зурвасаар дайрах хэсэг", float(L[net.flood[e]].sum()), "м")
    R.check("Дулааны шугамаас барилгын суурь хүртэлх зай", float(far[i] - DUCT), ">=", "ht.dist_building", limit=float(of(N["gap"]["channel"])[i]), unit="м", where=where, note=f"сувагт тавихад ч зай хүрэлцэхгүй {fmt(float(L[bad].sum()))} м хэсэг бий" if bad.any() else "")
    R.check("Барилга доогуур өнгөрөх шугам", hidden, "<=", "ht.under_buildings", limit=0., unit="м"); R.check("Хамгийн бага голч", int(min(DN[c[x]].min() for c in A["run"] for x in ("ks",))), ">=", "ht.min_dn")
    return share, float(L[bad].sum()), trunk


def report_pressure(R, S, A, t1, pn):
    """Статик даралт: сүлжээг дүүргэх түвшин, холболтын хэлбэр бүрд шаардах даралтын бүсийн тоо, хотын статик түвшин бага бол дүүрэхгүй барилга."""
    net, N, b, c = S["net"], S["N"], S["plan"].bld, A["run"][0]; z, h, load = b.z.to_numpy(), b.h.to_numpy(), (S["q"][0] + S["q"][1]) / 1000; t = c["tree"]; n = np.flatnonzero(t.inn)
    spare = max(N["fill"], ((t1 / 100) ** 4 - 1) * .1013 - N["inlet"] / 1e6) * HEAD                      # дээд цэгт ус буцлахгүй, агаар орохгүй байх нөөц
    top = max(float(z[np.isin(S["node"], n)].max()), float(net.z[n].max())) + spare; head = (c["head"] - N["inlet"]) / 1e6 + N["inlet"] / 1e6
    work = float(((top - net.z[n]) / HEAD + head - (1 + LOCAL) * c["down"][n] / 1e6).max()); rows = []
    for name, limit, high, extra in (("Шууд холболт: барилгын систем хуучин ширмэн радиатортой", .6, z + h, 0.), ("Шууд холболт: барилгын систем шинэ", N["house"], z + h, 0.), ("Дулаан солилцуураар (үл хамаарах) холболт", pn, z, head)):
        y = zones(z, high + spare, (limit - extra) * HEAD); rows.append([name, limit, (limit - extra) * HEAD, int(y.max() + 1), " | ".join(f"{fmt(float(z[y == i].min()))}–{fmt(float(z[y == i].max()))} м" for i in range(y.max() + 1)), "✓" if limit == pn else ""])
    R.table("pressure", "Даралтын (гидравлик тусгаар) бүс", ["Холболтын хэлбэр", "Зөвшөөрөх даралт, МПа", "Нэг бүсэд багтах түвшний зөрүү, м", "Бүсийн тоо", "Бүсийн газрын түвшин", "Сонгосон"], rows)
    R.table("static", "Хотын сүлжээний статик түвшин хүрэлцэхгүй бол тусдаа (солилцуур, өргөх станцтай) бүсэд орох ачаалал", ["Статик түвшин, м", "Дүүрэхгүй барилга", "Ачаалал, МВт", "Нийт ачааллын хувь"],
            [[top - d, int((z + spare > top - d + .01).sum()), float(load[z + spare > top - d + .01].sum()), float(load[z + spare > top - d + .01].sum() / load.sum() * 100)] for d in (0, 10, 20, 30, 40, 50)])
    R.kpi("zones", "Даралтын бүс", rows[-1][3], "бүс", f"барилгын газрын түвшний зөрүү {fmt(float(z.max() - z.min()))} м"); R.kpi("static", "Сүлжээг дүүргэх статик түвшин", top, "м"); R.kpi("pressure", "Сүлжээний хамгийн их ажлын даралт", work, "МПа")
    return top, work, rows


def report_safety(R, S, A, main, src, t0, lost):
    """Осол: нэг хэсэг тасрахад дулаангүй үлдэх хувь, нөөц холбоосын урт, бүдүүрүүлэх голч."""
    N = S["N"]; supply = float(np.interp(-t0, [-x for x in N["accident"][0]], N["accident"][1])); allow = lost or 100 - supply; r = reserve(S, main, src, min(allow, 99.9) / 100, supply / 100); L = S["net"].len; add = float(L[r["link"]].sum())
    R.kpi("exposed", "Нэг хэсэг тасрахад дулаангүй үлдэх хамгийн их ачаалал", r["before"] * 100, "%", f"нөөц холбоостой бол {fmt(r['after'] * 100)} %"); R.kpi("reserve_km", "Нөөц холбоос шугам", add / 1000, "км", f"{fmt(float(L[r['wide']].sum()) / 1000)} км шугамыг бүдүүрүүлнэ")
    R.check("Осол гарахад нөөцөөр өгөх халаалт", (1 - r["after"]) * 100, ">=", "ht.emergency_supply", limit=supply, unit="%", note=f"тооцооны {fmt(t0)} °C-д; нөөц холбоосгүй бол {fmt((1 - r['before']) * 100)} %")
    R.table("reserve", "Нөөц холбоос", ["Хувилбар", "Нэмэлт шугам, км", "Дулаангүй үлдэх ачаалал, %", "Ослын үеийн даралтын зөрүү, МПа"], [["Нөөцгүй", 0., r["before"] * 100, main["head"] / 1e6], ["Нөөц холбоостой", add / 1000, r["after"] * 100, r["head"] / 1e6]])
    if add: e = np.flatnonzero(r["link"]); n = S["net"]; R.layer("heat_link", gpd.GeoDataFrame({"dn": DN[r["k1"][e]], "len": L[e]}, geometry=sh.linestrings(np.stack([n.xy[n.a[e]], n.xy[n.b[e]]], 1)), crs=CRS))
    for d in np.unique(DN[r["k1"][r["dup"]]]): R.qty(f"heat_double{int(d)}", f"Зэрэгцээ нөөц шугам DN{int(d)}, хос хоолой", float(L[r["dup"]][DN[r["k1"][r["dup"]]] == d].sum()), "м")
    R.kpi("double_km", "Тойрох гудамжгүй хэсэгт зэрэгцээ тавих нөөц шугам", float(L[r["dup"]].sum()) / 1000, "км")
    for d in np.unique(DN[r["k1"][r["link"]]]): R.qty(f"heat_link{int(d)}", f"Нөөц холбоос DN{int(d)}, хос хоолой", float(L[r["link"]][DN[r["k1"][r["link"]]] == d].sum()), "м")


def report_rest(R, S, A, W, peak, year, e, share, t0, demand, litres, schedule, t1, work, tight, trunk):
    """Тоо хэмжээ, таамаг, асуулт, жишиг, дүгнэлт."""
    plan, b, N = S["plan"], S["plan"].bld, S["N"]; hh, tons, dust = coal(plan); gfa = float(b.gfa.sum()); dense = year / (trunk + float(S["stub"].sum()))
    for (d, kind), g in W.groupby(["dn", "kind"]): R.qty(f"heat_dn{int(d)}" + ("" if kind == "анхдагч" else "_low"), f"Дулааны хос хоолой DN{int(d)}, {kind}", float(g.len.sum()), "м", new=float(g.len[g.new].sum()))
    R.qty("heat_house", "Барилгын оруулга, хос хоолой", float(S["stub"].sum()), "м"); R.qty("heat_point", "Дулаан хуваарилах төв", int(A["k"] or len(S["node"])), "ш")
    R.assume("t0", "Тооцооны гадна температур", t0, "°C", "БНбД 23-01-09, Улаанбаатар"); R.assume("schedule", "Хотын сүлжээний температурын график", t1, "°C", f"{schedule}; дулаан хангагч байгууллагаас баталгаажуулна"); R.assume("ground", "Хоолойн гүн дэх хөрсний температур", GROUND, "°C", "дулааны алдагдлын тооцоонд")
    R.assume("litres", "Нэг хүний халуун ус", litres, "л/хоног", "нормын хүснэгтийн сонгосон мөр"); R.assume("demand", "Нормын ачаалалтай харьцуулсан бодит ачаалал", demand, "", "барилгын эрчим хүчний тооцоо хийгдээгүй")
    points = [c["node"] for c in A["src"]]; load = [float(A["run"][0]["G"][n]) for n in points]; part = [x / sum(load) * peak for x in load]
    R.table("sources", "Холболтын цэгүүд", ["Цэг", "Газрын түвшин, м", "Ачаалал, МВт"], [[i + 1, float(S["net"].z[n]), q] for i, (n, q) in enumerate(zip(points, part))]); R.layer("heat_source", gpd.GeoDataFrame({"q": part}, geometry=sh.points(S["net"].xy[points]), crs=CRS))
    R.kpi("density", "Сүлжээний шугаман нягт", dense, "МВт·ц/м·жил", "жилийн дулаан ÷ шугамын урт, оруулгатай"); R.kpi("coal", "Нүүрсний хэрэглээ зогсох", hh * tons, "т/жил", f"чөлөөлөх {fmt(hh)} өрх, өрхөд {fmt(tons)} т; {fmt(hh * tons * dust / 1000)} т нарийн тоосонцор")
    R.check("Сүлжээний ажлын даралт", work, "<=", limit=R.d["args"]["pn"], unit="МПа", note="сонгосон хоолой, солилцуурын зөвшөөрөх даралт")
    R.world("Сүлжээний дулааны алдагдал", share, "%", "b.heat.ub-loss", "Улаанбаатарын төвлөрсөн сүлжээний дулааны алдагдал", "Шинэ, урьдчилан дулаалсан хоолойн тооцооны утга; ашиглалтын алдагдал ороогүй"); R.world("Сүлжээний шугаман нягт", dense, "МВт·ц/(м·жил)", "b.heat.density", "сүлжээ бүрэн баригдсан үед")
    R.world("Халаалтын хувийн хэрэглээ", e["o"] * 1000 / gfa, "кВт·ц/(м²·жил)", "b.heat.passive-harbin", "Халаалтын бодит хэрэглээ", "Харбины хэт бага хэрэглээтэй байшин: дулаалга сайжирвал ачаалал хэд дахин буурах боломжтой")
    R.say(f"Дулааны тооцооны ачаалал {fmt(peak)} МВт, жилд {fmt(year / 1000)} мянган МВт·ц. «{NAME[A['kind']]}» схемээр {fmt(trunk / 1000)} км хос шугам, хамгийн том голч {int(W.dn.max())} мм.")
    k = {q["key"]: q["value"] for q in R.d["kpi"]}; R.say(f"Гол шугамын нэг хэсэг тасрахад ачааллын {fmt(k['exposed'])} % хүртэл дулаангүй үлдэж болно; {fmt(k['reserve_km'])} км нөөц холбоосоор багасгана.")
    if tight: R.say(f"{fmt(tight)} м хэсэгт барилгын суурь хүртэлх зай сувагт тавихад ч хүрэлцэхгүй: шугамын байрыг гудамжны огтлолоор шийднэ.")
    R.ask(f"Дулааны техникийн нөхцөл: {fmt(peak)} МВт ачаалал, {len(points)} цэгт ({', '.join(fmt(q) + ' МВт' for q in part)}). Чадал, холболтын цэг, өгөх, буцах даралт, температурын график ямар вэ?", "дулаан хангагч байгууллага, эрчим хүчний яам", "1 Гкал/цагаас их ачааллын нөхцөлийг яам шийднэ; холболтын цэгийн даралт, чадал мэдэгдэхгүй байна")
    R.ask("Барилгын эрчим хүчний ангиллыг C-ээс дээш төлөвлөх үү?", "захиалагч, архитектор", "дулаалга ачаалал, шугамын голч, эх үүсвэрийн чадлыг шууд бууруулна (БНбД 25-01-20, 10.4 нь D, E-г хориглодог)"); R.ask("Одоогийн дулааны шугамыг ашиглах, солих хэсэг аль нь вэ?", "дулаан хангагч байгууллага", "одоогийн шугамын голч, нас, ачаалал мэдэгдэхгүй")


def coal(plan):
    """Чөлөөлөх сууцны нүүрс: нэг өрхийн жилийн хэрэглээ, ялгарлыг вэбийн агаарын загварын утгаар. → өрх, т/өрх, кг тоосонцор/т"""
    num = lambda path, name: float(re.search(name + r"\D{1,3}([\d.]+)", (ROOT / path).read_text(encoding="utf8"))[1])
    return float(plan.gone["d"].hh.sum()), num("web/src/lib/cost.ts", "coalT:"), num("web/src/components/AirSim.tsx", "EF_DEFAULT")


def build(plan, scheme="", schedule="130/70", drop=0., t0=0., demand=1., litres=0, pn=1.6, lost=0.):
    R = Report(plan, "heat", "Дулаан хангамж", {"scheme": scheme, "schedule": schedule, "drop": drop, "t0": t0, "demand": demand, "litres": litres, "pn": pn, "lost": lost})
    N, net, b = rules(), plan.net, plan.bld; t0, litres = t0 or N["t0"], litres or N["litres"]; t1, t2 = (float(x) for x in schedule.split("/"))
    walls, gap, w = route(plan, net, N); under = np.zeros(net.n, bool); under[np.r_[net.a[gap == 0], net.b[gap == 0]]] = True
    node, hook = connect(plan, net, walls, under); Q = loads(plan, N, t0, litres, demand); E = annual(Q, N, t0)
    T = {"main": ((t1 - t2, N["tmin"] - N["t3"]), (N["mean"][schedule], N["back"]), N["year"], N["ke"]), "heat": ((HOUSE[0] - HOUSE[1], 1.), (N["mean"]["95/70"], N["back"]), N["days"], N["ke"]),
         "hot": ((1., N["th"] - N["tc"]), HOT, N["year"], N["ke_hot"]), "low": ((LOW[0] - LOW[1],) * 2, LOW, N["year"], N["ke"])}
    S = {"plan": plan, "net": net, "N": N, "walls": walls, "w": w, "node": node, "stub": sh.length(hook), "q": [Q["o"] + Q["v"], Q["h"], Q["m"]], "Q": Q, "T": T, "tg": GROUND, "hh": plan.hh}
    s, e, peak, year = report_loads(R, S, E, t0, demand)

    alts = [solve(S, L, d) for L in layouts(S, (scheme,) if scheme else tuple(NAME)) for d in ((drop,) if drop else DROPS)]
    low = min(index(a) for a in alts); A = min((a for a in alts if index(a) <= 1.02 * low), key=lambda a: (a["kind"] != min(alts, key=index)["kind"], a["run"][0]["head"]))
    report_schemes(R, S, A, alts, year); main, src = A["run"][0], [c["node"] for c in A["src"]]
    top, work, _ = report_pressure(R, S, A, t1, pn)
    den = [branches(net, c, sum(E.values()), 2.)[0] if c["node"] is node or i and len(c["node"]) else np.zeros(net.n) for i, c in enumerate(A["run"])] if A["kind"] == "house" else [np.zeros(net.n)] * len(A["run"])
    W = lines(S, A, den); share, tight, trunk = report_network(R, S, A, W, gap, hook, year); R.layer("heat", W.drop(columns="near"))
    report_safety(R, S, A, main, src, t0, lost); report_rest(R, S, A, W, peak, year, e, share, t0, demand, litres, schedule, t1, work, tight, trunk)
    return R


if __name__ == "__main__":
    main("heat", __doc__, build, OPTIONS)
