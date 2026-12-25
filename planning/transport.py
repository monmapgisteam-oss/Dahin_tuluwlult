"""Авто зам, явган зам, зогсоол: огтлол → дагуу налуу → мухар гудамж, уулзвар → галын машины зам → автобус → явган зам, шат, гарц → зогсоол → сүлжээ.

  python -B planning/transport.py --plan soft --site A [--extra 2] [--rate 150] [--yard 0.15] [--gain 300]

Тооцооны дараалал
  1. Огтлол: шинэ гудамжны төрөл бүрийг нормын зэрэглэлд хамааруулж, зорчих хэсэг, явган зам, тусгаарлах зурвас, зогсоолын эгнээг төлөвлөсөн өргөнд багтаана.
  2. Дагуу налуу: газрын налууг 30 м цонхоор хэмжинэ. Шинэ гудамжид налууг хязгаарт багтаах хамгийн бага гүнтэй ухалт, далангийн профиль бодно;
     одоогийн замтай нийлэх цэгийн өндөр хөдлөхгүй. Одоогийн зам хэвээр тул зөвхөн хэтэрсэн хэсгийг нь тоолно.
  3. Мухар гудамж: урт, үзүүрт нь чөлөөт газарт эргэх талбай. Уулзвар: хоорондын зай, өнцөг.
  4. Галын машин: шинэ барилга бүрийн ханаас зам хүртэлх зай, хүрэх талын тоо; дутуу бол чөлөөт газраар хамгийн богино дөхөх зам.
  5. Автобус: явган замаар хэмжсэн буудлын хамралт, нэмэх буудлыг хамгийн олон хүн нэмэгдэх цэгт нэг нэгээр нь тавина.
  6. Одоогийн замын явган замгүй тал: сургууль, цэцэрлэг, буудал орох замаар эрэмбэлнэ. Явган замын хязгаараас эгц хэсэгт шат. Явган хүний гарц.
  7. Зогсоол: хэрэгцээ → гудамжинд, хашаанд багтах тоо → үлдсэнийг барилгын доор. Хэрэгцээний түвшин бүрээр хувилбар.
Зорчих хэсгийн өргөн, явган замын бүртгэл ихэнх одоогийн гудамжид байхгүй: зураглалд алга гэдэг нь газар дээр байхгүй гэсэн баталгаа биш.
"""
import json, math
from types import SimpleNamespace

import geopandas as gpd, numpy as np, pandas as pd, shapely as sh
from rasterio import features
from rasterio.transform import from_origin
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from shapely.ops import substring

from lib import CRS, ROOT, Report, csr_matrix, ctx, elev, fmt, lim, main, read

NORM = {"perimeter": "territory_main", "collector": "housing", "local": "housing", "inner": "housing", "link": "housing", "access": "housing"}
OLD = {"trunk": "main_1", "primary": "main_2", "secondary": "secondary_1", "tertiary": "secondary_1"}
LABEL = {"perimeter": "хүрээний гудамж", "collector": "цуглуулах гудамж", "local": "орон нутгийн гудамж", "inner": "хороолол доторх гудамж", "link": "холбоос гудамж", "access": "нэвтрэх гудамж",
         "arterial": "одоогийн гол, туслах зам", "service": "одоогийн үйлчилгээний зам"}
WINDOW = 30.                                         # налуу хэмжих цонх, м: өндрийн 5 м загварын шуугианыг дарна
CELL = 2.                                            # дөхөх замын тор, м

OPTIONS = [("extra", 0., "уулын нөхцөлд дагуу налуугийн хязгаарт нэмэх, % (норм 2 хүртэл зөвшөөрнө)"),
           ("rate", 0., "машины тоо, 1000 хүнд (0 = нормын дундаж)"),
           ("yard", .15, "орон сууцны талбайн хэдэн хувийг ил зогсоолд өгч болох (0–1)"),
           ("gain", 300, "шинэ буудал тавих доод босго: шинээр хамрагдах хүн"),
           ("gap", 25., "явган замгүй хэсэг гэж тоолох хамгийн бага урт, м")]


# ── Сүлжээ, геометр ──
def chains(net, e, key):
    """Ижил key-тэй залгаа ирмэгүүдийг уулзвар хоорондын хэсэг болгоно → (ирмэг бүрийн хэсэг, хэсгийн шугам, хэсгийн эхний ирмэг)"""
    k = np.tile(np.arange(len(e)), 2); code = np.r_[net.a[e], net.b[e]] * 1000 + key[k]
    o = np.argsort(code, kind="stable"); code, k = code[o], k[o]
    _, inv, cnt = np.unique(code, return_inverse=True, return_counts=True)
    m = (code[1:] == code[:-1]) & (cnt[inv[1:]] == 2)
    lab = connected_components(csr_matrix((np.ones(m.sum()), (k[:-1][m], k[1:][m])), shape=(len(e), len(e))), directed=False)[1]
    o = np.argsort(lab, kind="stable"); part = np.split(o, np.flatnonzero(np.diff(lab[o])) + 1)
    seg = sh.linestrings(np.stack([net.xy[net.a[e]], net.xy[net.b[e]]], 1))
    return lab, np.array([sh.line_merge(sh.multilinestrings(seg[i])) for i in part], object), np.array([i[0] for i in part])


def slope(lines, i, s):
    """lines[i] шугамын s зайд дагуу налуу: WINDOW цонхон дахь 7 өндрийн шугаман регресс, харьцаагаар"""
    L = sh.length(lines)[i]; w = np.minimum(WINDOW, L); a = np.clip(s - w / 2, 0, L - w); u = np.linspace(0, 1, 7)
    z = elev(sh.get_coordinates(sh.line_interpolate_point(lines[i][:, None], a[:, None] + w[:, None] * u).ravel())).reshape(-1, 7)
    return z @ (u - .5) / ((u - .5) ** 2).sum() / w


def cut(geoms, polys):
    """Геометр бүрээс түүнтэй огтлолцох полигонуудыг хасна"""
    i, j = sh.STRtree(polys).query(geoms, predicate="intersects"); out = np.array(geoms, object)
    for k in np.unique(i):
        out[k] = sh.difference(out[k], sh.union_all(polys[j[i == k]]))
    return out


def existing(plan):
    """Хил доторх одоогийн зам: hw, cls, name, len, lane — зорчих хэсгийн өргөн, lanes — эгнээ (албан хэмжилттэй бол, үгүй бол хоосон). → хүснэгт, ирмэг, ирмэг бүрийн мөр"""
    net, r = plan.net, plan.roads[plan.roads.cls != "walk"]
    e = np.flatnonzero(~net.new & net.inside); sid = net.sid[e]
    lab, g, first = chains(net, e, r.hw.astype("category").cat.codes.to_numpy()[sid])
    E = gpd.GeoDataFrame(r.iloc[sid[first]][["hw", "cls", "name"]].reset_index(drop=True), geometry=g, crs=CRS)
    E["no"], E["len"] = [f"З{i + 1:03d}" for i in range(len(E))], E.length
    E["lane"], E["lanes"] = E.hw.map(plan.par["roadWidth"]).fillna(plan.par["scenario"]["land"]["serviceRoadM"]).astype(float), np.nan
    ax = ctx("road_axis")
    if ax is not None:
        i, j = sh.STRtree(ax.geometry.to_numpy()).query_nearest(sh.line_interpolate_point(g, .5, normalized=True), max_distance=10, all_matches=False)
        E.loc[i, ["lane", "lanes"]] = ax[["width", "lanes"]].to_numpy(float)[j]
    E["norm"] = E.hw.map(OLD).fillna("housing")
    return E, e, lab


# ── 1. Хөндлөн огтлол ──
def sections(T):
    """Төрөл бүрд: хоёр урсгал, явган зам, тусгаарлах зурвас заавал; зогсоолын эгнээг багтах тоогоор нь. S-д lane, park, need, walks, strip багана нэмнэ."""
    S, R, C = T.S, T.R, T.C; strip, rows, pick = lim("tr.street_green_strip")["road_sidewalk_m"], [], {}
    for c, g in S.groupby("cls", sort=False):
        k, W = C[NORM[c]], float(g.width.iloc[0]); walks = 1 if c == "access" else 2
        base = walks * (k["sidewalk_m"] + strip); two, one = 2 * k["lane_m"], max(k["lane_m"], R.fire_w)
        opt = [("хоёр урсгал, хоёр талдаа зогсоолтой", two, 2), ("хоёр урсгал, нэг талдаа зогсоолтой", two, 1), ("хоёр урсгал, зогсоолгүй", two, 0), ("нэг урсгал, нэг талдаа зогсоолтой", one, 1)]
        need = [lane + p * R.stall_w + base for _, lane, p in opt]
        best = next((i for i in range(3) if need[i] <= W + 1e-6), 2); pick[c] = {"lane": opt[best][1], "park": opt[best][2], "need": need[2], "walks": walks, "strip": strip + max(0., W - need[best]) / walks}
        for i, (name, lane, p) in enumerate(opt):
            rows.append([LABEL[c], k["name"], W, name, lane, p * R.stall_w, walks * k["sidewalk_m"], walks * strip, need[i], W - need[i], "✓" if i == best else ""])
    for c in ("lane", "park", "need", "walks", "strip"):
        S[c] = [pick[k][c] for k in S.cls]
    R.table("sections", "Шинэ гудамжны хөндлөн огтлол", ["Гудамж", "Нормын зэрэглэл", "Төлөвлөсөн өргөн, м", "Хувилбар", "Зорчих хэсэг, м", "Зогсоол, м", "Явган зам, м", "Тусгаарлах зурвас, м", "Хэрэгтэй өргөн, м",
                                                             "Илүү (дутуу), м", "Сонгосон"], rows)
    short = S.need - S.width; bad = short > 1e-6
    R.check("Гудамжны зурваст дутах өргөн (хоёр урсгал, явган зам, тусгаарлах зурвас)", max(0., short.max()), "<=", "tr.classes", limit=0., unit="м", where=S.no[bad], total=len(S),
            note="; ".join(f"{LABEL[c]}: {fmt(g.width.iloc[0])} м, хэрэгтэй нь {fmt(g.need.iloc[0])} м" for c, g in S[bad].groupby("cls")))


# ── 2. Дагуу налуу ──
def smooth(xy, r=7.5):
    """Газрын өндөр, r радиуст дундажилсан"""
    a = np.arange(8) * math.pi / 4; o = np.c_[np.cos(a), np.sin(a)] * r; o = np.r_[[[0., 0.]], o, o / 2]
    return elev((xy[:, None] + o).reshape(-1, 2)).reshape(len(xy), -1).mean(1)


def envelope(G, val, src):
    """min(val[u] + D(u, v)), u ∈ src: нэмэлт зангилаанаас бүх эхэд val жинтэй ирмэг тавьсан богино зам"""
    n, lo, A = G.shape[0], val[src].min() - 1, G.tocoo()
    H = csr_matrix((np.r_[A.data, val[src] - lo], (np.r_[A.row, np.full(len(src), n)], np.r_[A.col, src])), shape=(n + 1, n + 1))
    return dijkstra(H, indices=n)[:n] + lo


