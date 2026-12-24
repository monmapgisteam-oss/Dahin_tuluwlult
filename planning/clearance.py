"""Газар чөлөөлөлт, нүүлгэн шилжүүлэлт, үе шат: эрх → зөвшөөрөл → үе шат, дараалал → солих байр → олговор → буулгалт → эмзэг өрх.

  python -B planning/clearance.py --plan soft --site A [--share 60 --flat 50] [--phases 5 --step 12] [--order few]

Тооцооны дараалал
  1. Эрх: чөлөөлөх нэгж талбар бүрийг эрх × төлөв × эзэмшигчээр нь хуулийн дэглэмд хуваарилна. Цуцлагдсан, хугацаа дууссан, бүртгэлгүй
     гэдгийг «эрхгүй» гэж дүгнэхгүй, нягтлах жагсаалтад оруулна.
  2. Нэгж: төлөвлөх газрыг шинэ гудамж, барилгажих талбайгаар хувааж, нэг хашаанд хоёр өөр барилгын талбай орвол нэгтгэнэ
     (хашааг үе шатаар таслахгүй).
  3. Үе шат: гудамжаар залгаа нэгжүүдийг барилгын хэмжээгээр ойролцоо тэнцүү 4–6 хэсэгт олон янзаар хувааж үзнэ.
  4. Дараалал: үе шатны боломжит бүх эрэмбийг сараар дуурайж бодоод «хүн·сар» индекс хамгийн бага эрэмбийг авна:
     түр байранд амьдрах хүн·сар + цэцэрлэг, сургуулийн суудалгүй хүүхэд·сар + хуучин гэртээ хүлээх хүн·сар × WAIT.
  5. Гудамж, нэгж талбар, өрхийг үе шатанд нь эцэслэн хуваарилж, солих байр, олговор, буулгалт, эмзэг өрхийг тооцно.
Нэгж үнэ web/src/lib/cost.ts-ээс (бүгд ТААМАГЛАЛ). Өрхийн тоо нь байшин, гэрийн тооноос гаргасан ойролцоо тоо, тооллого биш.
"""
import math, re
from itertools import permutations

import geopandas as gpd, numpy as np, pandas as pd, shapely as sh
from scipy.sparse.csgraph import breadth_first_order, connected_components, dijkstra, minimum_spanning_tree

import norms
from lib import CRS, HH, NET_RATIO, ROOT, UNIT_M2, Report, csr_matrix, ctx, fmt, lim, main

TRY = [(k, s) for s in (12, 24) for k in (4, 5, 6)]     # (үе шатны тоо, эхлэх зай сараар): чөлөөлөлт зөвхөн зун тул 12-ын үржвэр
DIVIDE, STARTS, SPREAD, MIX = 400, 8, .2, 8              # санамсаргүй хуваалт; сайжруулах эхлэл; үе шатны барилгын хэмжээний зөрүү; айлтай ба сул газрын заагаар таслах жин
EDGE, SAME = 150., 1.05                                 # залгаа хоёр нэгжийг салгах бүрд нэмэх хүн·сар (үе шат цомхон гарна); индексийн ийм зөрүүг адил гэж үзнэ
WAIT = .1                                               # хуучин гэртээ хүлээх 1 сар = түр байрны 0.1 сар (ТААМАГЛАЛ)
TOUCH = 20.                                             # м²: үүнээс их давхцвал тухайн барилгын талбай, гудамжид хашаа хэрэгтэй

OPTIONS = [("share", 0., "тэндээ баригдах байр сонгох өрхийн хувь (0 = cost.ts)"),
           ("flat", 0., "нэг өрхөд солих байрны талбай, м² (0 = cost.ts)"),
           ("phases", 0, "үе шатны тоо (0 = 4, 5, 6-аас сонгоно)"),
           ("step", 0, "үе шат эхлэх зай, сар (0 = 12, 24-өөс сонгоно)"),
           ("months", 0, "чөлөөлснөөс хойш байр ашиглалтад орох хугацаа, сар (0 = cost.ts)"),
           ("order", "best", "дараалал: best — оновчилсон, few — цөөн өрхтэйгөөс, number — бүсийн дугаараар"),
           ("pace", 1400., "жилд ашиглалтад оруулж чадах байрны дээд тоо"),
           ("waste", 1., "буулгасан 1 м² барилгаас гарах хог хаягдал, т")]

REGIME = {"own": "Өмчлөх эрх хүчинтэй", "poss": "Эзэмших эрх хүчинтэй", "use": "Ашиглах эрх", "check": "Шинэчлэх, төсөл, тодорхойгүй төлөвтэй",
          "lapsed": "Цуцлагдсан, хугацаа дууссан", "none": "Нэгж талбарын бүртгэлгүй өрх", "land": "Нэгж талбарын бүртгэлгүй газар"}


# ── Өгөгдөл ──
def prices():
    """web/src/lib/cost.ts → нэгж үнэ (ам.доллар), анхдагч параметр: вэбийн төсөвтэй нэг эх."""
    t = (ROOT / "web/src/lib/cost.ts").read_text(encoding="utf8")
    usd = {k: float(v.replace("_", "")) for k, v in re.findall(r'\{ k: "(\w+)", label: .*?usd: ([\d_.]+) \}', t)}
    return usd, {k: float(v) for k, v in re.findall(r"(\w+): ([\d.]+)", re.search(r"DEFAULT_COST: CostParams = \{(.*?)usd:", t, re.S)[1])}


