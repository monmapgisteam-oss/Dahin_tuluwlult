"""Инженерийн бэлтгэл: борооны ус → ус саатуулах сан → үерийн гарц → налуу, шороо, тулах хана → газар хөдлөл.

  python -B planning/prep.py --plan soft --site A [--keep court] [--period 3] [--paved 0.4]

Тооцооны дараалал
  1. Гадаргын урсац: дээвэр, зам, хашаа, ногоон газрыг 1 м нарийвчлалаар ялгаж урсацын илтгэлцүүр гаргана. 5 м нүд бүрийн ус газрын
     хэвгийгээр уруудаж анх тааралдсан гудамж, эсвэл үерийн зурваст хүрнэ (дээд талын гэр хорооллоос ирэх ус ч ижил).
  2. Ховил: ус гудамжаар хамгийн эгц чиглэлд урсана. Урсгал нормын өргөнд хүрэх, ус тогтох, эсвэл үерийн зурваст цутгах цэгээс битүү шугам эхэлнэ.
  3. Битүү шугам: үерийн зурваст гарах өөрийн урсгалтай мод. Хязгаарын эрчимшлийн арга: хоолойгоор урсах хугацаа нэмэгдэх тусам эрчимшил буурна.
     Хамрах хүрээ, гаргалгааны тоо, өгсөлтийн жингийн хослол бүрийг бүтнээр нь тооцож сонгоно.
  4. Ус саатуулах: урсгалыг барилгажихаас өмнөх хэмжээнд барих эзлэхүүн — сангүй, хашаанд, гаргалгааны өмнө гэсэн хувилбараар.
  5. Үер: гудамж үерийн зурвасыг огтлох цэг бүрийн ус хурах талбай, тооцооны урсгал, гарцын нээлхий; барилгын газар үерийн түвшнээс дээш эсэх.
  6. Налуу, шороо: дэнжлэх ба барилга бүрийг өөрийн тавцанд тавих хоёр хувилбарын ухмал, далан, тулах хана.
  7. Газар хөдлөл: барилга бүрийн балл, давхрын хязгаар, нуранги хаах гудамж, задгай цугларах талбай.
Одоогийн борооны шугам, замын доорх хоолойн нээлхий, хөрсний дүгнэлт байхгүй: шаардлагатай утгыг гаргаж холбогдох байгууллагаас асууна.
"""
import copy, functools, heapq, json, math, re

import geopandas as gpd, numpy as np, shapely as sh
from rasterio import features
from rasterio.transform import from_origin
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

import norms
from lib import CRS, ROOT, Report, Tree, _dtm, csr_matrix, elev, fmt, lim, main, read
from plan_grading import balance, terraces

MANNING = .013                                       # бетон, хуванцар хоолой
STORM = (250, 300, 400, 500, 600, 700, 800, 900, 1000, 1200, 1400, 1600, 1800, 2000)
GUTTER_N, CROSSFALL, FLAT = .015, .02, .003          # ховилын барзгаржилт, замын хөндлөн хэвгий, тооцоонд авах хамгийн бага дагуу хэвгий
DEEP = 6.                                            # м: ил шуудуугаар тавих гүний зааг (ТААМАГЛАЛ), түүнээс гүнд жин огцом өснө
OUT_M, POND_M, TANK_M = 300., .5, 2.                 # хувилбар харьцуулах жин (ТААМАГЛАЛ): гаргалгаа, цэвэрлэгээ; 1 м³ ил сан; 1 м³ далд сав — голч 500 мм шугамын уртад шилжүүлсэн
CLIMB, SPREAD = (30., 80., 200., 600., 2000.), (100., 300., 600.)  # трассын туршилт: 1 м өгсөлтийг, нэг гаргалгааг хэдэн м шугамтай тэнцүүлэх


# ── Гадаргын урсац ──
@functools.lru_cache(1)
def drain():
    """Газрын гадаргаар ус урсах зам (DTM 5 м, 8 чиглэл, битүү хотгорыг дүүргэсэн). Хүснэгтийг тойруулж нэг нүд нэмсэн.
    → нүд бүрийн доош нүд, ус хурах талбай (га), растерын ирмэгээс ирэх нүдний тоо, хамгийн урт урсгалын урт (м), түүний эхийн өндөр, баганын тоо"""
    a, _ = _dtm(); H, W = a.shape[0] + 2, a.shape[1] + 2
    nb = [(i, j) for i in (-1, 0, 1) for j in (-1, 0, 1) if i or j]; off = [i * W + j for i, j in nb]
    F = np.pad(a, 1, constant_values=np.inf); rim = np.zeros((H, W), bool); rim[[1, -2], 1:-1] = rim[1:-1, [1, -2]] = True
    z, seen = F.ravel().tolist(), (rim | np.isinf(F)).ravel().tolist()
    heap = [(z[k], k) for k in np.flatnonzero(rim).tolist()]; heapq.heapify(heap)
    while heap:
        v, k = heapq.heappop(heap)
        for o in off:
            if not seen[k + o]:
                seen[k + o] = True; z[k + o] = max(z[k + o], v + 1e-3); heapq.heappush(heap, (z[k + o], k + o))
    F = np.array(z).reshape(H, W); core = np.s_[1:-1, 1:-1]; best, to = np.zeros((H - 2, W - 2)), np.full((H, W), -1); me = np.arange(H * W).reshape(H, W)
    for (i, j), o in zip(nb, off):
        g = (F[core] - F[1 + i:H - 1 + i, 1 + j:W - 1 + j]) / math.hypot(i, j); up = g > best
        best[up] = g[up]; to[core][up] = me[core][up] + o
    to = to.ravel(); step = np.where(np.isin(np.abs(to - np.arange(H * W)), (1, W)), 5., 5 * 2 ** .5).tolist(); nxt = to.tolist()
    n, e, far, head = np.isfinite(F).ravel().astype(float).tolist(), rim.ravel().astype(float).tolist(), [0.] * (H * W), z.copy()
    for k in np.argsort(-F, axis=None)[int(np.isinf(F).sum()):].tolist():
        r = nxt[k]
        if r >= 0:
            n[r] += n[k]; e[r] += e[k]
            if far[k] + step[k] > far[r]: far[r], head[r] = far[k] + step[k], head[k]
    return to, np.array(n) * 25 / 1e4, np.array(e), np.array(far), np.array(head), W


def cells(xy):
    """Цэг → drain()-ий нүдний дугаар."""
    c, r = _dtm()[1] * (xy[:, 0], xy[:, 1])
    return ((np.floor(r) + 1) * drain()[-1] + np.floor(c) + 1).astype(int)