def regrade(net, limit):
    """Шинэ гудамжны төслийн өндөр. Налуу ≤ limit байх нь «хоёр цэгийн өндрийн зөрүү ≤ хязгаар × замын урт» гэсэнтэй адил тул газрын өндрийн дээд, доод
    бүрхүүлийн дундаж нь хамгийн бага гүнтэй шийдэл. Одоогийн замтай нийлэх өндөр тогтмол; хоёр тогтмол цэгийн хооронд багтахгүй бол тэр замын налууг
    0.25 %-иар нэмсээр боломжит хамгийн бага налууг олно. → ирмэг, түүний хоёр үзүүр, зангилааны өөрчлөлт (м), ирмэгийн төслийн налуу"""
    e = np.flatnonzero(net.new); nodes, ix = np.unique(np.r_[net.a[e], net.b[e]], return_inverse=True); a, b = ix[:len(e)], ix[len(e):]; n = len(nodes)
    z, g, old = smooth(net.xy[nodes]), limit[e].copy(), np.zeros(net.n, bool)
    old[np.r_[net.a[~net.new], net.b[~net.new]]] = True; fix = np.flatnonzero(old[nodes])
    graph = lambda w: csr_matrix((np.r_[w, w], (np.r_[a, b], np.r_[b, a])), shape=(n, n))
    for _ in range(400):
        G = graph(g * net.len[e]); up, low = envelope(G, z, fix), -envelope(G, -z, fix)
        gap = np.where(np.isfinite(up), low - up, -1.); bad = (gap[a] > 1e-6) & (gap[b] > 1e-6)
        if not bad.any():
            break
        comp = connected_components(csr_matrix((np.ones(bad.sum()), (a[bad], b[bad])), shape=(n, n)), directed=False)[1]; top = np.zeros(n); np.maximum.at(top, comp, gap)
        g[bad & (np.minimum(gap[a], gap[b]) > .98 * top[comp[a]])] += .0025                 # зөвхөн хамгийн хэцүү зам
    every = np.arange(n); d = np.clip((envelope(G, z, every) - envelope(G, -z, every)) / 2, low, up); d[fix] = z[fix]
    return e, a, b, d - z, np.abs(d[a] - d[b]) / net.len[e]


def slopes(T, extra):
    """T.slope — ирмэг бүрийн дагуу налуу, % (шинэ гудамжинд төслийн, одоогийн замд газрын). S, E-д slope, slope_max, ok нэмнэ."""
    net, S, E, R, C = T.net, T.S, T.E, T.R, T.C; new = np.flatnonzero(net.new); mid = sh.points((net.xy[net.a] + net.xy[net.b]) / 2)
    nat = np.zeros(len(net.len))                                                         # газрын налуу
    for e, i, lines in ((new, net.sid[new], S.geometry.to_numpy()), (T.old, T.lab, E.geometry.to_numpy())):
        nat[e] = np.abs(slope(lines, i, sh.line_locate_point(lines[i], mid[e]))) * 100
    base, E["slope_max"] = np.array([C[k]["slope_max_pct"] for k in S.norm]), [C[k]["slope_max_pct"] for k in E.norm]
    alts, W, top = {}, S.width.to_numpy(), lambda i, v, n: np.maximum.reduceat(v[np.argsort(i, kind="stable")], np.r_[0, np.cumsum(np.bincount(i, minlength=n))[:-1]])
    for x in sorted({0., 1., 2., extra}):
        e, a, b, dz, g = regrade(net, np.where(net.new, (base[np.where(net.new, net.sid, 0)] + x) / 100, 0.)); i, L = net.sid[e], net.len[e]
        vol = lambda f: np.bincount(i, (f(dz[a]) + f(dz[b])) / 2 * L * W[i], len(S))
        alts[x] = {"slope": top(i, g * 100, len(S)), "depth": top(i, np.maximum(np.abs(dz[a]), np.abs(dz[b])), len(S)), "cut": vol(lambda v: np.maximum(0, -v)), "fill": vol(lambda v: np.maximum(0, v)), "g": g * 100}
    R.table("grading", "Дагуу налууг засах хувилбар", ["Хязгаарт нэмсэн, %", "Энэ хязгаараас хэтэрсэн гудамж", "Хамгийн их налуу, %", "Хамгийн гүн ухалт, далан, м", f"{fmt(R.deep)} м-ээс гүн гудамж", "Ухалт, м³", "Далан, м³", "Сонгосон"],
            [[x, int((t["slope"] > base + x + .05).sum()), t["slope"].max(), t["depth"].max(), int((t["depth"] > R.deep).sum()), t["cut"].sum(), t["fill"].sum(), "✓" if x == extra else ""] for x, t in alts.items()])
    t = alts[extra]; S["slope_nat"], S["slope_max"] = top(net.sid[new], nat[new], len(S)), base + extra
    for k in ("slope", "depth", "cut", "fill"): S[k] = t[k]
    T.slope = nat.copy(); T.slope[e] = t["g"]; T.alts = alts; S["ok"] = S.slope <= S.slope_max + .05
    how = np.select([~S.ok, S.depth > R.deep, S.slope_nat > S.slope_max], ["ухалт, далангаар хүрэхгүй: чиглэлийг өөрчлөх, эсвэл явган шат болгох", "гүн ухалт, далан: тулгуур хана", "ухалт, далан"], "засвар бага")
    w = S.assign(how=how)[(S.slope_nat > S.slope_max) | ~S.ok].sort_values(["ok", "slope", "depth"], ascending=[True, False, False])
    R.table("steep", "Хязгаараас эгц газраар гарсан шинэ гудамж", ["Дугаар", "Гудамж", "Урт, м", "Газрын налуу, %", "Хязгаар, %", "Засварын дараах налуу, %", "Хамгийн гүн, м", "Ухалт, м³", "Далан, м³", "Арга"],
            [[r.no, LABEL[r.cls], r.len, r.slope_nat, r.slope_max, r.slope, r.depth, r.cut, r.fill, r.how] for r in w.itertuples()])
    for k, s in S.groupby("norm", sort=False):
        R.check(f"Шинэ гудамжны дагуу налуу, засварын дараа: {C[k]['name']}", s.slope.max(), "<=", "tr.classes", limit=C[k]["slope_max_pct"] + extra, unit="%", where=s.no[~s.ok], total=len(s))
    E["slope"], E["steep"] = top(T.lab, nat[T.old], len(E)), np.bincount(T.lab, net.len[T.old] * (nat[T.old] > E.slope_max.to_numpy()[T.lab]), len(E)); E["ok"] = E.steep == 0; m = E.cls != "service"
    R.kpi("slope_new", "Газрын налуу нь хязгаараас эгц шинэ гудамж", int((S.slope_nat > S.slope_max).sum()), "ш", f"{len(S)} гудамжнаас; засварын дараа {int((~S.ok).sum())} үлдэнэ")
    R.kpi("slope_depth", "Гудамжны хамгийн гүн ухалт, далан", S.depth.max(), "м", f"{int((S.depth > R.deep).sum())} гудамжинд {fmt(R.deep)} м-ээс гүн")
    R.kpi("slope_old", "Хязгаараас эгц одоогийн зам", E.steep[m].sum() / 1000, "км", f"{fmt(E.len[m].sum() / 1000)} км-ээс; одоогийн зам хэвээр тул засвар тооцоогүй")
    R.qty("street_cut", "Гудамжны ухалт", S.cut.sum(), "м³"); R.qty("street_fill", "Гудамжны далан", S.fill.sum(), "м³")


# ── 3. Мухар гудамж, уулзвар ──
def deadends(T):
    """Мухар төгсгөл бүрээс эхний уулзвар хүртэл. Шинэ гудамж, эсвэл шинэ барилгад үйлчлэх одоогийн гудамжийг л авна. → [(зангилаанууд үзүүрээс, ирмэгүүд)]"""
    net = T.net; k = np.tile(np.arange(len(net.a)), 2); v = np.r_[net.a, net.b]; o = np.argsort(v, kind="stable"); k = k[o]; at = np.searchsorted(v[o], np.arange(net.n + 1)); deg = np.diff(at)
    tips, out = np.flatnonzero((deg == 1) & (sh.distance(T.plan.boundary.buffer(300).boundary, sh.points(net.xy)) > 8)), []
    for t in tips:                                                                       # 300 м-ийн зааг дээр таслагдсан зам мухар биш
        path, es = [t], []
        while deg[path[-1]] == 2 or not es:
            e = next(x for x in k[at[path[-1]]:at[path[-1] + 1]] if x not in es[-1:]); es.append(e)
            path.append(net.b[e] if net.a[e] == path[-1] else net.a[e])
        if net.len[es].sum() > 5 and (net.new[es].any() or T.served[path[:-1]].any()):
            out.append((np.array(path), np.array(es)))
    return out


def turnarounds(T, dead):
    """Мухар бүрт эргэх талбай: гудамжны дагуу үзүүрээс ухарч, хажуу тийш зөөж, чөлөөт газарт бүтэн багтах хамгийн ойр байрлал. → талбай (эсвэл None)"""
    t = lim("tr.turnaround"); size, back = t["square_m"], 45.
    m, side = [x.ravel() for x in np.meshgrid(np.arange(-size / 2, back, 2.), np.arange(-7, 8) * 1.5, indexing="ij")]; order = np.argsort(np.abs(m) + .6 * np.abs(side), kind="stable"); m, side = m[order], side[order]
    A, B, used, out = sh.STRtree(T.land), sh.STRtree(np.r_[sh.buffer(T.walls, t["wall_gap_m"]), [T.plan.flood]]), [], []
    for path, es in dead:
        line = sh.linestrings(T.net.xy[path]); L = line.length; s = np.clip(m, 0, L); at = lambda q: sh.get_coordinates(sh.line_interpolate_point(line, np.clip(q, 0, L)))
        u = at(s - 3) - at(s + 3); u /= np.linalg.norm(u, axis=1, keepdims=True); v = np.c_[-u[:, 1], u[:, 0]]; c = at(s) + u * np.maximum(0, -m)[:, None] + v * side[:, None]; h = size / 2
        sq = sh.polygons(np.stack([c + u * h + v * h, c - u * h + v * h, c - u * h - v * h, c + u * h - v * h], 1))
        ok = (m < L - h) & (np.abs(side) <= h + T.lane[es[0]] / 2); ok[np.unique(B.query(sq, predicate="intersects")[0])] = False
        if used: ok &= ~sh.intersects(sh.union_all(used), sq)
        got = next((q for q in sq[ok] if q.difference(sh.union_all(T.land[A.query(q, predicate="intersects")])).area < .5), None)
        out.append(got); used += [got] if got is not None else []
    return out