def parcels(plan):
    p = plan.gone["p"].reset_index(drop=True)
    p["regime"] = np.select([p.status.isin(["Цуцлагдсан", "Хугацаа дууссан"]), p.status != "Хүчинтэй", p.right == "өмчлөх", p.right == "эзэмших"],
                            ["lapsed", "check", "own", "poss"], "use")
    return p


def homes(plan):
    """Чөлөөлөх айлууд: нэг байшин, нэг гэр = нэг өрх. at — нэгж талбарын мөр, −1 бол бүртгэлтэй нэгж талбаргүй."""
    b, g, p = plan.gone["b"], plan.gone["g"], plan.gone["p"]
    b = b[b.hh > 0]
    h = gpd.GeoDataFrame({"m2": np.r_[b.gfa, np.zeros(len(g))], "ger": np.r_[np.zeros(len(b), bool), np.ones(len(g), bool)]},
                         geometry=np.r_[b.geometry.representative_point(), g.geometry.representative_point()], crs=CRS)
    h["at"] = pd.Index(p.pid).get_indexer(np.r_[b.pid.fillna(-1), g.pid.fillna(-1)])
    h["flood"] = sh.intersects(plan.flood, h.geometry.to_numpy())
    return h


# ── Үе шатны нэгж ──
def touch(a, b, least=TOUCH):
    """least м²-ээс их давхцсан хосууд → a, b-ийн мөр (a бүрийн хамгийн их давхцал эхэнд)"""
    i, j = sh.STRtree(b).query(a, predicate="intersects")
    s = sh.area(sh.intersection(a[i], b[j])); o = np.lexsort((-s, i)); o = o[s[o] > least]
    return i[o], j[o]


def cells(plan, sites):
    """Төлөвлөх газар → шинэ гудамжаар хуваасан хэсэг → хэсэг доторх барилгын талбай (sites) бүрд ойр газар. → полигон, бүсийн дугаар, талбай бүрийн мөр"""
    z = plan.zones.dissolve("zid")
    parts, zi = sh.get_parts(sh.difference(z.geometry.to_numpy(), sh.union_all(sh.buffer(plan.streets.geometry.to_numpy(), .1))), return_index=True)
    at, out, zid, of = sh.STRtree(parts).nearest(sh.point_on_surface(sites)), [], [], np.zeros(len(sites), int)
    for k, g in enumerate(parts):
        s = np.flatnonzero(at == k)
        if len(s) < 2:
            v = [g]
        else:                                                        # Вороной хуваалт; координатыг жижигсгэж нарийвчлалыг хадгална
            o = sh.get_coordinates(sh.centroid(g))[0]
            xy, own = sh.get_coordinates(sh.segmentize(sh.buffer(sites[s], -.5), 6.), return_index=True)
            xy = (xy - o).round(2); _, i = np.unique(xy, axis=0, return_index=True)
            v = sh.get_parts(sh.voronoi_polygons(sh.multipoints(xy[i]), extend_to=sh.transform(g.envelope, lambda q: q - o), ordered=True))
            v = sh.intersection(sh.make_valid(sh.transform(v, lambda q: q + o)), g)
            v = [sh.union_all(v[own[i] == q], grid_size=.01) for q in range(len(s))]
        of[s] = np.arange(len(out), len(out) + len(s)); out += v; zid += [z.index[zi[k]]] * len(v)
    return np.array(out, object), np.array(zid, float), of


def units(plan, p, h):
    """Үе шатанд хуваах хамгийн жижиг нэгж: хашааг таслахгүй, гудамжаар хүрээлэгдсэн газар. → нэгж бүрийн тоо хэмжээ; нэгж талбар, барилга, айлын нэгж; геометрийн бүрдэл"""
    b, P, lots = plan.bld, p.geometry.to_numpy(), plan.lots.geometry.to_numpy()
    fp = b.geometry.to_numpy()
    sites = np.r_[lots, fp[sh.distance(fp, sh.union_all(lots)) > 0]]                    # зарим цэцэрлэг барилгажих талбайгаас гадуур, өөрийн бүстэй
    c, zid, of = cells(plan, sites)
    rest = sh.difference(c, sh.union_all(P, grid_size=.01))
    i0, j0 = touch(P, c, 0.); cell = np.full(len(P), -1); cell[i0[::-1]] = j0[::-1]    # хамгийн их давхцсан хэсэгт
    i, j = touch(P, sites); full = sh.area(rest[j0]) < 1                               # бүхэлдээ хашаанд орсон хэсгийг тэр хашааны нэгжид
    A, B = np.r_[cell[i], cell[i0[full]]], np.r_[of[j], j0[full]]
    n, lab = connected_components(csr_matrix((np.ones(len(A)), (A, B)), shape=(len(c), len(c))), directed=False)
    own, inside = lab[cell], sh.intersection(P, sh.union_all(plan.zones.geometry.to_numpy()))
    U = np.array([sh.union_all(np.r_[rest[lab == u], inside[own == u]], grid_size=.01) for u in range(n)], object)
    bld = lab[of][sh.STRtree(sites).nearest(b.geometry.representative_point().to_numpy())]
    home = np.where(h["at"] >= 0, own[h["at"]], sh.STRtree(U).nearest(h.geometry.to_numpy()))
    count = lambda v: np.bincount(bld, v, n)
    T = pd.DataFrame({"geo": U, "area": sh.area(U), "zid": np.bincount(lab, zid * sh.area(c), n) / np.bincount(lab, sh.area(c), n), "hh": np.bincount(home, minlength=n),
                      "flats": count(b.hh), "gfa": count(b.gfa), "kinder": count(np.where(b.role == "kinder", b.seats, 0)), "school": count(np.where(b.role == "school", b.seats, 0))})
    return T, {"unit": U, "parcel": own, "bld": bld, "home": home, "cell": lab, "rest": rest, "inside": inside}