def surfaces(plan, psi, paved):
    """Гадаргыг 1 м-ээр ангилж (KIND) 5 м нүдэнд дундажлана. psi — {нэр: ангилал бүрийн урсацын илтгэлцүүр}.
    → нүд бүрийн: төлөвлөх газрын хувь (share), илтгэлцүүр одоо (now), дараа (new), дараах нь зөвхөн төлөвлөх газраас (own), цэвэрлэх эзлэхүүнийх (vol);
    ус нь хүрэх гудамжны зангилаа (node; −2 үерийн зурвас, жалга, −1 гадна), хороолол (lot); area — төлөвлөх газрын бүрэлдэхүүн, га"""
    net, T, land = plan.net, ~_dtm()[1], plan.par["scenario"]["land"]
    x0, y0, x1, y1 = plan.boundary.buffer(150).bounds
    c0, r0 = int((x0 - T.c) // 5), int((T.f - y1) // 5); h, w = int((y1 - y0) // 5) + 2, int((x1 - x0) // 5) + 2
    tr = from_origin(T.c + c0 * 5, T.f - r0 * 5, 1, 1)

    def paint(base, *items):
        m = np.full((h * 5, w * 5), base, np.uint8)
        for geoms, v in items:
            if len(geoms): features.rasterize(((g, v) for g in geoms), out=m, transform=tr)
        return m
    mean = lambda m: m.astype(np.float32).reshape(h, 5, w, 5).mean((1, 3)).ravel()
    r = read("roads"); r = r[r.cls != "walk"]; big = (r.cls == "arterial").to_numpy()
    road = sh.buffer(r.geometry.to_numpy(), r.hw.map(plan.par["roadWidth"]).fillna(land["serviceRoadM"]).to_numpy(float) / 2)
    roof = np.concatenate([read(k).geometry.to_numpy() for k in ("ctx_buildings", "buildings")] + [sh.buffer(read("gers").geometry.to_numpy(), 3)])
    now = paint(1, (road[~big], 2), (road[big], 3), (roof, 4))
    g, yard = plan.green.geometry.to_numpy(), plan.green.role.isin(["court", "yard"]).to_numpy()
    own = paint(0, (plan.zones.geometry.to_numpy(), 1), (plan.lots.geometry.to_numpy(), 6), (g[~yard], 5), (g[yard], 6),
                (sh.buffer(plan.streets.geometry.to_numpy(), plan.streets.width.to_numpy() / 2), 3), (plan.bld.geometry.to_numpy(), 4))
    lut = {k: np.array([0, v["soil"], v["gravel"], v["hard"], v["hard"], v["lawn"], paved * v["hard"] + (1 - paved) * v["lawn"]], np.float32) for k, v in psi.items()}
    new, q = np.where(own > 0, own, now), lut["flow"]
    y, x = np.mgrid[r0:r0 + h, c0:c0 + w]; xy = np.c_[T.c + (x.ravel() + .5) * 5, T.f - (y.ravel() + .5) * 5]; at, pts = cells(xy), sh.points(xy)
    on = np.unique(np.r_[net.a[net.inside], net.b[net.inside]]); d, i = cKDTree(net.xy[on]).query(xy, distance_upper_bound=7.5)
    to, acc = drain()[:2]; lab = np.full(len(to), -1); lab[at] = np.where(np.isfinite(d), on[np.minimum(i, len(on) - 1)], -1)
    lab[at[sh.intersects(plan.flood, pts)]] = -2; lab[acc >= plan.par["hazard"]["floodAccumHa"]] = -2      # жалгын ус гудамжаар биш, доогуур нь өнгөрнө
    nxt = np.where((lab != -1) | (to < 0), np.arange(len(to)), to)
    for _ in range(14): nxt = nxt[nxt]                                                   # анх тааралдах гудамж, зурвасын нүд хүртэл үсэрнэ
    lot = np.full(len(xy), -1); p, k = sh.STRtree(plan.lots.geometry.to_numpy()).query(pts, predicate="within"); lot[p] = k
    return {"share": mean(own > 0), "now": mean(q[now]), "new": mean(q[new]), "own": mean(q[own]), "was": mean(np.where(own > 0, q[now], 0)), "vol": mean(lut["volume"][new]),
            "node": lab[nxt[at]], "lot": lot, "area": np.bincount(own.ravel(), minlength=7) / 1e4, "psi": q}


# ── Бороо, хоолой ──
@functools.lru_cache(None)
def storm_of(P):
    """P жилд нэг удаа давтагдах борооны A, n: эрчимшил = A / tⁿ, л/с·га (БНбД 40-01-14, Улаанбаатарын параметр)."""
    c = lim("pr.rain_params"); n = c["n_P_ge_1" if P >= 1 else "n_P_lt_1"]
    return c["q20_l_s_ha"] * 20 ** n * (1 + math.log10(P) / math.log10(c["mr"])) ** c["gamma"], n


def rain(F, t, P):
    """Хязгаарын эрчимшлийн арга: F = Σψ·га, t мин, P жил → урсгал, л/с."""
    A, n = storm_of(P)
    return A * F / t ** n


def full(D, s):
    """Бүтэн дүүрсэн хоолойн зарцуулалт, л/с (Маннинг)."""
    return .3117 * (D / 1000) ** (8 / 3) * s ** .5 / MANNING * 1000


def gutter(s, width):
    """Гурвалжин ховилын зарцуулалт (л/с), хурд (м/с) урсгалын өргөн width м үед."""
    q = .376 / GUTTER_N * CROSSFALL ** (5 / 3) * np.sqrt(np.maximum(s, FLAT)) * width ** (8 / 3)
    return q * 1000, q / (width ** 2 * CROSSFALL / 2)


def ways(net, sink):
    """Ховилын урсгалын чиглэл: гудамж бүрээр хамгийн эгц уруудах хөрш рүү. → доош зангилаа, хэвгий, урт, ус тогтох гүн, уруудах дараалал"""
    G, z = net.graph(), net.z; ptr, col = G.indptr, G.indices; top = np.full(net.n, np.inf); top[sink] = z[sink]
    heap, order = [(z[s], int(s)) for s in sink], []; heapq.heapify(heap)
    while heap:
        v, k = heapq.heappop(heap); order.append(k)
        for q in col[ptr[k]:ptr[k + 1]].tolist():
            if top[q] == np.inf: top[q] = max(z[q], v + 1e-4); heapq.heappush(heap, (top[q], q))
    a, b, L = np.r_[net.a, net.b], np.r_[net.b, net.a], np.r_[net.len, net.len]; ok = np.isfinite(top[a]) & np.isfinite(top[b]) & ~np.isin(a, sink); a, b, L = a[ok], b[ok], L[ok]
    s = (top[a] - top[b]) / L; o = np.lexsort((-s, a)); o = o[np.r_[True, a[o][1:] != a[o][:-1]] & (s[o] > 0)]
    down, slope, run = np.full(net.n, -1), np.zeros(net.n), np.zeros(net.n); down[a[o]], run[a[o]] = b[o], L[o]; slope[a[o]] = np.maximum(0, (z[a[o]] - z[b[o]]) / L[o])
    low = np.full(net.n, np.inf); np.minimum.at(low, net.a, z[net.b]); np.minimum.at(low, net.b, z[net.a])
    return {"down": down, "slope": slope, "run": run, "pit": np.where(z < low, np.where(np.isfinite(top), top - z, 0), 0), "order": order[::-1]}


def flow(net, W, G, t0, P, width, small=0., pipe=None):
    """Ховилын урсгалыг дээрээс доош хуримтлуулна. G — зангилаанд ирэх ус: Σψ·га (дараа, төслийн газраас, одоо, цэвэрлэх), сангаас тогтмол гарах л/с. P — зангилааны давтамж.
    pipe=None: битүү шугам эхлэх цэгийг олно (ховил дүүрэх; small л/с-ээс их ус тогтох, зурваст цутгах, гадагш гарах). pipe — шугамтай зангилаа: ус тэнд хоолойд орно.
    → эхлэх цэгүүд, зангилаанд барьсан ус, ирэх хугацаа, ховилын урсгал л/с"""
    G, t, got, q, start = G.copy(), np.full(net.n, t0), np.zeros_like(G), np.zeros(net.n), []
    down, slope, run, pit = (W[k].tolist() for k in ("down", "slope", "run", "pit")); cap, v = gutter(W["slope"], width)
    A, m = np.array([storm_of(p) for p in np.unique(P)])[np.searchsorted(np.unique(P), P)].T
    for i in W["order"]:
        if G[i, 0] + G[i, 4] <= 0: continue
        q[i] = A[i] * G[i, 0] / t[i] ** m[i] + G[i, 4]; own = q[i] * G[i, 1] / max(G[i, 0], 1e-9); j = down[i]
        if pipe is not None: stop = pipe[i]
        else:
            stop = j >= 0 and own > .1 * q[i] and (q[i] > cap[i] or own > small and (pit[i] > .5 or down[j] < 0))
            if stop: start.append(i)
        if stop or j < 0: got[i] = G[i]; continue
        G[j] += G[i]; t[j] = max(t[j], t[i] + .021 * run[i] / v[i])
    return start, got, t, q


def trace(net, ends, start, cost, climb):
    """Гаргалгаа бүрд тогтмол жин (cost, м) өгч, шугамын нийт урт хамгийн бага болох мод: бүх гаргалгааг нэг хийсвэр цэгт холбоно. → мод, гаргалгааны зангилаанууд"""
    k, m = len(ends), copy.copy(net); m.n = net.n + 1
    m.a, m.b, m.len = np.r_[net.a, np.full(k, net.n)], np.r_[net.b, ends], np.r_[net.len, np.full(k, cost)]
    m.key = {**net.key, **{(int(c), net.n): len(net.len) + i for i, c in enumerate(ends)}}
    L, dz = np.r_[net.len * np.where(net.flood, 3., 1.), np.full(k, cost)], np.r_[net.z[net.b] - net.z[net.a], np.zeros(k)]     # зурвас дагуу шугам тавихаас зайлсхийнэ
    tr = m.tree([net.n], start, L + climb * np.maximum(0, -dz), L + climb * np.maximum(0, dz))
    par, out = tr.parent[:-1].copy(), np.array(sorted(tr.kids[net.n])); par[out] = -1
    return Tree(net, par, tr.inn[:-1], tr.root[:-1]), out


def size(net, tr, F, t0, held, P0, crown):
    """Голч, хэвгий, гүнийг дээрээс доош тооцно. F — зангилаанд орох Σψ·га, held — сангаас тогтмол гарах урсгал л/с, P0 — ирмэгийн давтамж, crown(D) — хоолойн оройн хамгийн бага гүн.
    Зангилаа c-ийн утга = c → parent[c] хоолой; өөр голчтой хоолойг оройн түвшнээр холбоно."""
    F, H, t, top = F.copy(), held.copy(), t0.copy(), np.full(net.n, np.inf); q, dn, s, v, P, drop = (np.zeros(net.n) for _ in range(6))
    vmax, slow = lim("sw.max_velocity_storm"), lim("sw.min_velocity")["rows"]
    smin = {D: (next(r["v_min"] for r in slow if D <= (r["dn_max_mm"] or 1e9)) * MANNING / (D / 4000) ** (2 / 3)) ** 2 for D in STORM}
    for c in reversed(tr.order):
        p, k = tr.parent[c], tr.kids[c]
        F[c] += sum(F[i] for i in k); H[c] += sum(H[i] for i in k); P[c] = max([P0[tr.e[c]] if p >= 0 else 0.] + [P[i] for i in k])
        t[c] = max([t[c]] + [t[i] + .017 * net.len[tr.e[i]] / v[i] for i in k]); q[c] = max([rain(F[c], t[c], P[c]) + H[c]] + [q[i] for i in k])
        lo = max([dn[i] for i in k], default=lim("sw.storm_min_dn")["street_mm"])
        if p < 0:
            dn[c], top[c] = lo, min(top[c], net.z[c] - crown(lo)); continue
        L = net.len[tr.e[c]]
        for D in [d for d in STORM if d >= lo]:
            u = min(top[c], net.z[c] - crown(D)); g = max(smin[D], (u - (net.z[p] - crown(D))) / L)
            if full(D, g) >= q[c]: break
        x = q[c] / full(D, g); V = full(D, g) / 1000 / (math.pi * (D / 1000) ** 2 / 4) * np.interp(x, (0, .1, .3, .5, .7, 1), (.3, .63, .86, 1, 1.09, 1.14))      # бүрэн дүүрээгүй үеийн хурд
        if V > vmax: g, V = g * (vmax / V) ** 2, vmax                                    # эгц газар: хэвгийг барьж, худагт унагана
        dn[c], s[c], v[c], top[c] = D, g, V, u; end = u - g * L; drop[p] = max(drop[p], end - (net.z[p] - crown(D))); top[p] = min(top[p], end)
    n = tr.nodes; depth = net.z - top + dn / 1000; L = net.len[tr.e[n]]
    return {"q": q, "dn": dn.astype(int), "slope": s, "v": v, "depth": depth, "F": F, "t": t, "P": P, "drop": drop, "smin": np.array([smin.get(d, 0) for d in dn.astype(int)]), "km": L.sum() / 1000,
            "pipe": float((L * (dn[n] / 500) ** 1.2 * (1 + .12 * np.maximum(0, depth[n] - 2) + np.maximum(0, depth[n] - DEEP) ** 2)).sum())}


def store(F, out, t0, P):
    """Урсгалыг out л/с-д барих эзлэхүүн, м³: бүх үргэлжлэх хугацааны борооноос хамгийн их (орсон − гарсан ус)."""
    A, n = storm_of(P); T = np.geomspace(t0, 1440, 300)
    return np.maximum(0, (.06 * (A * np.atleast_1d(F)[:, None] * T ** (1 - n) - np.atleast_1d(out)[:, None] * T)).max(1))


def ponds(plan, S, first, P, t0, depth, part=.25):
    """Хашааны ил сан: хороолол бүрийн дээвэр, хашааны усыг цэвэрлэх эзлэхүүнээр нь саатуулна; санд хашааны талбайн part-аас ихийг зориулахгүй.
    → хороолол бүрийн Σψ·га, эзлэхүүн м³, сангаас гарах урсгал л/с, сангийн талбай (полигон)"""
    lots, g, m = plan.lots, plan.green[plan.green.role.isin(["court", "yard"])], S["lot"] >= 0; n = len(lots)
    F, vol = (np.bincount(S["lot"][m], S[k][m] * .0025, n) for k in ("own", "vol"))
    g = g.assign(a=g.area).sort_values("a").drop_duplicates("lot", keep="last").set_index("lot").reindex(lots.lot)
    free = sh.buffer(g.geometry.to_numpy(), -1.); free[sh.is_missing(free)] = sh.Point(0, 0).buffer(0); room = sh.area(free)
    V = np.minimum(first * vol, room * part * depth); lo, hi = np.zeros(n), rain(F, t0, P)
    for _ in range(30):                                                                  # эзлэхүүнд нь багтах хамгийн бага гарах урсгал
        mid = (lo + hi) / 2; big = store(F, mid, t0, P) > V; lo, hi = np.where(big, mid, lo), np.where(big, hi, mid)
    on = V > 1; c = sh.get_point(sh.maximum_inscribed_circle(np.where(on, free, sh.Point(0, 0).buffer(1)), 1.), 0); r0, r1 = np.zeros(n), np.full(n, 200.)
    for _ in range(20):                                                                  # барилгаас хамгийн хол цэгийг тойруулж хэрэгтэй талбайг тасална
        mid = (r0 + r1) / 2; few = sh.area(sh.intersection(free, sh.buffer(c, mid))) < V / depth; r0, r1 = np.where(few, mid, r0), np.where(few, r1, mid)
    return F, np.where(on, V, 0), np.where(on, hi, 0), np.where(on, sh.intersection(free, sh.buffer(c, r1)), None)


def scheme(net, g, W, G, X, start, cost, climb):
    """Нэг трассын бүтэн тооцоо. X — тогтмол оролтууд. → мод, хоолой, гаргалгаа бүрийн урсгал дараа ба одоо, цэвэрлэх эзлэхүүн"""
    tr, out = trace(g, X["ends"], start, cost, climb); on = np.zeros(net.n, bool); on[tr.nodes] = on[out] = True
    _, got, t, _ = flow(net, W, G, X["t"][0], X["P"], X["width"], pipe=on); got = got * on[:, None]
    Z = size(g, tr, got[:, 0], t, got[:, 4], X["P_edge"], X["crown"])
    n = tr.nodes; s = np.zeros(net.n); s[n] = np.maximum(0, (g.z[n] - g.z[tr.parent[n]]) / g.len[tr.e[n]]); v = gutter(s, X["width"])[1]
    now, was = got[:, 2].copy(), t + X["t"][1] - X["t"][0]                               # одоогийн урсгал: ижил талбай, ус хоолойгоор биш, гадаргаар урсана
    for c in reversed(tr.order):
        if tr.parent[c] >= 0: p = tr.parent[c]; now[p] += now[c]; was[p] = max(was[p], was[c] + .021 * g.len[tr.e[c]] / v[c])
    return {"tree": tr, "out": out, "Z": Z, "got": got, "t": t, "before": np.array([rain(now[o], was[o], Z["P"][o]) for o in out]), "treat": X["first"] * tr.flow(got[:, 3])[out], "cost": cost, "climb": climb}


def storm(plan, R, S, X, scope, keep, depth):
    net = plan.net; pts = sh.points(net.xy); wet = sh.intersects(plan.flood, pts); X["ends"] = np.flatnonzero(wet); g = net.downhill(X["ends"])
    W = ways(net, np.flatnonzero(wet | ~sh.contains(plan.boundary.buffer(20), pts))); ok = S["node"] >= 0; at, ha = S["node"][ok], .0025
    big = np.zeros(net.n, bool); big[np.r_[net.a[net.cls == "arterial"], net.b[net.cls == "arterial"]]] = True
    X |= {"P": np.where(big, X["period"][1], X["period"][0]), "P_edge": np.where(g.cls == "arterial", X["period"][1], X["period"][0]).astype(float)}
    G = np.stack([np.bincount(at, S[k][ok] * ha, net.n) for k in ("new", "own", "now", "vol")] + [np.zeros(net.n)], 1)
    F, V, r, pond = ponds(plan, S, X["first"] * X["spare"], X["period"][1], X["t"][0], depth); lot = S["lot"][ok]; m = lot >= 0; m[m] = V[lot[m]] > 0
    Gc = G.copy()                                                                        # хашааны сантай бол: хороололын ус саннаас тогтмол гарна
    for k, c in ((0, "own"), (1, "own"), (3, "vol")): Gc[:, k] = np.maximum(0, Gc[:, k] - np.bincount(at[m], S[c][ok][m] * ha, net.n))
    Gc[:, 4] = np.bincount(at[m], S["own"][ok][m] * ha * (r / np.maximum(F, 1e-9))[lot[m]], net.n)
    every = np.unique(at[S["share"][ok] > .3]); rows = []
    for sc in (("need", "all") if scope == "auto" else (scope,)):
        for kp in (("none", "outlet", "court") if keep == "auto" else (keep,)):
            Q = Gc if kp == "court" else G
            start = np.array(flow(net, W, Q, X["t"][0], X["P"], X["width"], X["small"])[0] if sc == "need" else every); start = start[~wet[start]]
            for cost in SPREAD if sc == "need" else SPREAD[1:2]:
                A = min((scheme(net, g, W, Q, X, start, cost, c) for c in CLIMB), key=lambda A: A["Z"]["pipe"] + OUT_M * len(A["out"]))
                Z, o = A["Z"], A["out"]; hold = np.array([store(Z["F"][i], max(b - h, .2 * b), Z["t"][i], Z["P"][i])[0] for i, b, h in zip(o, A["before"], X["held"](A))])
                A |= {"scope": sc, "keep": kp, "tank": X["spare"] * (A["treat"] if kp == "none" else np.maximum(A["treat"], hold)), "after": Z["q"][o] if kp == "none" else np.minimum(Z["q"][o], A["before"]), "pond": V.sum() if kp == "court" else 0.}
                A["index"] = Z["pipe"] + OUT_M * len(o) + TANK_M * A["tank"].sum() + POND_M * A["pond"]; rows.append(A)
    return rows, g, W, pond, V


# ── Үер ──
def crossings(plan, gap=25.):
    """Гудамж, зам жалгыг хөндлөн гарах цэг. Зам дагуу урссан жалга (хоёр талд нь гардаггүй) орохгүй; ойролцоо цэгийг нэгтгэнэ. → цэг, ангилал, шинэ эсэх, ус хурах талбай, га"""
    ch = read("flow").explode(index_parts=False).reset_index(drop=True); L, r, st = ch.geometry.to_numpy(), plan.roads[plan.roads.cls != "walk"], plan.streets
    way = np.r_[r.geometry.to_numpy(), st.geometry.to_numpy()]; cls = np.r_[r.cls.to_numpy(object), st.cls.to_numpy(object)]
    i, j = sh.STRtree(L).query(way, predicate="intersects"); pt, k = sh.get_parts(sh.intersection(way[i], L[j]), return_index=True); pt, i, j = sh.centroid(pt), i[k], j[k]
    ok = sh.contains(plan.boundary.buffer(5), pt); pt, i, j = pt[ok], i[ok], j[ok]
    step = lambda line, d: sh.get_coordinates(sh.line_interpolate_point(line, np.clip(sh.line_locate_point(line, pt) + d, 0, sh.length(line))))
    P, u = sh.get_coordinates(pt), step(L[j], 10) - step(L[j], -10); u /= np.maximum(np.linalg.norm(u, axis=1), 1e-9)[:, None]
    side = [(u[:, 0] * (q - P)[:, 1] - u[:, 1] * (q - P)[:, 0]) for q in (step(way[i], 15), step(way[i], -15))]
    ok = (side[0] * side[1] < 0) & (np.minimum(np.abs(side[0]), np.abs(side[1])) > 4); P, i, j = P[ok], i[ok], j[ok]
    near = cKDTree(P).query_pairs(gap, output_type="ndarray"); lab = connected_components(csr_matrix((np.ones(len(near)), near.T), shape=(len(P), len(P))), directed=False)[1]
    rank = np.where(i >= len(r), 2, np.where(cls[i] == "arterial", 3, np.where(cls[i] == "local", 1, 0)))
    o = np.lexsort((-rank, lab)); o = o[np.r_[True, lab[o][1:] != lab[o][:-1]]]
    return P[o], cls[i[o]], i[o] >= len(r), ch.cls.to_numpy()[j[o]]


SIZES = [("хоолой 1000 мм", 1.5), ("хоолой 1500 мм", 4.1), ("тэгш өнцөгт 2×1.5 м", 5.7), ("тэгш өнцөгт 2×2 м", 8.8), ("тэгш өнцөгт 3×2 м", 13.2), ("тэгш өнцөгт 4×2.5 м", 24.5), ("тэгш өнцөгт 2 нүхтэй 4×2.5 м", 49.)]     # орох амаар тодорхойлогдох багтаамж, м³/с (Q = 1.55·B·H^1.5; хоолойд 1.5·D^2.5)


def culverts(plan, R, S):
    """Гудамж жалга огтлох цэг бүр: ус хурах талбай, тооцооны урсгал, гарцын нээлхий. → давхарга"""
    P, cls, new, stream = crossings(plan); to, acc, edge, far, head, W = drain(); k = cells(P)
    near = k[:, None] + (np.arange(-2, 3)[:, None] * W + np.arange(-2, 3)).ravel(); at = near[np.arange(len(k)), acc[near].argmax(1)]      # тэнхлэгийн ойролцоох хамгийн их ус хурах нүд
    A, L, dz = acc[at], np.maximum(far[at], 50.), np.maximum(head[at] - elev(P), 1.)
    tc = np.clip(.0195 * L ** .77 * (dz / L) ** -.385, 5., 120.) + 5.                      # Кирпич, мин; гадаргаар цуглах 5 мин нэмсэн
    road = {r["road"]: r for r in lim("pr.culvert_road")["rows"]}; kind = np.where(cls == "arterial", "main", np.where(np.isin(cls, ["collector", "perimeter", "local"]), "collector", "local_or_entrance"))
    year = np.array([road[x]["flood_return_yr"] for x in kind], float); phi = np.mean([next(r for r in lim("pr.runoff_phi")["rows"] if r["use"] == "ger_area")[x] for x in ("phi_min", "phi_max")])
    q = np.array([rain(phi * a, t, y) for a, t, y in zip(A, tc, year)]) / 1000; m = A >= plan.par["hazard"]["floodAccumHa"]
    low = np.array([(road[x]["dn_min_mm"] or 500) / 1000 for x in kind]); size = [next((n for n, c in SIZES if c >= x and (x > 1.5 or lo <= 1.)), "гүүр") for x, lo in zip(q, low)]
    X = gpd.GeoDataFrame({"road": cls, "new": new, "area_ha": A, "tc": tc, "years": year, "q": q, "size": size, "open": edge[at] > 0}, geometry=sh.points(P), crs=CRS)[m].reset_index(drop=True)
    if not len(X): return X
    R.kpi("culverts", "Гудамж жалга огтлох гарц", len(X), "ш", f"шинэ гудамжинд {int(X.new.sum())}, одоогийн замд {int((~X.new).sum())}"); R.kpi("flood_q", "Гарц дээрх хамгийн их үерийн урсгал", X.q.max(), "м³/с", f"ус хурах талбай {fmt(X.area_ha[X.q.idxmax()])} га, {fmt(X.years[X.q.idxmax()])} жилд нэг")
    R.table("culverts", "Үерийн гарц", ["Зам", "Шинэ", "Ус хурах талбай, га", "Цугларах хугацаа, мин", "Давтамж, жил", "Тооцооны урсгал, м³/с", "Нээлхий"], [[{"arterial": "гол зам", "service": "үйлчилгээний зам", "access": "нэвтрэх гудамж"}.get(r.road, "гудамж"), "тийм" if r.new else "үгүй", r.area_ha, r.tc, r.years, r.q, r.size] for r in X.sort_values("q", ascending=False).itertuples()])
    for n, g in X.groupby("size"): R.qty(f"culvert_{len(R.d['quantities'])}", f"Үерийн гарц: {n}", len(g), "ш", new=int(g.new.sum()))
    R.assume("phi", "Үерийн урсацын илтгэлцүүр", phi, "", "дээд талын гэр хорооллын газар ашиглалт (БНбД 33-10-25, Б.16)")
    R.ask(f"{len(X)} гарцын үерийн урсгалыг борооны нэг аргаар бодов. Норм хоёроос доошгүй арга, эрх бүхий байгууллагын тооцоо шаарддаг: ус зүйн судалгааг хэн хийх вэ?", "ус зүйн мэргэжлийн байгууллага", "хамгийн их урсгал, гарцын нээлхий үүнээс шалтгаална (БНбД 33-10-25, 1.2, 7.3)")
    if X["open"].any(): R.ask(f"{int(X['open'].sum())} гарцын ус хурах талбай өндрийн зургийн хилээс цааш үргэлжилнэ: дээд талын өндрийн өгөгдлийг өгнө үү.", "геодезийн байгууллага", "урсгал нь энд гарснаас их байж болно")
    return X


# ── Налуу, шороо, тулах хана ──
def ground(geoms, step=5.):
    """Хавтгай тааруулж: налуу %, доторх өндрийн зөрүү м"""
    xy, k = sh.get_coordinates(sh.segmentize(geoms, step), return_index=True); z = elev(xy); out = np.zeros((len(geoms), 2))
    for i in range(len(geoms)):
        p, h = xy[k == i], z[k == i]; c = np.linalg.lstsq(np.c_[p - p.mean(0), np.ones(len(p))], h, rcond=None)[0]; out[i] = math.hypot(*c[:2]) * 100, h.max() - h.min()
    return out.T


def earth(plan, R):
    """Хоёр арга: дэнжлэх (хорооллыг загварын блокийн хэмжээгээр хувааж тэгшилнэ), барилга бүрийн тавцан (хашаа хэвгийгээрээ үлдэнэ). → тулах ханын давхарга"""
    a, T = _dtm()[0], ~_dtm()[1]; size = plan.par["scenario"][plan.scen]; drop0 = R.step; rows, walls = [], {}
    pads = [(l.lot, g) for l in plan.lots.itertuples() for g in terraces(l.geometry, size["blockW"], size["blockH"])]; own = [(b.lot, b.geometry.buffer(3., join_style="mitre")) for b in plan.bld.itertuples()]
    for name, P in (("дэнжлэх", pads), ("барилга бүрийн тавцан", own)):
        r = [balance(g, a, T) for _, g in P]; ok = [i for i, x in enumerate(r) if x]; cut, fill = sum(r[i][2] for i in ok), sum(r[i][3] for i in ok); W = []
        level = np.array([r[i][0] for i in ok]); G = np.array([P[i][1] for i in ok], object)
        if name == "дэнжлэх":                                                            # зэргэлдээ дэнжийн түвшний зөрүү
            i, j = sh.STRtree(G).query(G, predicate="dwithin", distance=.5); m = i < j
            for x, y in zip(i[m], j[m]):
                h, line = abs(level[x] - level[y]), sh.intersection(sh.boundary(G[x]), sh.buffer(G[y], .5))
                if h > drop0 and line.length > 3: W.append((h, line))
        else:                                                                            # тавцангийн ирмэг ба газрын зөрүү
            for x, g in enumerate(G):
                xy = sh.get_coordinates(sh.segmentize(sh.boundary(g), 4.)); d = np.abs(elev((xy[1:] + xy[:-1]) / 2) - level[x]); m = d > drop0
                if m.any(): W += [(float(h), sh.linestrings(s)) for h, s in zip(d[m], np.stack([xy[:-1], xy[1:]], 1)[m])]
        L, A = sum(w.length for _, w in W), sum(h * w.length for h, w in W); walls[name] = W; rows.append([name, len(ok), cut, fill, L, A, max((h for h, _ in W), default=0.), cut * R.dig + A * R.wall_x])
    pick = min(range(2), key=lambda k: rows[k][-1]); R.table("earth", "Газар шорооны хувилбар", ["Арга", "Тавцан", "Ухалт, м³", "Дүүргэлт, м³", "Тулах хана, м", "Ханын талбай, м²", "Хамгийн өндөр, м", "Харьцуулах жин", "Сонгосон"], [r + ["✓" if k == pick else ""] for k, r in enumerate(rows)])
    n, _, cut, fill, L, A, h, _ = rows[pick]; W = walls[n]; note = f"«{n}» арга"
    R.kpi("cut", "Барилгын талбайн ухалт", cut, "м³", note); R.kpi("fill", "Барилгын талбайн дүүргэлт", fill, "м³", note); R.kpi("wall", "Тулах хана", L, "м", f"{fmt(drop0)} м-ээс өндөр зөрүүтэй ирмэгт; хамгийн өндөр {fmt(h)} м, {fmt(A)} м²")
    R.qty("cut", "Барилгын талбайн ухалт", cut, "м³"); R.qty("fill", "Барилгын талбайн дүүргэлт", fill, "м³"); R.qty("wall", "Тулах хана", A, "м²", len=float(L))
    R.check("Тулах ханын өндөр", h, "<=", "pr.retaining_height", limit=next(r["ball_max_8_m"] for r in lim("pr.retaining_height")["rows"] if r["type"] == "concrete"), unit="м", note="бетон хана, 8 балл хүртэл")
    s, d = ground(plan.bld.geometry.to_numpy()); top = next(r["slope_max_pct"] for r in lim("pr.slope_build")["rows"] if r["class"] == "limited"); steep = s > top
    R.kpi("steep", "Налуу газарт суурилах барилга", int((d > lim("pr.slope_site_class")["sloping_if_drop_within_building_over_m"]).sum()), "ш", f"барилгын хүрээнд газрын зөрүү {fmt(lim('pr.slope_site_class')['sloping_if_drop_within_building_over_m'])} м-ээс их; хамгийн ихдээ {fmt(d.max())} м")
    R.check("Барилга барихад тохиромжгүй эгц газар дээрх барилга", int(steep.sum()), "<=", "pr.slope_build", limit=0, unit="ш", where=plan.bld.id[steep], total=len(s), note=f"{fmt(top)} %-иас эгц; хамгийн ихдээ {fmt(s.max())} %")
    return gpd.GeoDataFrame({"h": [h for h, _ in W]}, geometry=[w for _, w in W], crs=CRS)


# ── Газар хөдлөл ──
def quake(plan, R):
    b = plan.bld; ub = lim("pr.seismic_ub"); e = ub["edge"]; x, y = b.x.to_numpy(), b.y.to_numpy(); ball = np.where((x >= e["utm48n_e"][0]) & (x <= e["utm48n_e"][1]) & (y >= e["utm48n_n"][0]) & (y <= e["utm48n_n"][1]), e["ball"], ub["ball"])
    t = lim("pr.seismic_height"); frame = next(r for r in t["rows"] if r["system"] == "rc_braced_or_flat_slab_with_core"); most = np.array(frame["storeys_max"])[np.searchsorted(t["cols_ball"], ball)]; s = lim("pr.seismic_school"); fl = b.floors.to_numpy()
    R.kpi("ball", "Газар хөдлөлийн тооцооны балл", int(ub["ball"]), "балл", f"баруун захын зурваст {e['ball']} балл: {int((ball == e['ball']).sum())} барилга (бичил мужлалын зураг)")
    for role, name, n in (("school", "Сургуулийн", s["school_storeys_max"]), ("kinder", "Цэцэрлэгийн", s["kindergarten_storeys_max"])):
        m = (b.role == role).to_numpy()
        if m.any(): R.check(f"{name} давхар", int(fl[m].max()), "<=", "pr.seismic_school", limit=n, unit="давхар", where=b.id[m & (fl > n)], total=int(m.sum()))
    R.check("Орон сууцны давхар, тухайн баллд", int((fl - most).max() + most[(fl - most).argmax()]), "<=", "pr.seismic_height", limit=int(most[(fl - most).argmax()]), unit="давхар", where=b.id[fl > most], total=len(b), note=f"бүтээц: {frame['name']}")
    fall = sh.union_all(sh.buffer(np.r_[b.geometry.to_numpy(), plan.kept.geometry.to_numpy()], np.r_[b.h.to_numpy(), plan.kept.floors.fillna(1).to_numpy(float) * 3] / 2)); park = sh.union_all(plan.green.geometry[plan.green.role.isin(["park", "court", "yard"])].to_numpy())
    free = sh.area(sh.difference(park, fall)); R.kpi("assembly", "Газар хөдлөхөд цугларах задгай газар", free / plan.pop, "м²/хүн", "барилгын өндрийн хагасаас хол ногоон талбай, хашаа; нормд тоо байхгүй")
    line = plan.streets.geometry.to_numpy(); shut = sh.length(sh.intersection(line, fall)); long = sh.length(line); m = shut > .5 * long
    R.kpi("blocked", "Нуранги хүрч болзошгүй шинэ гудамж", float(shut.sum() / long.sum() * 100), "%", f"тэнхлэг нь барилгын өндрийн хагаст ойр; {int(m.sum())} гудамжны талаас илүү нь")


def coefs():
    f, y = ({r["surface"]: float(np.mean(r["psi"])) for r in lim(k)["rows"]} for k in ("pr.runoff_coef", "pr.runoff_annual"))
    return {"flow": {"hard": f["roof_asphalt"], "gravel": f["gravel_no_binder"], "soil": f["graded_soil"], "lawn": f["lawn"]}, "volume": {"hard": y["roof_asphalt"], "gravel": y["stone_gravel_paved_road"], "soil": y["unpaved_quarter_small_garden"], "lawn": y["lawn"]}}


SCOPE, KEEP = {"need": "зөвхөн хэрэгтэй хэсэгт", "all": "бүх гудамжинд"}, {"none": "саатуулахгүй", "outlet": "гаргалгааны өмнө далд сав", "court": "хашаанд ил сан"}


def build(plan, scope="auto", keep="auto", period=0., paved=.5, depth=.3, soil="элсэнцэр, жижиг ширхэгтэй элс"):
    R = Report(plan, "prep", "Инженерийн бэлтгэл, борооны ус", {"scope": scope, "keep": keep, "period": period, "paved": paved, "depth": depth}); net = plan.net
    P = lim("pr.rain_period")["ub_q20_lt_60"]; P = (float(P["local"]["unfavourable"][1]), float(period or P["main"]["unfavourable"][1])); f, frost = lim("pr.storm_depth"), lim("tn.frost")[soil]; mm = float(np.mean(lim("pr.first_flush_depth")))
    over = {bool(r["dn_max_mm"]): r["m"] for r in f["above_frost_m"]}; crown = lambda D: max(frost - over[D <= 500] - D / 1000, f["cover_min_m"]); t = (float(lim("pr.inlet_time")["with_quarter_network_min"][1]), float(lim("pr.inlet_time")["no_quarter_network_min"][1]))
    width = R.assume("width", "Замын захаар урсах усны зөвшөөрөх өргөн", 2., "м", "нэг эгнээ чөлөөтэй үлдэнэ; нормд тоо байхгүй"); small = R.assume("small", "Ил урсгаж болох урсгал", 5., "л/с", "үүнээс их ус тогтох, зурваст цутгах цэгт битүү шугам тавина")
    R.assume("paved", "Хашааны хатуу хучилттай хэсэг", paved * 100, "%", "үлдсэн нь зүлэг, мод"); R.assume("court", "Хашааны ил сангийн гүн", depth, "м", "хүүхдэд аюулгүй, 3 хоногийн дотор хоосорно"); R.assume("soil", "Хөрсний хөлдөлтийн гүн", frost, "м", f"«{soil}»; геологийн дүгнэлтээр солино")
    R.step, R.dig, R.wall_x = R.assume("step", "Тулах хана шаардах түвшний зөрүү", 1., "м", "түүнээс бага бол налуу хажуугаар"), 1., R.assume("wall_x", "1 м² тулах ханыг ухалттай тэнцүүлэх жин", 25., "м³", "хоёр аргыг харьцуулахад л хэрэглэв")
    S = surfaces(plan, coefs(), paved); X = {"t": t, "period": P, "width": width, "first": 10 * mm, "spare": 1 + np.mean(lim("pr.storage")["reserve_pct"]) / 100, "small": small, "crown": crown, "held": lambda A: A["tree"].flow(A["got"][:, 4])[A["out"]]}
    rows, g, W, pond, V = storm(plan, R, S, X, scope, keep, depth); A = min(rows, key=lambda A: A["index"]); Z, tr, out = A["Z"], A["tree"], A["out"]; n = tr.nodes; e = tr.e[n]; L = g.len[e]
    R.table("options", "Борооны усны хувилбар", ["Хамрах хүрээ", "Ус саатуулах арга", "Гаргалгаа", "Шугам, км", "Хамгийн том голч, мм", "Далд сав, м³", "Ил сан, м³", "Гаргалгаа дахь урсгал, л/с", "Барилгажихаас өмнө, л/с", "Харьцуулах жин", "Сонгосон"],
            [[SCOPE[a["scope"]], KEEP[a["keep"]], len(a["out"]), a["Z"]["km"], int(a["Z"]["dn"].max()), a["tank"].sum(), a["pond"], a["after"].sum(), a["before"].sum(), a["index"], "✓" if a is A else ""] for a in sorted(rows, key=lambda a: a["index"])])
    total, before = S["new"] @ np.ones(len(S["new"])) * .0025, S["now"] @ np.ones(len(S["now"])) * .0025
    dn, dep = Z["dn"][n], Z["depth"][n]; rate = lambda k: np.divide(Z[k][n], 1)
    R.kpi("rain", "Тооцооны бороо, 20 минут", rain(1., 20., P[0]), "л/с·га", f"гудамжны сүлжээнд {fmt(P[0])} жил, гол замд {fmt(P[1])} жилд нэг"); R.kpi("storm_km", "Борооны усны шугам", Z["km"], "км", f"{SCOPE[A['scope']]}; хамгийн том голч {int(dn.max())} мм")
    R.kpi("storm_q", "Гаргалгаа дахь нийт урсгал", A["after"].sum(), "л/с", f"барилгажихаас өмнө {fmt(A['before'].sum())} л/с; {len(out)} гаргалгаа"); R.kpi("treat", "Нэг бороонд цэвэрлэх ус", A["treat"].sum(), "м³", f"хоногийн {fmt(mm)} мм бороо")
    if A["pond"]: R.kpi("pond", "Хашааны ил сан", A["pond"], "м³", f"{int((V > 0).sum())} хашаанд, {fmt(depth)} м гүн")
    if A["tank"].sum(): R.kpi("tank", "Гаргалгааны өмнөх далд сав", A["tank"].sum(), "м³", "нөөцтэй нь")
    R.kpi("storm_depth", "Борооны шугамын хамгийн их гүн", dep.max(), "м")
    R.check("Борооны шугамын хамгийн бага голч", int(dn.min()), ">=", "pr.storm_min_dn", limit=lim("pr.storm_min_dn")["street_mm"], unit="мм"); R.check("Борооны шугамын хамгийн их хурд", float(Z["v"][n].max()), "<=", "pr.storm_v_max", unit="м/с")
    cover = dep - dn / 1000; R.check("Борооны шугамын дээрх хучилт", float(cover.min()), ">=", "pr.storm_depth", limit=f["cover_min_m"], unit="м"); R.check("Барилгажихаас өмнөхөөс нэмэгдсэн борооны урсгал", max(0., float((A["after"] / np.maximum(A["before"], 1e-9)).max() - 1) * 100), "<=", limit=0., unit="%", note="нормд тоо байхгүй; доод талын хорооллыг хамгаалах зорилт")
    pipes = gpd.GeoDataFrame({"dn": dn, "q": Z["q"][n], "slope": Z["slope"][n], "v": Z["v"][n], "depth": dep, "len": L, "new": g.new[e], "flood": g.flood[e], "geometry": sh.linestrings(np.stack([net.xy[n], net.xy[tr.parent[n]]], 1))}, geometry="geometry", crs=CRS)
    sp = lim("pr.inlet_spacing")["rows"]; gap = np.array([next(r["spacing_max_m"] for r in sp if r["slope_max_permille"] is None or s * 1000 <= r["slope_max_permille"]) for s in Z["slope"][n]], float); run = np.zeros(net.n)
    spot = []                                                                            # гаргалгаанаас дээш хэмжсэн зайгаар хүлээн авах худаг
    for c in tr.order:
        p = tr.parent[c]
        if p >= 0: run[c] = run[p] + g.len[tr.e[c]]
    m = run[n] // gap != run[tr.parent[n]] // gap; spot = np.unique(np.r_[n[m], [c for c in n if not tr.kids[c]]]).astype(int)
    hole = lim("pr.manhole_spacing")["rows"]; wells = int(np.ceil(sum(l / float(np.min(next(r["spacing_m"] for r in hole if r["dn_max_mm"] is None or d <= r["dn_max_mm"]))) for d, l in zip(dn, L)))) + len(out)
    for d in np.unique(dn): R.qty(f"storm_dn{d}", f"Борооны шугам {d} мм", float(L[dn == d].sum()), "м", new=float(L[(dn == d) & g.new[e]].sum()))
    R.qty("inlet", "Борооны ус хүлээн авах худаг", 2 * len(spot), "ш"); R.qty("storm_manhole", "Борооны шугамын үзлэгийн худаг", wells, "ш"); R.qty("storm_tank", "Борооны усны далд сав, цэвэрлэгээтэй", A["tank"].sum(), "м³"); R.qty("storm_pond", "Хашааны ил сан", A["pond"], "м³")
    R.layer("storm", pipes); R.layer("storm_out", gpd.GeoDataFrame({"q": A["after"], "before": A["before"], "v": A["tank"]}, geometry=sh.points(net.xy[out]), crs=CRS)); R.layer("inlet", gpd.GeoDataFrame({"no": np.arange(1, len(spot) + 1)}, geometry=sh.points(net.xy[spot]), crs=CRS))
    if A["pond"]:
        m = V > 0; R.layer("retention", gpd.GeoDataFrame({"lot": plan.lots.lot.to_numpy()[m], "v": V[m]}, geometry=np.asarray(pond, object)[m], crs=CRS))
    C = culverts(plan, R, S); R.layer("culvert", C); wet = sh.intersects(plan.bld.geometry.to_numpy(), plan.flood)
    R.check("Үерийн зурваст орсон шинэ барилга", int(wet.sum()), "<=", "pr.flood_no_build", limit=0, unit="ш", where=plan.bld.id[wet], total=len(wet)); R.layer("wall", earth(plan, R)); quake(plan, R)
    R.world("Нэг цагийн бороо, 100 жилд нэг", rain(1., 60., 100.) * .36, "мм", "b.prep.ub_flash", "1 цагийн бороо", "Нормын томьёогоор гарсан бороог Улаанбаатарын станцын хэмжилтээр бодсонтой харьцуулав")
    k = {q["key"]: q["value"] for q in R.d["kpi"]}
    R.say(f"Борооны усанд {fmt(Z['km'])} км битүү шугам, {len(out)} гаргалгаа төлөвлөв. «{KEEP[A["keep"]].capitalize()}» хувилбар хамгийн хямд гарч, гаргалгааны урсгал {fmt(A['before'].sum())}-аас {fmt(A['after'].sum())} л/с болно.")
    if len(C): R.say(f"Гудамж {len(C)} газар жалга огтолно. Хамгийн их үерийн урсгал {fmt(k['flood_q'])} м³/с, ус зүйн судалгаагаар баталгаажуулна.")
    R.say(f"Барилгын талбайг {fmt(k['cut'])} м³ ухаж, {fmt(k['fill'])} м³ дүүргэнэ. {fmt(k['wall'])} м тулах хана хэрэгтэй, {k['steep']} барилга налуу газрын суурьтай байна.")
    R.ask("Борооны усны гаргалгаануудыг үерийн зурвас, сувагт холбох зөвшөөрөл, усны чанарын шаардлага юу вэ?", "гидрогеологи, усны асуудал эрхэлсэн байгууллага", "цэвэрлэхгүй борооны усыг гол, горхинд нийлүүлэхийг норм хориглодог (БНбД 40-01-14, 4.9)")
    R.ask("Инженер-геологийн судалгааг хийлгэх үү (хөрсний төрөл, гүний ус, мөнх цэвдэг, тогтворжилт)?", "захиалагч", "хөлдөлтийн гүн, суурь, тулах хана, шугамын гүн бүгд үүнээс хамаарна")
    return R


OPTIONS = [("scope", "auto", "борооны шугам: need (зөвхөн хэрэгтэй хэсэгт), all (бүх гудамжинд), auto (харьцуулж сонгоно)"), ("keep", "auto", "ус саатуулах: none, outlet (далд сав), court (хашааны сан), auto"),
           ("period", 0., "гол замын борооны давтамж, жил (0 = норм)"), ("paved", .5, "хашааны хатуу хучилттай хувь (0–1)"), ("depth", .3, "хашааны ил сангийн гүн, м"), ("soil", "элсэнцэр, жижиг ширхэгтэй элс", "хөрсний төрөл (хөлдөлтийн гүн)")]

if __name__ == "__main__":
    main("prep", __doc__, build, OPTIONS)