def junctions(net, reach=8., look=12.):
    """Уулзвар: reach-ээс ойр зангилаанууд нэг уулзвар, салаа бүрийн чиглэлийг look м-ийн зайд хэмжинэ (богино ирмэгийн чиглэл найдваргүй).
    → node, arms — салаа, angle — хамгийн хурц өнцөг, gap — дараагийн уулзвар хүртэл, new — шинэ гудамж оролцсон"""
    e = np.arange(len(net.len)); lab, line, _ = chains(net, e, 0 * e); L = sh.length(line); new = np.bincount(lab, net.new) > 0
    p = np.stack([net.nearest(sh.get_coordinates(sh.get_point(line, k)))[0] for k in (0, -1)], 1); deg = np.bincount(p.ravel(), minlength=net.n)
    short = (L < reach) & (deg[p] > 2).all(1); grp = connected_components(csr_matrix((np.ones(short.sum()), p[short].T), shape=(net.n, net.n)), directed=False)[1]
    k = np.flatnonzero(~short); g, d = grp[p[k]], np.minimum(look, L[k] / 2); node = np.zeros(net.n, int); node[grp[p[k].ravel()]] = p[k].ravel()
    u = np.r_[[sh.get_coordinates(sh.line_interpolate_point(line[k], q)) - net.xy[p[k, i]] for i, q in ((0, d), (1, L[k] - d))]].reshape(-1, 2)
    c, th = g.T.ravel(), np.degrees(np.arctan2(u[:, 1], u[:, 0])); o = np.lexsort((th, c)); c, th = c[o], th[o]; s = np.flatnonzero(np.r_[True, c[1:] != c[:-1]]); end = np.r_[s[1:], len(c)] - 1
    turn = np.r_[th[1:], 0.]; turn[end] = th[s] + 360
    J = pd.DataFrame({"grp": c[s], "node": node[c[s]], "arms": end - s + 1, "angle": np.minimum.reduceat(turn - th, s), "new": np.logical_or.reduceat(np.tile(new[k], 2)[o], s)})
    big = np.zeros(net.n, bool); big[J.grp[J.arms > 2]] = True; both = big[g].all(1) & (g[:, 0] != g[:, 1]); gap = np.full(net.n, np.inf); np.minimum.at(gap, g[both].T.ravel(), np.tile(L[k][both], 2))
    return J.assign(gap=gap[J.grp])[J.arms > 2].reset_index(drop=True)


# ── 4. Галын машин, дөхөх зам ──
def facades(geoms):
    """Барилгын тэгш өнцөгт хүрээний дөрвөн тал → эхлэл, вектор, урт, гадагш чиглэсэн нэгж вектор, тууш тал эсэх"""
    c = sh.get_coordinates(sh.oriented_envelope(geoms)).reshape(len(geoms), 5, 2)
    cw = (c[:, :-1, 0] * c[:, 1:, 1] - c[:, 1:, 0] * c[:, :-1, 1]).sum(1) < 0; c[cw] = c[cw][:, ::-1]
    p, v = c[:, :-1], np.diff(c, axis=1); L = np.linalg.norm(v, axis=2)
    return p, v, L, np.stack([v[..., 1], -v[..., 0]], -1) / L[..., None], L >= L.max(1, keepdims=True) - .5


def sight(p, v, out, walls, lanes, far):
    """Тал бүрийн 5 цэгээс ханад перпендикуляр зам хүртэлх зай, м. Замын өмнө барилга тааралдвал, эсвэл far-аас хол бол ∞. → (барилга, тал, цэг)"""
    q = (p[..., None, :] + v[..., None, :] * np.array([.1, .3, .5, .7, .9])[:, None] + out[..., None, :] * .1).reshape(-1, 2); ray = sh.linestrings(np.stack([q, q + np.repeat(out.reshape(-1, 2), 5, 0) * far], 1))

    def first(geoms):
        d = np.full(len(q), np.inf); i, j = sh.STRtree(geoms).query(ray, predicate="intersects"); np.minimum.at(d, i, sh.distance(sh.points(q[i]), sh.intersection(ray[i], geoms[j]))); return d
    a = first(lanes); return np.where(a < first(walls), a + .1, np.inf).reshape(*p.shape[:-1], 5)


class Grid:
    """Чөлөөт газрын 2 м тор: замаас нүд бүр хүрэх хамгийн богино зам. Шинэ дөхөх зам нэмэгдэх бүрд grow-оор шинэчилнэ."""

    def __init__(self, plan, land, block, road):
        x0, y0, x1, y1 = plan.boundary.buffer(10).bounds; self.x0, self.y1 = x0, y1; h, w = int((y1 - y0) / CELL) + 1, int((x1 - x0) / CELL) + 1
        burn = lambda g: features.rasterize([(x, 1) for x in g if not x.is_empty], (h, w), transform=from_origin(x0, y1, CELL, CELL), dtype="uint8").astype(bool)
        road = burn(road); free = burn(land) & ~burn(block) | road
        self.ok = np.flatnonzero(free); self.id = np.full((h, w), -1); self.id.flat[self.ok] = np.arange(len(self.ok)); self.w, k = w, self.id
        pair = [(k[:, :-1], k[:, 1:], 1), (k[:-1], k[1:], 1), (k[:-1, :-1], k[1:, 1:], 2 ** .5), (k[:-1, 1:], k[1:, :-1], 2 ** .5)]
        a, b, L = map(np.concatenate, zip(*[(p[m], q[m], np.full(m.sum(), CELL * f)) for p, q, f in pair for m in [(p >= 0) & (q >= 0)]])); n = len(self.ok)
        self.G = csr_matrix((np.r_[L, L], (np.r_[a, b], np.r_[b, a])), shape=(n, n)); self.D, self.pre = np.full(n, np.inf), np.full(n, -1); self.grow(np.unique(k[road]))

    def grow(self, src):
        d, p, _ = dijkstra(self.G, indices=src, min_only=True, return_predecessors=True, limit=150.); m = d < self.D - 1e-9; self.D[m], self.pre[m] = d[m], p[m]

    def reach(self, xy):
        """→ нүдний дугаар (−1: чөлөөт газар биш), замаас хүрэх зай"""
        c, r = ((xy[..., 0] - self.x0) / CELL).astype(int), ((self.y1 - xy[..., 1]) / CELL).astype(int); h, w = self.id.shape; ok = (r >= 0) & (r < h) & (c >= 0) & (c < w)
        k = np.where(ok, self.id[r.clip(0, h - 1), c.clip(0, w - 1)], -1); return k, np.where(k >= 0, self.D[k], np.inf)

    def path(self, i):
        out = [i]
        while self.pre[out[-1]] >= 0: out.append(self.pre[out[-1]])
        r, c = np.divmod(self.ok[out], self.w); return out, np.c_[self.x0 + (c + .5) * CELL, self.y1 - (r + .5) * CELL]


def apart(xy, tree, need):
    """Замын цэгүүдийг хананаас need м хүртэл холдуулна: торны нүдний бүдүүвчийн алдаа (≤ 1 м) засна"""
    xy = sh.get_coordinates(sh.segmentize(sh.simplify(sh.linestrings(xy), 1.), 4.))
    for _ in range(8):
        pt = sh.points(xy); k = tree.nearest(pt); c = sh.get_coordinates(sh.shortest_line(tree.geometries[k], pt)).reshape(-1, 2, 2); v = c[:, 1] - c[:, 0]; d = np.linalg.norm(v, axis=1).clip(.1); xy = xy + v / d[:, None] * np.clip(need[k] - d, 0, 1)[:, None] / 2
    return sh.simplify(sh.linestrings(xy), .3)


def fire(T):
    """→ дөхөх зам (id, len, slope, geometry), Grid. T.lanes-д дөхөх зам нэмэгдэнэ."""
    R, b, w = T.R, T.plan.bld, lim("tr.driveway_width"); f = lim("tr.fire_access"); near = np.where(np.r_[b.floors, T.plan.kept.floors.fillna(1)] > 10, f["wall_min_m_over_10"], f["wall_min_m_upto_10"]).astype(float); tree = sh.STRtree(T.walls)
    p, v, L, out, long = facades(b.geometry.to_numpy()); low = (b.h <= R.ladder).to_numpy()[:, None]; far = np.where(low, R.hose, R.ladder)[..., None]
    side = lambda d, far=far: (d <= far).mean(-1) >= .6                                       # талын уртын 60 %-иас багагүйд нь машин зогсож чадна
    good = lambda s, i=slice(None): (s & (long | low)[i]).any(1)                              # намхан барилгад аль ч тал, бусдад тууш тал
    d0 = sight(p, v, out, T.walls, T.lanes, 60.); todo = np.flatnonzero(~good(side(d0))); rows, new = [], []
    G = Grid(T.plan, T.land, np.r_[sh.buffer(T.walls, near + w / 2 - CELL / 2), [T.plan.flood]], T.lanes)

    def best(i):
        """Тууш талтай зэрэгцээ, ханаас норм зайд, талын 60 %-иас урт чөлөөт зурвасуудаас сүлжээнд хамгийн богино холбогдох нь"""
        got = None
        for s in np.flatnonzero(long[i]):
            for o in near[i] + w / 2 + np.array([.05, 1., 2.]):
                q = p[i, s] + out[i, s] * o + v[i, s] * np.linspace(0, 1, int(L[i, s] / CELL) + 2)[:, None]; c, D = G.reach(q); run = np.flatnonzero(np.diff(np.r_[0, c >= 0, 0])).reshape(-1, 2)
                if not len(run): continue
                a, z = run[np.argmax(run[:, 1] - run[:, 0])]; k = a + int(D[a:z].argmin())
                if z - a >= .65 * len(q) and np.isfinite(D[k]) and (got is None or D[k] + o < got[0]): got = (D[k] + o, c[a:z], c[k], q[[a, z - 1]])
        return got
    first = {i: (best(i) or (np.inf,))[0] for i in todo}
    for i in sorted(todo, key=first.get):                                                # ойроос нь эхэлнэ: дараагийнх нь өмнөх дөхөх замыг ашиглана
        one = slice(i, i + 1)
        if new and good(side(sight(p[one], v[one], out[one], T.walls, np.array(new, object), 60.), far[one]), one)[0] or not (x := best(i)): continue
        _, c, k, ends = x; cells, xy = G.path(k); g = [sh.linestrings(ends)] + ([apart(xy, tree, near + w / 2 + .15)] if len(xy) > 1 else [])
        rows.append((b.id[i], sh.union_all(g))); new.append(sh.buffer(rows[-1][1], w / 2, cap_style="flat")); G.grow(np.unique(np.r_[c, cells]))
    X = gpd.GeoDataFrame(rows, columns=["id", "geometry"], geometry="geometry", crs=CRS); X["len"], X["slope"] = X.length, 0.
    part, i = sh.get_parts(sh.line_merge(X.geometry.to_numpy()), return_index=True); m = sh.length(part) > 10; part, i = part[m], i[m]
    for u in (.2, .5, .8): X["slope"] = np.maximum(X.slope, pd.Series(np.abs(slope(part, np.arange(len(part)), sh.length(part) * u)) * 100).groupby(i).max().reindex(X.index).fillna(0))
    T.drive = np.array(new, object); T.lanes = np.r_[T.lanes, T.drive]
    d = side(sight(p, v, out, T.walls, T.lanes, 60.)); none = ~good(d); wall = sh.STRtree(T.lanes).query_nearest(b.geometry.to_numpy(), return_distance=True, all_matches=False)[1]; close = wall < near[:len(b)] - .05
    R.table("fire", "Галын машин хүрэх тал", ["Давхар", "Барилга", "0 тал", "1 тал", "2 тал", "3–4 тал", "Хүрэхгүй: зөвхөн гудамжаар", "Хүрэхгүй: дөхөх замтай"],
            [[int(k), len(g), *[int((d[g.index].sum(1) == n).sum()) for n in (0, 1, 2)], int((d[g.index].sum(1) >= 3).sum()), int((~good(side(d0))[g.index]).sum()), int(none[g.index].sum())] for k, g in b.groupby("floors")])
    R.kpi("fire_ok", "Галын машин хүрэх шинэ барилга", (1 - none.mean()) * 100, "%", f"зөвхөн гудамжаар {fmt((1 - len(todo) / len(b)) * 100)} %")
    R.kpi("driveway", "Барилгад дөхөх зам", X.len.sum() / 1000, "км", f"{len(X)} зам, {fmt(w)} м өргөн; {fmt(R.drive)} %-иас эгц {int((X.slope > R.drive).sum())}")
    R.check("Галын машин хүрэхгүй барилга", int(none.sum()), "<=", "tr.fire_access", limit=0, unit="ш", where=b.id[none], total=len(b), note=f"тууш талынх нь 60 %-д зам {fmt(R.ladder)} м дотор байх нөхцөлөөр (таамаг)")
    R.check("Зам, дөхөх замаас барилгын хана хүртэлх хамгийн ойр зай", float(np.round(wall.min(), 1)), ">=", "tr.fire_access", limit=float(near[wall.argmin()]), unit="м", where=b.id[close], total=len(b))
    R.qty("driveway", "Барилгад дөхөх зам", X.len.sum(), "м", width=w); R.qty("driveway_area", "Дөхөх замын хучилт", sh.area(sh.union_all(T.drive)), "м²")
    T.far0 = len(todo) / len(b) * 100; return X, G