def gaps(plan, U, near=15., close=40.):
    """Нэгж хоорондын гудамжаар явах зай → граф: close м-ээс ойр нэгжүүд залгаа; тусгаарлагдсан бүлгийг хамгийн богино замаар холбоно."""
    net = plan.net
    i, j = sh.STRtree(sh.points(net.xy)).query(U, predicate="dwithin", distance=near)
    front = [j[i == u] if (i == u).any() else net.nearest(sh.get_coordinates(sh.centroid(U[u])))[0] for u in range(len(U))]
    at = np.r_[0, np.cumsum([len(f) for f in front])[:-1]]; every = np.concatenate(front)
    D = np.stack([np.minimum.reduceat(net.dist(f)[every], at) for f in front]); D = np.minimum(D, D.T)
    D[~np.isfinite(D)] = 1e4; np.fill_diagonal(D, 0)
    M = minimum_spanning_tree(csr_matrix(np.triu(D + 1, 1))).toarray(); M = np.maximum(M, M.T)
    return D, np.where((D <= close) | (M > 0), D + 5, 0) * (1 - np.eye(len(U)))


# ── Үе шат ──
def divide(G, size, k, rng):
    """Нэг санамсаргүй хуваалт: санамсаргүй модноос size-ийн 1/k-тэй тэнцүү салааг ээлжлэн тасална, тиймээс хэсэг бүр залгаа. → нэгж бүрийн хэсэг эсвэл None"""
    lab, left = np.zeros(len(size), int), np.arange(len(size))
    for q in range(k - 1, 0, -1):
        want = size[left].sum() / (q + 1)
        for _ in range(10):
            W = np.triu(G[np.ix_(left, left)] * rng.random((len(left), len(left))))
            o, pre = breadth_first_order(minimum_spanning_tree(csr_matrix(W)), 0, directed=False)
            s = size[left].copy()
            for v in o[:0:-1]: s[pre[v]] += s[v]
            ok = np.flatnonzero(np.abs(s - want) <= SPREAD * want); ok = ok[ok != 0]
            if len(o) == len(left) and len(ok): break
        else:
            return None
        cut = np.zeros(len(left), bool); cut[rng.choice(ok)] = True
        for v in o[1:]: cut[v] |= cut[pre[v]]
        lab[left[cut]] = q; left = left[~cut]
    return lab