# ── 5. Автобус ──
def transit(T, gain):
    """Нэмэх буудал: гол, туслах замаар, эсвэл гол замаас хоёр захаараа холбогдсон, налуу нь тохирох дотоод гудамжаар. → буудлын зангилаа (plan.walk), нэмэгдэх хүн"""
    w, net, b, stay, R = T.plan.walk, T.net, T.plan.bld, T.plan.stay, T.R; radius, space = lim("tr.bus_radius"), lim("tr.bus_spacing")
    hook = w.hook(b.geometry); ns, ds = w.nearest(sh.get_coordinates(stay.geometry.to_numpy())); at, off, pop = np.r_[hook[0], ns], np.r_[sh.length(hook[1]), ds], np.r_[b["pop"], stay["pop"]].astype(float); m = len(b)
    base = w.dist(T.goal["bus"]); main_ = net.cls == "arterial"; src = np.unique(np.r_[net.a[main_], net.b[main_]])

    def place(kinds):
        use = main_ | np.isin(net.cls, kinds) & (T.slope <= R.bus_slope); core, _ = net.core(use, src); e = use & net.inside
        c = np.unique(np.r_[net.a[e], net.b[e]]); c = np.unique(w.nearest(net.xy[c[core[c]]])[0]); D = dijkstra(w.graph(), indices=c, limit=max(radius, space) + 1)
        got, free, cov = [], base[c] >= space, base[at] + off <= radius
        while True:
            g = ((D[:, at] + off <= radius) & ~cov) @ pop * free; k = int(g.argmax())
            if g[k] < gain: return got, cov
            got.append((int(c[k]), float(g[k]))); cov |= D[k][at] + off <= radius; free &= D[k][c] >= space
    share = lambda c, i=slice(None, m): float(pop[i][c[i]].sum() / pop[i].sum() * 100)
    alts = [("одоогийн буудлаар", [], base[at] + off <= radius), ("нэмж: гол, туслах замаар", *place([])), ("нэмж: дотоод гудамжаар шинэ чиглэл", *place(["local", "perimeter", "collector"]))]
    pick = alts[2] if share(alts[2][2]) - share(alts[1][2]) > R.route else alts[1]; new = np.array([k for k, _ in pick[1]], int)
    R.table("bus", "Автобусны буудлын хувилбар", ["Хувилбар", "Шинэ буудал", f"Шинэ оршин суугчдын хамралт ({fmt(radius)} м), %", "Үлдэх оршин суугчдын хамралт, %", "Нэмж хамрах хүн", "Нэг буудалд, хүн", "Сонгосон"],
            [[t, len(g), share(c), share(c, slice(m, None)), sum(x for _, x in g), sum(x for _, x in g) / len(g) if g else None, "✓" if t == pick[0] else ""] for t, g, c in alts])
    far0, far = base[at] + off, (np.minimum(base, w.dist(new)) if len(new) else base)[at] + off; slow = radius * (1 - R.ice / R.walk); T.bus = (alts, pick, far, pop, m)
    R.kpi("bus_before", f"Буудал {fmt(radius)} м дотор: одоогийн буудлаар", share(far0 <= radius), "%", "шинэ оршин суугчид, явган замаар хэмжсэн")
    R.kpi("bus_after", f"Буудал {fmt(radius)} м дотор: {len(new)} буудал нэмбэл", share(far <= radius), "%", f"{pick[0]}; үлдэх оршин суугчдын {fmt(share(far <= radius, slice(m, None)))} %")
    R.kpi("bus_winter", "Өвлийн мөстэй замд ижил хугацаанд буудалд хүрэх", share(far <= slow), "%", f"алхах хурд {fmt(R.walk)}-аас {fmt(R.walk - R.ice)} м/с болж, {fmt(radius)} м нь {fmt(slow)} м-тэй тэнцэнэ")
    R.check("Буудал хүртэлх явган зай, хамгийн хол барилга", float(far[:m].max()), "<=", "tr.bus_radius", unit="м", where=b.id[far[:m] > radius], total=m)
    if len(new):
        D = w.dist(T.goal["bus"])[new]; Q = dijkstra(w.graph(), indices=new)[:, new]; np.fill_diagonal(Q, np.inf); D = np.minimum(D, Q.min(1))
        R.check("Шинэ буудлаас хөрш буудал хүртэл", float(D.min()), ">=", "tr.bus_spacing", unit="м", where=[f"буудал {i + 1}" for i in np.flatnonzero(D < space)], total=len(new))
    return new, [x for _, x in pick[1]]


def frame(line, c, look=4.):
    """Тэнхлэг дээрх c цэгт хамгийн ойр байрлал → цэг, дагуух нэгж вектор, хөндлөн нэгж вектор"""
    s = line.project(sh.points(c)); a, b = [sh.get_coordinates(line.interpolate(np.clip(s + t, 0, line.length)))[0] for t in (-look, look)]; u = (b - a) / np.linalg.norm(b - a)
    return sh.get_coordinates(line.interpolate(s))[0], u, np.array([-u[1], u[0]])


def platforms(T, new, gain):
    """Буудлын тавцанг замын хажуугийн чөлөөт газарт тавина: барилга, үерийн зурвастай огтлолцохгүй эхний тал. → давхарга (sides — тавцан багтах талын тоо)"""
    A, half = T.axis, lim("tr.bus_stop_dims")["platform_length_min_m"] / 2; near, tree, rows = sh.STRtree(A.geometry.to_numpy()), sh.STRtree(np.r_[T.walls, [T.plan.flood]]), []
    for k, x in zip(new, gain):
        j = near.nearest(sh.points(T.plan.walk.xy[k])); c, u, v = frame(A.geometry.iloc[j], T.plan.walk.xy[k]); e = A.wide.iloc[j] / 2 + .5
        ok = [i for i in (1, -1) if not len(tree.query(sh.polygons([c + v * i * q + u * r for q, r in ((e, -half), (e, half), (e + 2.5, half), (e + 2.5, -half))]), predicate="intersects"))]
        rows.append({"gain": x, "road": A.no.iloc[j], "sides": len(ok), "geometry": sh.points(c + v * (ok or [1])[0] * (e + 1.25))})
    return gpd.GeoDataFrame(rows, columns=["gain", "road", "sides", "geometry"], geometry="geometry", crs=CRS)


# ── 6. Явган зам, шат, гарц ──
def flows(w, node, people, goal):
    """Хүн бүр хамгийн ойрын goal руу богино замаар явахад ирмэг бүрээр өнгөрөх хүн → ирмэгийн шугам, хүн"""
    d, pre, _ = dijkstra(w.graph(), indices=np.unique(goal), min_only=True, return_predecessors=True); f = np.bincount(node, people, w.n)
    for i in np.argsort(-np.where(np.isfinite(d), d, -1)):
        if pre[i] >= 0: f[pre[i]] += f[i]
    on = np.flatnonzero((pre >= 0) & (f > 0)); return sh.linestrings(np.stack([w.xy[on], w.xy[pre[on]]], 1)), f[on]


def walkways(T, gap):
    """Одоогийн зам бүрийн хоёр талд явган замын шугамыг тавьж, байгаа явган замаас хол, gap-аас урт үлдсэн хэсгийг «дутуу» гэнэ. → давхарга"""
    plan, S, R = T.plan, T.S, T.R; r, E = plan.roads, T.E[T.E.cls != "service"].reset_index(drop=True); g, half = E.geometry.to_numpy(), E.lane.to_numpy() / 2; wide = np.array([T.C[k]["sidewalk_m"] for k in E.norm]); mid = lambda x: sh.line_interpolate_point(x, .5, normalized=True)
    foot = [r.geometry[r.cls == "walk"].to_numpy()] + [x.geometry.to_numpy() for x in [ctx("walkway")] if x is not None]; foot = np.concatenate(foot); foot = sh.buffer(foot[sh.dwithin(foot, plan.boundary, 60.)], 8.)
    wall, area, rows = sh.buffer(T.walls, .8), plan.boundary.buffer(5), []
    for sign in (1, -1):
        off = half + R.kerb + wide / 2; miss = cut(sh.intersection(sh.offset_curve(g, sign * off), area), foot)
        parts, i = sh.get_parts(np.array([sh.line_merge(x) if x.geom_type == "MultiLineString" else x for x in miss], object), return_index=True); m = sh.length(parts) > gap; parts, i = parts[m], i[m]
        free, a, c = cut(cut(parts, T.lanes), wall), sh.get_coordinates(sh.line_interpolate_point(g[i], sh.line_locate_point(g[i], mid(parts)))), sh.get_coordinates(mid(parts))
        side = np.array(["зүүн", "хойд", "баруун", "өмнөд"])[np.round(np.degrees(np.arctan2(*(c - a).T[::-1])) / 90).astype(int) % 4]
        rows.append(gpd.GeoDataFrame({"road": E.no.to_numpy()[i], "cls": E.cls.to_numpy()[i], "side": side, "width": wide[i], "off": off[i], "i": i, "run": parts, "geometry": free}, geometry="geometry", crs=CRS))
    A = pd.concat(rows, ignore_index=True); A["len"] = A.length; A = A[A.len > 3].reset_index(drop=True); use, hot = np.zeros(len(A)), np.zeros(len(A), bool)
    own = sh.line_interpolate_point(g[A.i], sh.line_locate_point(g[A.i], sh.line_interpolate_point(A.run.to_numpy(object)[None], np.array([[.15], [.5], [.85]]), normalized=True)))      # замын тэнхлэг дээрх гурван цэг
    for goal in T.goal.values():
        ln, q = flows(plan.walk, T.home, plan.bld["pop"].to_numpy(), goal); k, j = sh.STRtree(ln).query_nearest(own.ravel(), max_distance=.6, all_matches=False); np.maximum.at(use, k % len(A), q[j])
        hot |= sh.distance(sh.multipoints(plan.walk.xy[goal]), A.geometry.to_numpy()) <= R.near
    lot = read("parcels"); lot = lot.geometry.to_numpy()[~lot.pid.isin(plan.land["gone"]["p"]).to_numpy()]
    A["people"], A["fence"] = use, A.len - sh.length(cut(A.geometry.to_numpy(), lot)); A["priority"] = np.select([hot | (use >= R.busy), (use > 0) | (A.cls == "arterial")], [1, 2], 3)
    second = A.len < A.groupby("road").len.transform("max") - 1e-9; A.loc[second & (A.cls != "arterial"), "priority"] += 1; A["priority"] = A.priority.clip(upper=3)     # дотоод гудамжинд эхлээд нэг талыг нь
    total = 2 * E.len.sum(); name = {"arterial": "гол, туслах зам", "local": "дотоод гудамж"}
    R.table("walk", "Явган замгүй тал, одоогийн зам", ["Зам", "Замын урт, м", "Дутуу талын урт, м", "Хоёр талын уртад эзлэх, %", "1-р ээлж, м", "2-р ээлж, м", "3-р ээлж, м", "Үлдэх хашаанд орох, м"],
            [[name[c], E.len[E.cls == c].sum(), h.len.sum(), h.len.sum() / E.len[E.cls == c].sum() * 50, *[h.len[h.priority == p].sum() for p in (1, 2, 3)], h.fence.sum()] for c, h in A.groupby("cls")])
    R.kpi("walk_missing", "Явган замгүй тал, одоогийн гол, туслах, дотоод зам", A.len.sum() / 1000, "км", f"хоёр талын нийт {fmt(total / 1000)} км-ээс; зураглалд бүртгэгдээгүй явган зам байж болно")
    R.kpi("walk_first", "Нэгдүгээр ээлжид хийх явган зам", A.len[A.priority == 1].sum() / 1000, "км", f"сургууль, цэцэрлэг, буудлаас {fmt(R.near)} м дотор, эсвэл {fmt(R.busy)}-аас олон хүний зам")
    left = sh.length(cut(cut(A.run.to_numpy(object), T.lanes), sh.buffer(A.geometry.to_numpy(object), .5))); tight = left > gap      # төлөвлөсөн явган зам тавьсны дараа үлдэх дутуу
    R.check("Одоогийн замын явган замгүй тал, төлөвлөсөн явган замыг барьсны дараа", float(left[tight].sum() / 1000), "<=", "tr.sidewalk_min", limit=0., unit="км", where=A.road[tight].unique(), total=len(E),
            note=f"одоо {fmt(A.len.sum() / 1000)} км дутуу, бүгдийг төлөвлөв; үлдэх нь үлдэх барилга тулсан хэсэг")
    for c, h in A.groupby("cls"): R.qty(f"sidewalk_{c}", f"Одоогийн замд нэмэх явган зам: {name[c]}", h.len.sum(), "м", area=float((h.len * h.width).sum()))
    return A


def stairs(T, A):
    """Явган замын хязгаараас эгц тэнхлэгийн хэсэг бүрд явган замын шугам дээр нь шат. Хэтэрсэн өндрийг гишгүүрээр, үлдсэнийг зөвшөөрөх налуугаар туулна. → давхарга"""
    net, S, R = T.net, T.S, T.R; p, st, rp = lim("tr.ped_slope_max"), lim("tr.stairs"), lim("tr.ramp"); lo, hi = p["normal_pct"], p["anti_ice_pct"]
    W = pd.concat([A[["road", "geometry", "off"]], gpd.GeoDataFrame({"road": S.no, "off": S.lane / 2 + S.strip + .75}, geometry=sh.offset_curve(S.geometry.to_numpy(), (S.lane / 2 + S.strip + .75).to_numpy()), crs=CRS)], ignore_index=True)
    e = np.flatnonzero((T.slope > hi) & np.isin(T.no, W.road.unique())); lab, line, first = chains(net, e, pd.factorize(T.no[e])[0]); rise = np.bincount(lab, (T.slope[e] - lo) / 100 * net.len[e])
    i, j = sh.STRtree(W.geometry.to_numpy()).query(sh.buffer(line, W.off.max() + 1, cap_style="flat"), predicate="intersects"); m = T.no[e[first[i]]] == W.road.to_numpy()[j]; i, k = np.unique(i[m], return_index=True); j = j[m][k]
    g = sh.intersection(W.geometry.to_numpy()[j], sh.buffer(line[i], W.off.to_numpy()[j] + 1, cap_style="flat")); n = np.ceil(rise[i] / (st["riser_max_cm"] / 100)).astype(int)
    X = gpd.GeoDataFrame({"road": W.road.to_numpy()[j], "rise": rise[i], "steps": n, "ramp": rise[i] / (100 / rp["short_slope_run_per_rise"]) * 100, "slope": np.bincount(lab, T.slope[e] * net.len[e])[i] / np.bincount(lab, net.len[e])[i], "len": sh.length(g), "geometry": g}, geometry="geometry", crs=CRS)
    X = X[(X.steps >= st["steps_min"]) & (X.len > 5)].reset_index(drop=True); mild = (T.slope > lo) & (T.slope <= hi) & np.isin(T.no, W.road.unique())
    R.kpi("stairs", "Шат хэрэгтэй явган замын хэсэг", len(X), "ш", f"{fmt(hi)} %-иас эгц {fmt(X.len.sum())} м; нийт {fmt(int(X.steps.sum()))} гишгүүр")
    R.kpi("antiice", "Мөс, халтиргаанаас хамгаалах явган зам", net.len[mild].sum(), "м", f"дагуу налуу {fmt(lo)}–{fmt(hi)} %")
    R.qty("stair", "Явган замын шат", len(X), "ш", steps=int(X.steps.sum())); R.qty("ramp", "Шатны хажуугийн налуу зам", X.ramp.sum(), "м"); R.qty("antiice", "Хальтиргаанаас хамгаалах явган зам", net.len[mild].sum(), "м")
    return X


def crossings(T):
    """Шинэ гарц. Гол, туслах замд сургууль, цэцэрлэг → буудал → шинэ гудамжны уулзвар гэсэн эрэмбээр, хоорондоо норм зайнаас ойртуулахгүй; сургууль, цэцэрлэгийн үүдний
    дотоод гудамжид тус бүр нэг. Явган зам тэнхлэг огтолсон газрыг одоогийн гарц гэж үзнэ. → давхарга"""
    net, r, R, A = T.net, T.plan.roads, T.R, T.axis; space = lim("tr.crosswalk_spacing")["min_m"]; big = (net.cls == "arterial") & net.inside; on = np.unique(np.r_[net.a[big], net.b[big]]); G, tree = net.graph(), cKDTree(net.xy[on])
    have = on[np.unique(sh.STRtree(r.geometry[r.cls == "walk"].to_numpy()).query(sh.points(net.xy[on]), predicate="dwithin", distance=1.)[0])]; w = T.plan.walk.xy; public = w[np.unique(np.r_[T.goal["school"], T.goal["kinder"]])]
    d, i = tree.query(public); cand = [(0, on[k], "сургууль, цэцэрлэг") for k in np.unique(i[d < 150])]
    d, i = tree.query(w[np.unique(T.goal["bus"])])
    for D in dijkstra(G, indices=np.unique(on[i[d < 25]]), limit=80.)[:, on]:            # буудлаас R.stop м-ээс ойртуулахгүй: зорчигч автобусны өмнүүр гарахгүй
        if (D >= R.stop).any() and np.isfinite(D[D >= R.stop]).any(): cand.append((1, on[np.where(D >= R.stop, D, np.inf).argmin()], "автобусны буудал"))
    cand += [(2, k, "гудамжны уулзвар") for k in T.J.node[T.J.new] if k in set(on)]
    near, got = dijkstra(G, indices=have, min_only=True) if len(have) else np.full(net.n, np.inf), []
    for _, k, why in sorted(cand, key=lambda c: c[0]):
        if near[k] >= space: got.append((k, why)); near = np.minimum(near, dijkstra(G, indices=k))
    top = lim("tr.crosswalk_spacing")["max_m"] / 2
    while len(on) and near[on].max() > top:                                              # хоосон үлдсэн хэсэг: хамгийн хол цэгээс top м-ийн дотор хамгийн олон хол цэгийг хамрах байрлал
        far = on[near[on] > top]; D = dijkstra(G, indices=on[near[on] >= min(space, top)], limit=top)[:, far]; pick = on[near[on] >= min(space, top)]
        worst = int(near[far].argmax()); k = pick[np.where(np.isfinite(D[:, worst]), np.isfinite(D).sum(1), -1).argmax()]; got.append((k, "гарц хоорондын зай")); near = np.minimum(near, dijkstra(G, indices=k))
    side = np.unique(np.r_[net.a[~big & net.inside & (net.cls != "service")], net.b[~big & net.inside & (net.cls != "service")]]); d, i = cKDTree(net.xy[side]).query(public)
    got += [(k, "сургууль, цэцэрлэг") for k in np.unique(side[i[d < 60]]) if near[k] >= 30]; rows = []; road = {t: np.flatnonzero((A.cls == "arterial") == t) for t in (True, False)}; set_ = set(on)
    for k, why in got:
        s = road[k in set_]; j = s[sh.STRtree(A.geometry.to_numpy()[s]).nearest(sh.points(net.xy[k]))]; line, wide = A.geometry.iloc[j], A.wide.iloc[j]; m = min(9., line.length / 2)
        c, _, v = frame(line, sh.get_coordinates(line.interpolate(np.clip(line.project(sh.points(net.xy[k])), m, line.length - m)))[0]); rows.append({"why": why, "road": A.no.iloc[j], "cls": A.cls.iloc[j], "len": wide, "geometry": sh.linestrings([c - v * (wide / 2 + 1), c + v * (wide / 2 + 1)])})
    X = gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS); n = int((X.cls == "arterial").sum()); R.kpi("crossings", "Нэмэх явган хүний гарц", len(X), "ш", f"гол, туслах замд {n}, дотоод гудамжид {len(X) - n}; зураглалд байгаа {len(have)}")
    R.check("Гол, туслах зам дээр гарц хүртэлх хамгийн хол зай, хоёр дахин авсан", float(2 * near[on].max()), "<=", "tr.crosswalk_spacing", limit=lim("tr.crosswalk_spacing")["max_m"], unit="м"); R.qty("crossing", "Явган хүний гарц", len(X), "ш")
    return X


# ── 7. Зогсоол ──
def flat_max():
    """Зогсоолын хамгийн их налуу, %"""
    return next(r["pct"] for r in lim("tr.slope_max")["rows"] if r["key"] == "square")