def simulate(D, F, seats, step, months):
    """Сараар дуурайна. Мөр бүр нэг хувилбар, багана нь үе шат, ажлын дарааллаар: D — байр сонгосон өрх, F — шинэ байр, seats — цэцэрлэг, сургуулийн суудал.
    Өрх үе шат нь эхлэхэд хашаагаа чөлөөлнө: бэлэн байр байвал шууд нүүж, үгүй бол хамгийн түрүүнд ашиглалтад орох байр хүртэл түр байранд амьдарна.
    Суудлын хоцрогдол: ашиглалтад орсон байрны хувьд ногдох суудлаас (загварын нийт суудал × байрны хувь) дутсан нь."""
    dt = math.gcd(int(step), int(months)); start = np.arange(D.shape[1]) * step; t = np.arange(0, start[-1] + months, dt)
    go, done = (t >= start[:, None]) * 1., (t >= start[:, None] + months) * 1.
    out, ready, total = D @ go, F @ done, lambda v: v.sum(1)[:, None]
    wait = np.maximum(0, out - ready); temp = wait.sum(1) * dt
    late = (total(D) - np.minimum(out, ready)).sum(1) * dt
    miss = sum(np.maximum(0, total(s) * ready / total(F) - s @ done).sum(1) for s in seats) * dt
    twice = np.minimum(D, wait[:, start // dt])                                         # чөлөөлөх өдрөө байр олдоогүй өрх хоёр удаа нүүнэ
    return {"temp": temp, "twice": twice, "late": late, "miss": miss, "peak": wait.max(1), "index": HH * temp + miss + WAIT * HH * late}


def search(T, G, k, share, months, steps):
    """k үе шатны хуваалт, эрэмбэ: санамсаргүй DIVIDE хуваалтын шилдэг STARTS-аас эхэлж, заагийн нэгжийг хөрш үе шатанд нь нэг нэгээр шилжүүлж сайжруулна.
    Зорилго = индекс + EDGE × өөр үе шатанд салсан залгаа хосын тоо. → {step: (зорилго, хуваалт, эрэмбэ)}"""
    rng, E, orders = np.random.default_rng(k), np.eye(k), np.array(list(permutations(range(k))))
    near = np.divide(5., G, out=np.zeros_like(G), where=G > 0); cut = lambda lab: (near * (lab[:, None] != lab)).sum() / 2
    busy = (T.hh / (T.hh + T.flats + 1e-9)).to_numpy(); W = G * (1 + MIX * np.abs(busy[:, None] - busy))      # айлтай ба сул нэгжийн заагаар таслах магадлал их
    size = (T.gfa + .05 * T.area).to_numpy(); low, high = size.sum() / k * (1 - SPREAD), size.sum() / k * (1 + SPREAD)      # барилгагүй ногоон бүсэд ч ажил бий
    V = np.stack([T.hh * share / 100, T.flats, T.kinder, T.school]); score = lambda X, s: simulate(X[0], X[1], X[2:], s, months)["index"]

    def rank(lab, s):                                                                   # хуваалтын хамгийн сайн эрэмбэ
        r = score((V @ E[lab])[:, orders], s); return float(r.min()) + EDGE * cut(lab), orders[r.argmin()], lab

    def better(J, o, lab, s):                                                           # заагийн нэг нэгжийг шилжүүлсэн хамгийн сайн хуваалт
        w, vol = near @ E[lab], size @ E[lab]; u, q = np.nonzero((w > 0) & (E[lab] == 0))
        ok = (vol[lab[u]] - size[u] >= low) & (vol[q] + size[u] <= high); u, q = u[ok], q[ok]
        X = (V @ E[lab])[:, None] + V[:, u, None] * (E[q] - E[lab[u]])
        r = score(X[:, :, o], s) + EDGE * (cut(lab) + w[u, lab[u]] - w[u, q])
        for i in np.argsort(r):
            if r[i] > J - 1: break
            new = lab.copy(); new[u[i]] = q[i]
            if connected_components(csr_matrix((near > 0) & (new[:, None] == new)), directed=False)[0] == k: return rank(new, s)
    labs = list({v.tobytes(): v for v in (divide(W, size, k, rng) for _ in range(DIVIDE)) if v is not None}.values()); best = {}
    for s in steps:
        for x in sorted((rank(v, s) for v in labs), key=lambda x: x[0])[:STARTS]:
            while y := better(*x, s): x = y
            best[s] = min(best.get(s, x), x, key=lambda x: x[0])
    return {s: (J, lab, o) for s, (J, o, lab) in best.items()}


def stage(plan, p, h, own, ph, k):
    """Нэгж бүрийн үе шат (ph) → шинэ гудамжны ирмэг, нэгж талбар, айл, барилга бүрийн үе шат.
    Гудамж үйлчлэх барилгынхаа хамгийн эрт үе шатанд орно; тухайн үе шатны барилга одоогийн замтай холбогдоход дутах хэсгийг урьдчилж барина.
    Хашааг доогуур нь гарах гудамжны үе шатнаас хоцроохгүй чөлөөлнө."""
    net, b = plan.net, ph[own["bld"]]
    e = np.flatnonzero(net.new); seg = sh.linestrings(np.stack([net.xy[net.a[e]], net.xy[net.b[e]]], 1))
    fp = plan.bld.geometry.to_numpy(); node = net.hook(fp)[0]
    i, j = sh.STRtree(fp).query(seg, predicate="dwithin", distance=30.)
    road = np.full(len(net.len), -1); road[e] = ph[sh.STRtree(own["unit"]).nearest(seg)]; road[e[i]] = k; np.minimum.at(road, e[i], b[j])      # 30 м дотор барилгагүй бол ойрын нэгжийнхээ үе шатанд
    old = np.unique(np.r_[net.a[~net.new], net.b[~net.new]])
    for q in range(k):                                                                  # барилга → одоогийн зам: баригдсан гудамжаар үнэгүй, баригдаагүйгээр уртаар
        _, pre, _ = dijkstra(net.graph(np.where(road > q, net.len, 1e-3 * net.len)), indices=old, min_only=True, return_predecessors=True)
        for v in np.unique(node[b == q]):
            while pre[v] >= 0:
                x = net.key[(int(min(v, pre[v])), int(max(v, pre[v])))]; road[x] = min(road[x], q); v = pre[v]
    surf = sh.buffer(seg, plan.streets.width.to_numpy()[net.sid[e]] / 2, cap_style="flat")
    P = p.geometry.to_numpy(); i, j = sh.STRtree(surf).query(P, predicate="intersects")
    under = np.zeros((len(P), k)); np.add.at(under, (i, road[e[j]]), sh.area(sh.intersection(P[i], surf[j])))
    lot = np.minimum(ph[own["parcel"]], np.where(under > TOUCH, np.arange(k), k).min(1))
    home = np.where(h["at"] >= 0, lot[h["at"]], ph[own["home"]])
    i, j = sh.STRtree(surf).query(h.geometry.to_numpy(), predicate="intersects"); np.minimum.at(home, i, road[e[j]])
    return {"road": road, "lot": lot, "home": home, "bld": b, "node": node, "km": np.bincount(road[e], net.len[e], k) / 1000}


def programme(plan, p, h, own, lab, o, share, step, months):
    """Хуваалт (lab), эрэмбэ (o) → эцсийн хуваарилалт, дуурайлт. Үр дүнгийн массивууд ажлын дарааллаар (0 = эхний үе шат)."""
    k, b = len(o), plan.bld; ph = np.empty(k, int); ph[o] = np.arange(k); ph = ph[lab]
    S = stage(plan, p, h, own, ph, k)
    H = np.bincount(S["home"], minlength=k); Q = np.diff(np.round(np.cumsum(np.r_[0, H]) * share / 100))      # бүхэл өрхөөр, нийлбэр хадгалагдана
    F, K, C = (np.bincount(S["bld"], v, k) for v in (b.hh, np.where(b.role == "kinder", b.seats, 0), np.where(b.role == "school", b.seats, 0)))
    r = simulate(Q[None], F[None], (K[None], C[None]), step, months)
    return S | {q: v[0] for q, v in r.items()} | {"ph": ph, "H": H, "Q": Q, "F": F, "kinder": K, "school": C, "k": k, "step": step, "total": (k - 1) * step + months}


def phasing(plan, R, p, h, share, phases, step, months, order, pace):
    """Үе шатны тоо, зай, дарааллын хувилбаруудыг бүтнээр нь бодож сонгоно. → сонгосон хөтөлбөр"""
    T, own = units(plan, p, h); D, G = gaps(plan, T.geo.to_numpy()); alts = []
    for k in ([phases] if phases else sorted({k for k, _ in TRY})):
        for s, (_, lab, o) in search(T, G, k, share, months, [step] if step else sorted({s for _, s in TRY})).items():
            alts.append((programme(plan, p, h, own, lab, o, share, s, months), lab, o))
    yearly = lambda S: S["F"].max() * 12 / S["step"]
    fits = [a for a in alts if yearly(a[0]) <= pace] or [min(alts, key=lambda a: yearly(a[0]))]
    least = min(a[0]["index"] for a in fits)
    best, lab, o = min((a for a in fits if a[0]["index"] <= SAME * least), key=lambda a: (a[0]["twice"].sum(), a[0]["index"]))      # индекс бараг адил бол хоёр удаа нүүх өрх цөөн нь
    n = best["Q"].sum(); once = n * months
    line = lambda S: [S["twice"].sum(), S["temp"], 100 * (1 - S["twice"].sum() / n), S["miss"], S["late"] / n, S["index"] / 1000]
    R.table("programme", "Үе шатны тоо, зайн хувилбарууд", ["Үе шатны тоо", "Эхлэх зай, сар", "Нийт хугацаа, сар", "Жилд ашиглалтад орох байр, дээд тал", "Түр байранд орох өрх", "Түр байр, өрх·сар",
            "Шууд нүүх өрх, %", "Суудлын хоцрогдол, хүүхэд·сар", "Шинэ байр хүртэл дундаж, сар", "Индекс, мянган хүн·сар", "Сонгосон"],
            [[S["k"], S["step"], S["total"], yearly(S), *line(S), "✓" if S is best else ""] for S, _, _ in alts])
    k = best["k"]; hh, zid = np.bincount(lab, T.hh, k), np.bincount(lab, T.zid * T.area, k) / np.bincount(lab, T.area, k)
    ways = {"best": ("Оновчилсон", o), "few": ("Цөөн өрхтэйгөөс", np.argsort(hh, kind="stable")), "number": ("Бүсийн дугаараар", np.argsort(zid, kind="stable"))}
    runs = {w: best if w == "best" else programme(plan, p, h, own, lab, q, share, best["step"], months) for w, (_, q) in ways.items()}
    S = runs[order]; no = np.empty(k, int); no[ways[order][1]] = np.arange(1, k + 1)
    R.table("orders", "Үе шатны дарааллын харьцуулалт", ["Дараалал", "Үе шатууд", "Түр байранд орох өрх", "Түр байр, өрх·сар", "Шууд нүүх өрх, %", "Суудлын хоцрогдол, хүүхэд·сар", "Шинэ байр хүртэл дундаж, сар",
            "Индекс, мянган хүн·сар", "Сонгосон"],
            [[name, " – ".join(map(str, no[q])), *line(runs[w]), "✓" if w == order else ""] for w, (name, q) in ways.items()] + [["Бүгдийг нэг дор, үе шатгүй", "—", n, once, 0, 0, months, HH * once * (1 + WAIT) / 1000, ""]])
    p["phase"], h["phase"] = S["lot"] + 1, S["home"] + 1
    return S | {"T": T, "own": own, "gap": D, "once": once, "n": n}


# ── Эрх, олговор ──
BASIS = {"own": "зах зээлийн дундаж үнэ", "poss": "Засгийн газрын суурь үнэ", "use": "газрын олговоргүй", "check": "бүртгэлээр тогтооно", "lapsed": "бүртгэлээр тогтооно", "none": "хуулиар тоогүй; дэмжлэгийг төсөл шийднэ", "land": "олговоргүй"}


def worth(plan, p, u):
    """Нэгж талбар бүрийн газар + байшингийн үнэлгээ, ам.доллар. Вэбийн төсөвтэй (cost.ts) нэг томьёо, нэг үнэ."""
    b = plan.gone["b"]; at = pd.Index(p.pid).get_indexer(b.pid.fillna(-1)); house = (b.ug == "house").to_numpy(); n = len(p)
    m = house & (at >= 0); two = np.zeros(n, bool); two[at[m & (b.floors >= 2).to_numpy()]] = True
    own = (p.right == "өмчлөх").to_numpy(); area = p.area_m2.to_numpy()
    return area * (np.where(own, u["landOwn"], u["landPoss"]) + two * u["land2F"]), np.bincount(at[m], b.gfa.to_numpy()[m], n) * u["house"]


def build(plan, share=0., flat=0., phases=0, step=0, months=0, order="best", pace=1400., waste=1.):
    R = Report(plan, "clearance", "Газар чөлөөлөлт, үе шат", {"share": share, "flat": flat, "phases": phases, "step": step, "months": months, "order": order, "pace": pace, "waste": waste})
    u, c = prices(); bn = c["rate"] / 1e9; why = "web/src/lib/cost.ts-ийн анхдагч утга"
    share = R.assume("share", "Тэндээ баригдах байраар солих өрх", share or c["inKindShare"], "%", why + "; өрхийн судалгаагаар солино"); flat = R.assume("flat", "Нэг өрхөд солих байрны талбай", flat or c["inKindM2"], "м²", why)
    months = int(R.assume("months", "Чөлөөлснөөс байр ашиглалтад орох хүртэл", int(months or c["rentMonths"]), "сар", why)); R.assume("pace", "Жилд ашиглалтад оруулж чадах байр", pace, "байр", "гүйцэтгэгчийн хүчин чадал; тендерээр тодорно")
    R.assume("price", "Шинэ байрны үнэ", c["priceRes"] * c["rate"] / 1e6, "сая ₮/м²", why); R.assume("waste", "Буулгасан 1 м² барилгаас гарах хаягдал", waste, "т", "норм нь бүхэлд нь буулгах ажлыг тусад нь төсөвлөхийг шаарддаг, тоо өгөөгүй")
    p, h = parcels(plan), homes(plan); p["area_m2"] = p.geometry.area; land, house = worth(plan, p, u); value = land + house; at = h["at"].to_numpy()
    S = phasing(plan, R, p, h, share, phases, step, months, order, pace); k, own, hh = S["k"], S["own"], np.bincount(at[at >= 0], minlength=len(p)); b = plan.gone["b"]
    # Эрхийн дэглэм
    rows = [[REGIME[r], int(m.sum()), p.area_m2[m].sum() / 1e4, int(hh[m].sum()), value[m].sum() * bn, BASIS[r]] for r in ("own", "poss", "use", "check", "lapsed") if (m := (p.regime == r).to_numpy()).any()]
    R.table("rights", "Эрхийн нөхцөлөөр", ["Эрхийн нөхцөл", "Нэгж талбар", "Талбай, га", "Өрх", "Газар, байшингийн үнэлгээ, тэрбум ₮", "Газрын үнийн үндэс"], rows + [[REGIME["none"], "—", "—", int((at < 0).sum()), "—", BASIS["none"]]])
    firm = p.regime.isin(["own", "poss"]); doubt = p.regime.isin(["lapsed", "check"]); need, need2 = (math.ceil(firm.sum() * lim(x) / 100) for x in ("cl.consent", "cl.consent_special"))
    R.kpi("parcels", "Чөлөөлөх нэгж талбар", len(p), "ш", f"{fmt(p.area_m2.sum() / 1e4)} га; гэр хорооллын бус {int((~p.grp.isin(['ger', 'amin'])).sum())}"); R.kpi("homes", "Нүүх өрх", len(h), "өрх", f"ойролцоогоор {fmt(len(h) * HH)} хүн; бүртгэлтэй нэгж талбаргүй {int((at < 0).sum())} өрх. Тооллого биш")
    R.kpi("doubt", "Эрхийг нь нягтлах нэгж талбар", int(doubt.sum()), "ш", f"цуцлагдсан, хугацаа дууссан {int((p.regime == 'lapsed').sum())}, тодорхойгүй {int((p.regime == 'check').sum())}; {int(hh[doubt].sum())} өрх амьдарч байна")
    R.kpi("consent", "Гэрээ байгуулах ёстой эзэн", need, "эзэн", f"хүчинтэй эрхтэй {int(firm.sum())} нэгж талбарын {fmt(lim('cl.consent'))} %; тусгай хуулиар албадан чөлөөлөхөд {need2} ({fmt(lim('cl.consent_special'))} %)")
    # Үе шат
    w = p.phase.to_numpy() - 1; hp = h.phase.to_numpy() - 1; ids = np.arange(k); per = lambda v, i=w: np.bincount(i, v, k)
    aux = b.gfa.to_numpy() * (b.ug == "aux").to_numpy(); atb = pd.Index(p.pid).get_indexer(b.pid.fillna(-1)); wb = np.where(atb >= 0, w[atb], own_phase(S, b.geometry.representative_point().to_numpy()))
    cash = per(value) * (1 - share / 100) + np.bincount(wb, aux, k) * u["aux"] + per(h.ger.to_numpy() * 1., hp) * u["ger"] + per(np.ones(len(p))) * u["yard"]; rent = S["temp"] * u["rent"]; demo = float(b.gfa[b.ug.isin(["house", "aux"])].sum()) * u["demo"]
    count = per(np.ones(len(p))); R.table("phases", "Үе шатны хөтөлбөр", ["Үе шат", "Чөлөөлж эхлэх, дэх сар", "Ашиглалтад орох, дахь сар", "Нэгж талбар", "Газар, га", "Нүүх өрх", "Тэндээ байр авах өрх", "Түр байранд орох өрх", "Шинэ байр", "Цэцэрлэгийн суудал", "Сургуулийн суудал", "Шинэ гудамж, км", "Мөнгөн олговор, тэрбум ₮"],
            [[q + 1, q * S["step"], q * S["step"] + months, int(count[q]), per(p.area_m2.to_numpy())[q] / 1e4, int(S["H"][q]), int(S["Q"][q]), int(round(S["twice"][q])), int(round(S["F"][q])), int(S["kinder"][q]), int(S["school"][q]), S["km"][q], cash[q] * bn] for q in ids])
    two, n = int(round(S["twice"].sum())), int(S["n"]); R.kpi("phases", "Үе шат", k, "", f"{S['step']} сарын зайтай, нийт {S['total']} сар"); R.kpi("direct", "Шинэ байрандаа шууд нүүх өрх", n - two, "өрх", f"тэндээ байр авах {fmt(n)} өрхийн {fmt(100 * (1 - two / max(n, 1)))} %")
    peak = int(round(float(S["peak"]))); R.kpi("temp", "Түр байр нэгэн зэрэг", peak, "байр", f"нийт {fmt(S['temp'])} өрх·сар; бүгдийг нэг дор чөлөөлбөл {fmt(S['once'])}"); wd = (lim("cl.clear_season")["window_days"]) * 5 / 7
    R.kpi("rate", "Чөлөөлөх хурд, хамгийн ачаалалтай үе шат", float(count.max() / wd), "нэгж талбар/ажлын өдөр", f"зөвхөн 5-р сарын 15-наас 9-р сарын 15 хүртэл, {int(count.max())} нэгж талбар"); wet = h.flood.to_numpy()
    if wet.any(): R.kpi("wet", "Үерийн зурваст амьдарч буй өрх", int(wet.sum()), "өрх", f"эхний үе шатанд {int((hp[wet] == 0).sum())} нь нүүнэ")
    total = (cash.sum() + rent + demo) * (1 + c["admin"] / 100); R.kpi("cash", "Чөлөөлөлтийн зардал", total * bn, "тэрбум ₮", f"мөнгөн олговор {fmt(cash.sum() * bn)}, түр байр {fmt(rent * bn)}, буулгалт {fmt(demo * bn)}; солих байрны өртөг ороогүй")
    # Олговор хүрэх эсэх
    live = (hh > 0) & p.grp.isin(["ger", "amin"]).to_numpy(); m2 = value[live] / hh[live] / c["priceRes"]; base = np.where(p.right[live] == "өмчлөх", 1, 0)
    R.kpi("fair", "Олговроор авч чадах байр, дундаж өрх", float(np.median(m2)), "м²", f"{fmt(flat)} м²-т хүрэхгүй өрх {fmt(100 * float((m2 < flat).mean()))} %; эзэмших эрхтэйд {fmt(float(np.median(m2[base == 0])) if (base == 0).any() else 0)} м²")
    R.table("share", "Байр сонгох хувь өөрчлөгдвөл", ["Тэндээ байр сонгох, %", "Солих байр", "Шууд нүүх өрх", "Түр байр нэгэн зэрэг", "Түр байр, өрх·сар", "Мөнгөн олговор, тэрбум ₮"],
            [[s, int(round(Q.sum())), Q.sum() - x["twice"][0].sum(), float(x["peak"][0]), float(x["temp"][0]), (cash.sum() - value.sum() * (s - share) / 100) * bn] for s in sorted({20., 40., 60., 80., share}) for Q in [S["H"] * s / 100] for x in [simulate(Q[None], S["F"][None], (S["kinder"][None], S["school"][None]), S["step"], months)]])
    # Норм
    ha = p.area_m2.sum() / 1e4; R.check("Нэг төслийн талбай", ha, ">=", "cl.min_site", limit=lim("cl.min_site")["area_ha"], unit="га", note=f"эсвэл {lim('cl.min_site')['parcels']} нэгж талбар; {len(p)} байна")
    late = [q + 1 for q in ids if q * S["step"] % 12]; R.check("Чөлөөлөх улирлаас гадуур эхлэх үе шат", len(late), "<=", "cl.clear_season", limit=0, unit="ш", where=late, total=k, note="эхний үе шатыг 5-р сарын 15-нд эхлүүлнэ")
    R.check("Гэрээ байгуулсан эзэн", None, ">=", "cl.consent", unit="%", note="санал асуулга хийгдээгүй"); lag = ids * S["step"]; first = np.array([S["road"][plan.net.new].min(initial=k)])
    R.check("Одоогийн замтай холбогдоогүй үе шат", int((S["km"] == 0).sum()) if first[0] >= k else 0, "<=", "cl.phase_rules", limit=0, unit="ш", note="үе шатны барилгад хүрэх шинэ гудамжийг тухайн үе шатанд нь барина")
    avg = value[live].mean() * c["rate"] / 1e6; bid = "b.clearance.ub-selbe"
    R.world("Нэг нэгж талбарын газар, байшингийн үнэлгээ", avg, "сая ₮", bid, "ногдсон дундаж олговор", "Сэлбийн бодит олговроос бага бол айлууд зөвшөөрөхгүй эрсдэлтэй"); R.world("Олговроор авч чадах байр", float(np.median(m2)), "м²", bid, "авч чадах байрны талбай")
    R.world("Тэндээ байраар солих өрх", share, "%", "b.clearance.ub-willing", "Газраа тэндээ баригдах байраар солих сонирхолтой өрх", "Тооцооны хувь асуулгынхаас хэд дахин өндөр: бэлэн мөнгөний хэрэгцээ нэмэгдэж болно"); R.world("Тэндээ үлдэх өрх", share, "%", "b.clearance.ca-regent", "Шинэ байранд буцаж ирсэн өрх")
    # Тоо хэмжээ, давхарга
    gfa = float(b.gfa.sum()); R.qty("clear", "Чөлөөлөх нэгж талбар", len(p), "ш"); R.qty("demolish", "Буулгах барилга", gfa, "м²", count=len(b)); R.qty("waste", "Буулгалтын хаягдал", gfa * waste, "т"); R.qty("ger", "Нүүлгэх гэр", len(plan.gone["g"]), "ш"); R.qty("temp", "Түр байр", float(S["temp"]), "өрх·сар"); R.qty("swap", "Солих байр", n * flat, "м²", hh=n)
    R.layer("clear_parcel", gpd.GeoDataFrame({"regime": p.regime.map(REGIME), "phase": p.phase, "area": p.area_m2}, geometry=p.geometry, crs=CRS))
    zone = [sh.union_all(np.r_[own["rest"][S["ph"][own["cell"]] == q], own["inside"][S["lot"] == q]], grid_size=.01) for q in ids]
    R.layer("phase", gpd.GeoDataFrame({"phase": ids + 1, "hh_out": S["H"].astype(int), "flats": np.round(S["F"]).astype(int), "note": [f"{a}-р сард чөлөөлж эхэлнэ, {a + months}-р сард ашиглалтад орно" for a in lag]}, geometry=zone, crs=CRS))
    R.say(f"{fmt(len(p))} нэгж талбар, ойролцоогоор {fmt(len(h))} өрхийг {k} үе шаттай, {S['total']} сард чөлөөлж барина. Тэндээ байр авах {fmt(n)} өрхийн {fmt(n - two)} нь шинэ байрандаа шууд нүүж, {fmt(two)} нь түр байранд амьдарна.")
    R.say(f"Төсөл хэрэгжихэд хүчинтэй эрхтэй {int(firm.sum())} эзний {need}-тэй гэрээ байгуулах ёстой. {int(doubt.sum())} нэгж талбарын эрхийг бүртгэлээр нягтлах шаардлагатай, эрхгүй гэж урьдчилж үзэхгүй.")
    R.say(f"Дундаж өрх олговроороо {fmt(float(np.median(m2)))} м² байр авч чадна, {fmt(100 * float((m2 < flat).mean()))} % нь {fmt(flat)} м²-т хүрэхгүй: зөрүүг хэн даахыг шийднэ.")
    R.ask("Аль хуулийн замаар явах вэ: Хот, суурин газрыг дахин хөгжүүлэх хууль уу, нийслэлийн гэр хорооллын тусгай хууль уу?", "захиалагч, Нийслэлийн Засаг даргын тамгын газар", f"зөвшөөрлийн босго {fmt(lim('cl.consent'))} ба {fmt(lim('cl.consent_special'))} %, хэрэгжүүлэгч, албадан чөлөөлөх эрх өөр өөр")
    R.ask(f"{int(doubt.sum())} нэгж талбарын эрх хүчинтэй эсэхийг баталгаажуулна уу.", "Нийслэлийн газар зохион байгуулалтын алба", "цуцлагдсан гэсэн бүртгэл хоцрогдсон, эсвэл сунгалт хүлээж байж болно"); R.ask("Өрхийн судалгааг хэзээ хийх вэ (өрхийн тоо, сонголт, эмзэг бүлэг, түрээслэгч, аж ахуй)?", "захиалагч", f"тэндээ байр сонгох {fmt(share)} % нь таамаг; Сэлбийн асуулгаар 9 % тэндээ, 20 % өөр байршилд, 35 % бэлэн мөнгө сонгосон")
    R.ask("Эзэмшлийн газрыг ямар үнээр үнэлэх вэ?", "захиалагч, хөрөнгийн үнэлгээчин", f"хуулиар Засгийн газрын суурь үнэ; системд {fmt(u['landPoss'] * c['rate'] / 1000)} мянган ₮/м² гэж авсан"); R.ask(f"{peak} өрхийн түр байрыг хаанаас гаргах вэ, түрээсийн мөнгийг ямар баталгаагаар хадгалах вэ?", "захиалагч, хэрэгжүүлэгч", "түр байраар хангах нь хуулийн үүрэг")
    if wet.any(): R.ask(f"Үерийн зурваст {int(wet.sum())} өрх амьдарч байна, {int((hp[wet] == 0).sum())} нь л эхний үе шатанд орсон. Үлдсэнийг хуваариас өмнө нүүлгэх үү?", "захиалагч, онцгой байдлын байгууллага", "үерийн улирал бүрд эрсдэлтэй")
    return R


def own_phase(S, pts):
    """Бүртгэлгүй газар дээрх барилгын үе шат: хамгийн ойр нэгжийнх"""
    return S["ph"][sh.STRtree(S["own"]["unit"]).nearest(pts)]


if __name__ == "__main__":
    main("clearance", __doc__, build, OPTIONS)