def kerb(T, keep):
    """Шинэ гудамжны зэрэгцээ зогсоол: keep хэсгүүдийг хассан эгнээнд багтах тоо. Зөвхөн нэг талд зогсоолтой бол олон багтах талыг нь авна.
    → давхарга (налуу нь зогсоолын хязгаарт багтсан), эгц тул тооцоогүй зогсоолын тоо"""
    S, R, net = T.S, T.R, T.net; park, rows = S.park.to_numpy(), []
    for sign in (1, -1):
        part, i = sh.get_parts(cut(sh.offset_curve(S.geometry.to_numpy(), sign * (S.lane + R.stall_w).to_numpy() / 2), keep), return_index=True); rows.append(pd.DataFrame({"i": i, "sign": sign, "n": (sh.length(part) // R.stall_l).astype(int), "part": part}))
    P = pd.concat(rows, ignore_index=True); P = P[(P.n > 0) & (park[P.i] > 0)]; side = (P.n * P.sign).groupby(P.i).transform("sum"); P = P[(park[P.i] == 2) | (P.sign == np.where(side < 0, -1, 1))].reset_index(drop=True)
    k = np.repeat(np.arange(len(P)), P.n); q = np.arange(len(k)) - np.r_[0, np.cumsum(P.n)][k]; e = np.flatnonzero(net.new); pt = sh.line_interpolate_point(P.part.to_numpy(object)[k], (q + .5) * R.stall_l)
    flat = T.slope[e[sh.STRtree(sh.linestrings(np.stack([net.xy[net.a[e]], net.xy[net.b[e]]], 1))).nearest(pt)]] <= flat_max() + .05
    s = np.flatnonzero(np.r_[True, (k[1:] != k[:-1]) | (flat[1:] != flat[:-1])]) if len(k) else np.zeros(0, int); n = np.diff(np.r_[s, len(k)]); m = flat[s]; s, n = s[m], n[m]
    g = [sh.buffer(substring(P.part[k[a]], q[a] * R.stall_l, (q[a] + c) * R.stall_l), R.stall_w / 2, cap_style="flat") for a, c in zip(s, n)]
    return gpd.GeoDataFrame({"kind": "гудамжинд", "at": S.no.to_numpy()[P.i.to_numpy()[k[s]]], "stalls": n, "geometry": g}, geometry="geometry", crs=CRS), int((~flat).sum())


def yards(T, G, L, keep, share):
    """Орон сууцны L талбайд багтах ил зогсоол: цонх, сургууль, цэцэрлэгээс машины тооноос хамаарсан норм зайтай, замд залгаа хэсгүүд, талбайн share-ээс ихгүй.
    → lot — L-ийн мөр, n — багтах тоо, part — хэсэг, x, y — орох цэг"""
    b, m2, kid, rows = T.plan.bld, lim("tr.parking_area_per_stall")["open_m2"], lim("so.kinder_dist"), []
    home, school, kinder = np.r_[b.geometry[b.role == "res"].to_numpy(), T.plan.kept.geometry.to_numpy()], T.plan.lots.geometry[T.plan.lots.role == "school"].to_numpy(), b.geometry[b.role == "kinder"].to_numpy()
    for r in lim("tr.parking_window_dist")["rows"]:                                      # бага бүлэг цонхонд ойр, том бүлэг хол: талбай бүрд олон багтахыг нь сонгоно
        most = r["stalls_max"]
        if not most: continue                                                            # 100-гаас том зогсоолыг хашаанд төлөвлөхгүй
        block = np.r_[sh.buffer(home, r["housing_m"] + .1), sh.buffer(school, r["school_m"] + .1), sh.buffer(kinder, kid["parking_le10_m" if most <= 10 else "parking_ge11_m"] + .1), keep]
        part, i = sh.get_parts(sh.buffer(sh.buffer(cut(L.geometry.to_numpy(), block), -T.R.stall_w), T.R.stall_w - .05), return_index=True); m = sh.area(part) > 2 * m2; part, i = part[m], i[m]
        if not len(part): continue
        xy, j = sh.get_coordinates(sh.segmentize(part, 4.), return_index=True); D = G.reach(xy)[1]; o = np.lexsort((D, j)); o = o[np.r_[True, j[o][1:] != j[o][:-1]]]; near = D[o] <= 3 * CELL
        rows.append(pd.DataFrame({"lot": i, "group": most, "n": np.minimum(most, sh.area(part) // m2).astype(int), "part": part, "x": xy[o, 0], "y": xy[o, 1]})[near])
    if not rows: return pd.DataFrame({k: pd.Series(dtype=t) for k, t in dict(lot=int, group=int, n=int, part=object, x=float, y=float).items()})
    P = pd.concat(rows, ignore_index=True); best = P.groupby(["lot", "group"]).n.sum().reset_index().sort_values(["lot", "n"]).drop_duplicates("lot", keep="last"); P = P.merge(best[["lot", "group"]]).sort_values(["lot", "n"], ascending=[True, False], kind="stable")
    room = (L.area * share // m2).to_numpy()[P.lot] - (P.groupby("lot").n.cumsum() - P.n); P["n"] = np.minimum(P.n, room.clip(lower=0)).astype(int); return P[P.n > 1].reset_index(drop=True)


def trim(part, at, area):
    """Хэсэг бүрээс орох үзүүрээс нь уртын дагуу яг хэрэгтэй талбайг авна"""
    c = sh.get_coordinates(sh.oriented_envelope(part)).reshape(-1, 5, 2); p, q = c[:, 1] - c[:, 0], c[:, 2] - c[:, 1]; u = np.where((np.linalg.norm(p, axis=1) >= np.linalg.norm(q, axis=1))[:, None], p, q); u /= np.linalg.norm(u, axis=1)[:, None]
    mid = c[:, :4].mean(1); u *= np.where(((mid - at) * u).sum(1) < 0, -1, 1)[:, None]; v = np.c_[-u[:, 1], u[:, 0]] * 400; xy, k = sh.get_coordinates(part, return_index=True); s = np.full(len(part), np.inf); np.minimum.at(s, k, ((xy - mid[k]) * u[k]).sum(1))
    a = mid + u * s[:, None]; slab = lambda r: sh.intersection(part, sh.polygons(np.stack([a - v, a + v, a + v + u * r[:, None], a - v + u * r[:, None]], 1))); lo, hi = np.zeros(len(part)), np.full(len(part), 400.)
    for _ in range(18):
        r = (lo + hi) / 2; big = sh.area(slab(r)) >= area; hi, lo = np.where(big, r, hi), np.where(big, lo, r)
    return slab(hi)


def parking(T, G, square, cross, stop, rate, share):
    """Талбай бүрд: хэрэгцээ → ойрын гудамж → нормын доод хэмжээний далд зогсоол → хашаа → үлдсэн нь далд. → давхарга, гудамж, хашаа, далд зогсоолын тоо"""
    plan, b, R = T.plan, T.plan.bld, T.R; L = plan.lots[plan.lots.role == "res"].reset_index(drop=True); home = b[b.role == "res"]; lot = pd.Index(L.lot).get_indexer(home.lot); by = lambda v: np.bincount(lot, v, len(L)); m2 = lim("tr.parking_area_per_stall")["open_m2"]
    per, use, pub, low = lim("tr.parking_rate")["per_1000"], lim("tr.parking_rate"), next(r for r in lim("tr.parking_public")["rows"] if r["key"] == "shopping"), lim("tr.parking_underground") / 1000 * by(home["pop"]); mean = float(np.mean(per)); both = use["permanent_share"] + use["guest_share"]["housing"]
    hall = min(float(home.gfa_com.sum()), lim("so.shops")["total_sales_m2_per_1000_min"] * plan.pop / 1000); shop = hall / pub["per"] * pub["stalls"] * by(home.gfa_com) / max(1., home.gfa_com.sum()); need = lambda x: x / 1000 * by(home["pop"]) * both + shop
    kid, far = b.geometry[b.role == "kinder"].to_numpy(), lim("tr.parking_radius")["guest_housing_m"]; children = np.r_[sh.buffer(kid, lim("so.kinder_dist")["parking_le10_m"]), sh.buffer(plan.lots.geometry[plan.lots.role == "school"].to_numpy(), lim("so.school_dist")["open_parking_le10_m"])]
    K, steep = kerb(T, np.r_[sh.buffer(sh.points(T.net.xy[T.J.node]), R.clear + 3), sh.buffer(cross.geometry.to_numpy(), R.clear), sh.buffer(stop.geometry.to_numpy(), 2 * R.clear), square, [plan.flood], T.drive, children])
    P = yards(T, G, L, np.r_[square, [plan.flood], sh.buffer(T.lanes, .5)], share); i, j = sh.STRtree(L.geometry.to_numpy()).query_nearest(K.geometry.to_numpy(), max_distance=far, all_matches=False); street, room = np.bincount(j, K.stalls.to_numpy()[i], len(L)), np.bincount(P.lot, P.n, len(L)); fp = by(home.fp)

    def split(total):
        total = np.ceil(total); yard = np.ceil(np.clip(total - street - low, 0, room)); return yard, np.ceil(np.maximum(low, total - street - yard))
    alts = [("нормын доод хэмжээ", need(per[0])), ("нормын дундаж", need(mean)), ("нормын дээд хэмжээ", need(per[1])), ("өрхийн 76 % нь машинтай", need(760 * plan.hh / plan.pop)), ("өрх бүрд нэг машин", need(1000 * plan.hh / plan.pop)),
            ("Хельсинк, мөрдөж ирсэн: 125 м² тутамд нэг", by(home.gfa_res) / 125), ("Хельсинк, шинэ санал: 250 м² тутамд нэг", by(home.gfa_res) / 250)]
    pick = next((k for k, x in enumerate((per[0], mean)) if x == (rate or mean)), None)
    if pick is None: alts.insert(0, (f"1000 хүнд {fmt(rate)}", need(rate))); pick = 0
    rows = [[name, t.sum(), t.sum() / plan.hh, int(street.sum()), y.sum(), u.sum(), y.sum() * m2, y.sum() * m2 / L.area.sum() * 100, float((u * R.under / fp).max()), int((u * R.under > fp).sum()), "✓" if k == pick else ""] for k, (name, t) in enumerate(alts) for y, u in [split(t)]]
    R.table("parking", "Зогсоолын хувилбар", ["Хэрэгцээний түвшин", "Хэрэгцээ, зогсоол", "Нэг өрхөд", "Гудамжинд", "Хашаанд", "Барилгын доор", "Хашаанаас авах газар, м²", "Орон сууцны талбайд эзлэх, %", "Хамгийн олон давхар зоорь", "Нэг давхар зоорьт багтахгүй талбай", "Сонгосон"], rows)
    total = alts[pick][1]; yard, under = split(total); before = P.groupby("lot").n.cumsum() - P.n; P["n"] = np.clip(yard[P.lot] - before, 0, P.n).astype(int); P = P[P.n > 0].reset_index(drop=True)
    Y = gpd.GeoDataFrame({"kind": "хашаанд", "at": L.lot.to_numpy()[P.lot], "stalls": P.n, "group": P.group, "geometry": trim(P.part.to_numpy(object), P[["x", "y"]].to_numpy(), P.n.to_numpy() * m2)}, geometry="geometry", crs=CRS)
    big = home.assign(row=lot).sort_values("fp").drop_duplicates("row", keep="last").set_index("row").reindex(np.flatnonzero(under > 0)); U = gpd.GeoDataFrame({"kind": "барилгын доор", "at": L.lot.to_numpy()[big.index], "stalls": under[big.index].astype(int), "levels": (under * R.under / fp)[big.index].round(2)}, geometry=sh.points(big.x, big.y), crs=CRS)
    xy, k = sh.get_coordinates(sh.segmentize(Y.geometry.to_numpy(), 4.), return_index=True); z = pd.Series(elev(xy)); z -= z.groupby(k).transform("mean"); Y["drop"] = (z.groupby(k).max() - z.groupby(k).min()).to_numpy(); level = float((z.abs().groupby(k).mean().to_numpy() * Y.area).sum())
    R.kpi("parking_need", "Хэрэгтэй зогсоол", total.sum(), "ш", f"{alts[pick][0]}: байнгын {fmt(use['permanent_share'] * 100)} %, түр {fmt(use['guest_share']['housing'] * 100)} %; үүнээс дэлгүүрт {fmt(shop.sum())}"); R.kpi("parking_street", "Гудамжинд багтах зогсоол", int(K.stalls.sum()), "ш", f"налуу {fmt(flat_max())} %-иас ихгүй хэсэгт; түүнээс эгц тул {steep} зогсоолыг тооцоогүй")
    R.kpi("parking_yard", "Хашааны ил зогсоол", int(Y.stalls.sum()), "ш", f"{len(Y)} хэсэг, {fmt(Y.area.sum())} м² нь хашааны ногоон талбайгаас хасагдана"); R.kpi("parking_under", "Барилгын доорх зогсоол", int(under.sum()), "ш", f"{int((under * R.under > fp).sum())} талбайд нэг давхар зоорь хүрэлцэхгүй, хамгийн олондоо {fmt(float((under * R.under / fp).max()))} давхар")
    R.check("Газар доорх зогсоол, 1000 хүнд", under.sum() / plan.pop * 1000, ">=", "tr.parking_underground", unit="ш"); d = sh.STRtree(np.r_[home.geometry.to_numpy(), plan.kept.geometry.to_numpy()]).query_nearest(Y.geometry.to_numpy(), return_distance=True, all_matches=False)[1]
    want = Y.group.map({r["stalls_max"]: r["housing_m"] for r in lim("tr.parking_window_dist")["rows"] if r["stalls_max"]}).to_numpy()
    if len(Y): R.check("Хашааны зогсоолоос цонх хүртэлх зай, шаардлагад харьцуулсан", float((d / want).min()), ">=", "tr.parking_window_dist", limit=1., where=Y["at"][d < want - .01], total=len(Y))
    R.qty("parking_street", "Гудамжны зогсоол", int(K.stalls.sum()), "ш"); R.qty("parking_yard", "Хашааны ил зогсоол", int(Y.stalls.sum()), "ш", area=float(Y.area.sum())); R.qty("parking_under", "Барилгын доорх зогсоол", int(under.sum()), "ш"); R.qty("parking_level", "Хашааны зогсоолын талбай тэгшлэх ухалт, далан", level, "м³")
    T.park = (rows, pick, hall); return pd.concat([K, Y.drop(columns="group"), U], ignore_index=True)


# ── 8. Сүлжээ ──
def network(T, dead):
    """Нягт, газрын хувь, уулзвар, мухар, ганц гарцтай айл; хөдөлгөөний загварчлалын өмнө бодсон дүн"""
    plan, net, S, E, R, J = T.plan, T.net, T.S, T.E[T.E.cls != "service"], T.R, T.J; area = plan.boundary.area / 1e6; inside = sh.contains(plan.boundary, sh.points(net.xy)); m = net.inside & (net.cls != "service")
    wide = sh.union_all(np.r_[sh.buffer(E.geometry.to_numpy(), E.lane.to_numpy() / 2 + plan.par["scenario"]["land"]["roadMarginM"], cap_style="flat"), sh.buffer(S.geometry.to_numpy(), S.width.to_numpy() / 2, cap_style="flat")])
    T.share = sh.area(sh.intersection(wide, plan.boundary)) / 1e4 / area; T.dense = net.len[m].sum() / 1000 / area; tips = int(((np.bincount(np.r_[net.a, net.b], minlength=net.n) == 1) & inside).sum()); n = int(inside[J.node].sum())
    R.kpi("density", "Гудамжны сүлжээний нягт", T.dense, "км/км²", "гол, туслах, дотоод зам, шинэ гудамж; үйлчилгээний зам ороогүй"); R.kpi("street_share", "Гудамж, замын эзлэх талбай", T.share, "%", "одоогийн замд зорчих хэсэг, хоёр талын 2 м; шинэ гудамжинд зурвасын өргөн")
    R.kpi("junctions", "Уулзварын нягт", n / area, "ш/км²"); R.kpi("dead_share", "Мухар төгсгөл", tips / (tips + n) * 100, "%", f"{tips} мухар, {n} уулзвар")
    core, _ = net.core(np.ones(len(net.len), bool), np.flatnonzero(~inside)); one = ~core[net.a] & ~core[net.b]; comp = connected_components(csr_matrix((np.ones(one.sum()), (net.a[one], net.b[one])), shape=(net.n, net.n)), directed=False)[1]
    node = net.hook(plan.bld.geometry)[0]; hh = np.bincount(comp[node], plan.bld.hh * ~core[node], net.n); T.single = float(hh.max()); R.kpi("single", "Ганц гарцтай шинэ өрх", hh.sum(), "өрх", f"нэг гарцын ард хамгийн олондоо {fmt(T.single)} өрх")
    d = json.loads((ROOT / "web/src/config/planTraffic.json").read_text(encoding="utf8")); q, now = None if plan.variant else d["plans"].get(plan.key, {}).get("sim"), d["now"]["sim"]
    if q:
        note = lambda k: f"одоо {fmt(now[k])}"
        R.kpi("sim_kmh", "Оргил цагийн дундаж хурд, загварчлалаар", q["kmh"], "км/ц", note("kmh")); R.kpi("sim_stopped", "Оргил цагт зогссон хугацаа, загварчлалаар", q["stopped"], "%", note("stopped"))
        R.kpi("sim_trip", "Гэрээс гол замын гарц хүртэл, загварчлалаар", q["tripMin"], "мин", note("tripMin")); R.kpi("sim_served", "Оргил цагт гарч чадсан машин, загварчлалаар", q["served"], "%", note("served"))
        R.assume("sim", "Хөдөлгөөний загварчлал: нэг өрхийн машин", d["carsPerHh"], "ш", f"тооллого хийгээгүй: {fmt(d['peakShare'] * 100)} % нь оргил цагт гарна, дамжин өнгөрөх урсгал орц бүрд {d['throughPerEntryH']} машин/ц, {q['runs']} давталтын дундаж")


# ── Нэгтгэл ──
def ends(T, dead, turn):
    """Мухар гудамж, эргэх талбай, уулзварын дүн"""
    net, R, J, par = T.net, T.R, T.J[T.J.new], T.plan.par["scenario"]["land"]; L = np.array([net.len[es].sum() for _, es in dead]); no = np.array([T.no[es[0]] or f"зам {net.sid[es[0]] + 1}" for _, es in dead]); lost = np.array([t is None for t in turn]); most = lim("tr.deadend_max")
    R.kpi("deadends", "Шинэ барилгад үйлчлэх мухар гудамж", len(dead), "ш", f"хамгийн урт нь {fmt(L.max())} м; эргэх талбай {int((~lost).sum())} мухарт багтана")
    R.check("Мухар гудамжны урт", L.max(), "<=", "tr.deadend_max", where=no[L > most], total=len(L)); R.check("Эргэх талбай багтаагүй мухар гудамж", int(lost.sum()), "<=", "tr.turnaround", limit=0, unit="ш", where=no[lost], total=len(L))
    R.qty("turnaround", "Мухар гудамжны эргэх талбай", int((~lost).sum()), "ш", area=float(sum(t.area for t in turn if t)))
    at = lambda m: [T.S.no.iloc[T.S.geometry.distance(sh.points(net.xy[k])).argmin()] for k in J.node[m]]; near, sharp = J.gap < par["junctionGapM"], J.angle < par["junctionDegMin"]
    R.kpi("junction_new", "Шинэ гудамж нийлэх уулзвар", len(J), "ш", f"хөршөөсөө {fmt(par['junctionGapM'])} м-ээс ойр {int(near.sum())}, {fmt(par['junctionDegMin'])}°-аас хурц {int(sharp.sum())}, таван салаатай {int((J.arms > 4).sum())}")
    R.table("junctions", "Засах уулзвар", ["Шинэ гудамж", "Салаа", "Хамгийн хурц өнцөг, °", "Хөрш уулзвар хүртэл, м"], [[s, int(a), g, d] for s, a, g, d in zip(at(near | sharp | (J.arms > 4)), *J[near | sharp | (J.arms > 4)][["arms", "angle", "gap"]].to_numpy().T)])
    return at(near | sharp)


ASSUME = [("stall_w", "Гудамжны дагуух зогсоолын эгнээний өргөн", 2.5, "м", "зэрэгцээ зогсоол; нормын зорчих хэсгийн өргөнд орохгүй"),
          ("stall_l", "Гудамжны дагуух нэг зогсоолын урт", 6., "м", "орж гарах зайтай"),
          ("under", "Барилгын доорх нэг зогсоолд ногдох талбай", 35., "м²", "зам, багана, налуу орц орсон ерөнхий үзүүлэлт"),
          ("fire_w", "Нэг урсгалтай гудамжны зорчих хэсгийн доод өргөн", 3.5, "м", "галын машин нэвтрэх"),
          ("deep", "Тулгуур хана шаардах ухалт, далангийн гүн", 2., "м", "түүнээс гүехэн бол налуу хажуугаар шийднэ"),
          ("ladder", "Өргөгч шаттай машин зогсох зам ханаас хамгийн ихдээ", 9.1, "м", "монгол нормд зөвхөн доод зай бий; жишиг: Сиэтл (b.transport.fire_access)"),
          ("hose", "Намхан (9.1 м хүртэл) барилгад зам хүртэлх зай", 45.7, "м", "өргөгч шат шаардахгүй; жишиг: Сиэтл (b.transport.fire_access)"),
          ("drive", "Дөхөх замын налуугийн тэмдэглэх хязгаар", 10., "%", "жишиг: Сиэтл (b.transport.fire_access)"),
          ("bus_slope", "Автобус явах гудамжны хамгийн их налуу", 6., "%", "туслах гудамжны нормын хязгаартай ижил (БНбД 32-04-06, 2.21); өвлийн горимд тээврийн байгууллага баталгаажуулна"),
          ("route", "Дотоод гудамжаар автобусны шинэ чиглэл нээх доод ашиг", 5., "нэгж хувь", "хамралт үүнээс бага нэмэгдвэл зөвхөн гол, туслах замаар"),
          ("walk", "Алхах хурд, хуурай замд", 1.25, "м/с", "минутад 75 м (params.json-той ижил)"),
          ("ice", "Мөстэй замд алхах хурдны бууралт", .26, "м/с", "жишиг: Тронхейм (b.transport.winter_walking)"),
          ("near", "Нэгдүгээр ээлжийн явган замын хүрээ", 100., "м", "сургууль, цэцэрлэг, буудлаас"),
          ("busy", "Нэгдүгээр ээлжид оруулах явган урсгал", 1000, "хүн", "сургууль, цэцэрлэг, буудал руу энэ замаар явах шинэ оршин суугч"),
          ("kerb", "Замын хашлагаас явган зам хүртэл", .5, "м", "одоогийн зурвас нарийн тул хамгийн бага зай"),
          ("stop", "Буудлаас гарц хүртэлх доод зай", 20., "м", "зорчигч автобусны өмнүүр гарахгүй"),
          ("clear", "Уулзвар, гарцын дэргэд зогсоол тавихгүй зай", 10., "м", "харагдац")]


def build(plan, extra=0., rate=0., yard=.15, gain=300, gap=25.):
    R = Report(plan, "transport", "Авто зам, явган зам, зогсоол", {"extra": extra, "rate": rate, "yard": yard, "gain": gain, "gap": gap}); net, b, S = plan.net, plan.bld, plan.streets.copy()
    for k, *x in ASSUME: setattr(R, k, R.assume(k, *x))
    S["no"], S["norm"] = [f"Ш{i + 1:02d}" for i in range(len(S))], S.cls.map(NORM); T = SimpleNamespace(plan=plan, R=R, net=net, S=S, C={r["key"]: r for r in lim("tr.classes")["rows"]}); T.E, T.old, T.lab = existing(plan); E, new = T.E, net.new
    sections(T); slopes(T, extra)
    T.no = np.full(len(new), "", object); T.no[new], T.no[T.old] = S.no.to_numpy()[net.sid[new]], E.no.to_numpy()[T.lab]; T.lane = np.where(new, S.lane.to_numpy()[np.where(new, net.sid, 0)], 7.); T.served = np.bincount(net.hook(b.geometry)[0], minlength=net.n)
    r = plan.roads[plan.roads.cls != "walk"]; half = r.hw.map(plan.par["roadWidth"]).fillna(plan.par["scenario"]["land"]["serviceRoadM"]).to_numpy() / 2; line, way = r.geometry.to_numpy(), S.geometry.to_numpy()
    T.lanes = np.r_[sh.buffer(line, half, cap_style="flat"), sh.buffer(way, S.lane.to_numpy() / 2, cap_style="flat")]; T.walls = np.r_[b.geometry.to_numpy(), plan.kept.geometry.to_numpy()]
    T.land = np.r_[plan.zones.geometry.to_numpy(), sh.buffer(way, S.width.to_numpy() / 2, cap_style="square"), sh.buffer(line, half + 2, cap_style="square")]
    T.axis = gpd.GeoDataFrame(pd.concat([E.assign(wide=E.lane), S.assign(wide=S.lane + S.park * R.stall_w)], ignore_index=True)[["no", "cls", "wide", "geometry"]], crs=CRS)
    dead = deadends(T); turn = turnarounds(T, dead); T.J = junctions(net); odd = ends(T, dead, turn); X, G = fire(T)
    f, w = read("facilities"), plan.walk; T.home = w.hook(b.geometry)[0]; T.goal = {}
    for k in ("school", "kinder", "bus"):
        q = f[(f.ftype == k) & sh.dwithin(f.geometry.to_numpy(), plan.boundary, 600.)]; n, d = w.nearest(sh.get_coordinates(q.geometry.to_numpy())); T.goal[k] = np.unique(np.r_[n[d < 60], T.home[(b.role == k).to_numpy()]]).astype(int)
    stops, more = transit(T, gain); P = platforms(T, stops, more); T.goal["bus"] = np.r_[T.goal["bus"], stops]
    A = walkways(T, gap); W = stairs(T, A); Z = crossings(T); square = gpd.GeoDataFrame({"road": [T.no[es[0]] for (_, es), t in zip(dead, turn) if t]}, geometry=[t for t in turn if t], crs=CRS)
    K = parking(T, G, square.geometry.to_numpy(), Z, P, rate, yard); network(T, dead)
    layers(T, X, square, P, A, W, Z, K); words(T, A, W, Z, len(P)); levers(T, odd)
    return R


def layers(T, X, square, P, A, W, Z, K):
    """Зургийн давхарга, гудамжны талбайн тоо хэмжээ"""
    S, E, R, C = T.S, T.E, T.R, T.C; name = lambda k: C[k]["name"]; way = {"arterial": "гол, туслах зам", "local": "дотоод гудамж"}
    for c, s in S.groupby("cls", sort=False): R.qty(f"street_{c}", f"{LABEL[c].capitalize()}: зорчих хэсэг, зогсоол", float((s.len * (s.lane + s.park * R.stall_w)).sum()), "м²", len=float(s.len.sum()), walk=float((s.len * s.walks * C[NORM[c]]["sidewalk_m"]).sum()), green=float((s.len * s.walks * s.strip).sum()))
    R.layer("street_class", S.assign(norm_cls=S.norm.map(name), ok=S.ok & (S.need <= S.width + 1e-6))[["no", "cls", "norm_cls", "width", "need", "lane", "park", "len", "slope", "slope_nat", "slope_max", "depth", "ok", "geometry"]], new=True)
    R.layer("street_class", E[E.cls != "service"].assign(cls=E.hw, norm_cls=E.norm.map(name))[["no", "cls", "norm_cls", "lane", "len", "slope", "steep", "slope_max", "ok", "geometry"]], new=False)
    R.layer("sidewalk_new", A.assign(cls=A.cls.map(way))[["road", "cls", "side", "width", "len", "fence", "people", "priority", "geometry"]]); R.layer("stair", W); R.layer("crossing", Z)
    R.layer("turnaround", square); R.layer("driveway", X); R.layer("bus_stop_new", P); R.layer("parking", K)


def words(T, A, W, Z, stops):
    """Дүгнэлт, асуулт, жишиг"""
    S, R = T.S, T.R; k = {q["key"]: q["value"] for q in R.d["kpi"]}; radius = lim("tr.bus_radius")
    R.say(f"{len(S)} шинэ гудамжны {k['slope_new']}-ийн газар нормын хязгаараас эгц. {fmt(S.cut.sum())} м³ ухалт, {fmt(S.fill.sum())} м³ далангаар засахад {int((~S.ok).sum())} гудамж хэтэрсэн хэвээр үлдэнэ.")
    R.say(f"Одоогийн гол, туслах, дотоод замын хоёр талын {fmt(k['walk_missing'])} км-т явган зам бүртгэгдээгүй. Эхний ээлжид {fmt(k['walk_first'])} км явган зам, {len(Z)} гарц, эгц {len(W)} хэсэгт шат санал болгов.")
    R.say(f"Галын машин гудамжаар шинэ барилгын {fmt(float(100 - T.far0))} %-д, {fmt(k['driveway'])} км дөхөх зам нэмбэл {fmt(k['fire_ok'])} %-д хүрнэ.")
    R.say(f"Буудал {fmt(radius)} м дотор байх шинэ оршин суугч {fmt(k['bus_before'])} %; {stops} буудал нэмбэл {fmt(k['bus_after'])} %, өвлийн мөстэй замд {fmt(k['bus_winter'])} %.")
    R.say(f"Нормоор {fmt(k['parking_need'])} зогсоол хэрэгтэй: гудамжинд {fmt(k['parking_street'])}, хашаанд {fmt(k['parking_yard'])}, барилгын доор {fmt(k['parking_under'])}.")
    un = "b.transport.unhabitat_streets"; R.world("Гудамжны сүлжээний нягт", k["density"], "км/км²", un, "Гудамжны сүлжээний нягтын доод хэмжээ"); R.world("Гудамж, замд ногдох газар", k["street_share"], "%", un, "Гудамж, замд өгөх газрын доод хувь", "Жишигт ил зогсоол орсон")
    R.world(f"Буудал {fmt(radius)} м дотор байх шинэ оршин суугч", k["bus_after"], "%", "b.transport.ub_bus_access", "Буудлаас 500 м дотор", "Жишиг нь 500 м дотор амьдардаг Улаанбаатарын хүн ам"); R.world("Засалтын дараах хамгийн эгц шинэ гудамж", float(S.slope.max()), "%", "b.transport.edmonton_streets", "онцгой үеийн дээд налуу", "Хүйтэн, мөстэй хотын хязгаар")
    R.world("Ганц гарцтай хэсэгт амьдрах хамгийн олон айл", T.single, "өрх", "b.transport.fire_access", "Автомат унтраагуургүй бол хоёр орц шаардах")
    R.ask("Одоогийн замд бүртгэгдээгүй явган зам газар дээр бий юу? Эхний ээлжийн замуудыг газар дээр нь шалгаж өгнө үү.", "Нийслэлийн авто замын байгууллага", "зураглалд алга гэдэг нь газар дээр байхгүй гэсэн баталгаа биш")
    R.ask(f"Шинэ дотоод гудамжаар автобусны чиглэл нэмэх үү? Нэмэх {stops} буудлын байршлыг хянуулна.", "Нийтийн тээврийн байгууллага", "чиглэл, давтамж мэдэгдэхгүй, зөвхөн алхах зайгаар тооцов")
    R.ask("Зогсоолын хэрэгцээг нормоор авах уу, өрхийн бодит машинаар авах уу?", "захиалагч", "барилгын доорх зогсоолын өртөг энэ шийдвэрээс шууд хамаарна; хувилбарын хүснэгтийг үзнэ үү")


def levers(T, odd):
    """Зөрчил бүрийг юугаар засахыг санал болгоно"""
    R, S, scen = T.R, T.S, T.plan.scen; bad, rows = {c["title"]: c for c in R.d["checks"] if c["verdict"] == "Зөрсөн"}, []
    steep = S[~S.ok]; vary = f"python -B planning/variant.py --params {scen}"
    if len(steep): rows.append(["Дагуу налуу хэтэрсэн гудамж", f"{', '.join(steep.no.iloc[:8])} гудамжийг хэвгийг ташуу дагуулж татах, эсвэл уулын нөхцөлийн нэмэлтийг хэрэглэх", f"python -B planning/transport.py --plan {scen} --site {T.plan.site} --extra 2", "үлдсэн эгц хэсэг цөөрнө"])
    if any("Мухар" in k or "Эргэх" in k for k in bad): rows.append(["Мухар гудамж", "мухрыг хөрш гудамжтай холбох эсвэл үзүүрт нь эргэх талбай үлдээх", vary, "мухар гудамж, гал унтраах машины ухралт багасна"])
    if odd: rows.append(["Хэт ойр, хурц өнцөгтэй уулзвар", f"{', '.join(dict.fromkeys(odd))[:120]} гудамжны салаалах цэгийг шилжүүлэх", vary, "уулзварын харагдац сайжирна"])
    if any("зогсоол" in k for k in bad): rows.append(["Зогсоол", "хашааны зогсоолыг цонхноос холдуулах, үлдсэнийг барилгын доор шилжүүлэх", f"python -B planning/transport.py --plan {scen} --site {T.plan.site} --yard 0.1", "хашааны ногоон талбай хадгалагдана, зоорийн өртөг өснө"])
    if rows: R.table("levers", "Засах арга", ["Зөрчил", "Юуг өөрчлөх", "Команд", "Хүлээгдэх үр дүн"], rows)


if __name__ == "__main__":
    main("transport", __doc__, build, OPTIONS)
