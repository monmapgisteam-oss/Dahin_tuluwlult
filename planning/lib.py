"""Хот төлөвлөлтийн агентуудын хэрэгслийн нийтлэг хэсэг.

Plan     — нэг хувилбарын объект: шинэ барилга, гудамж, ногоон, үлдэх ба чөлөөлөх объект, газрын гадарга
Net      — гудамжны тэнхлэгийн граф (одоогийн зам + шинэ гудамж): шугам татах, зай тооцох
Report   — хэрэгсэл бүрийн гаралт: үзүүлэлт, таамаг, нормын дүгнэлт, асуулт, зурагт гарах давхарга

Координат EPSG:32648 (м). Нормын тоог кодод бичихгүй: planning/norms/*.json-оос `lim("wt.hydrant_spacing")` гэж авна.
Гаралт: outputs/agents/<run>/<хувилбар>.<талбай>/<чиглэл>.v<N>.json, .geojson — юуг ч дарж бичихгүй, шинэ дугаар авна.
"""
import argparse, copy, datetime, functools, inspect, json, pathlib, sys

import geopandas as gpd, numpy as np, pandas as pd, shapely as sh
from scipy.ndimage import map_coordinates
from scipy.sparse import coo_matrix, csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path[:0] = [str(ROOT / "analysis"), str(HERE)]
from common import CRS, P, WEB, WORK            # noqa: E402
import norms                                     # noqa: E402
from variant import params as knobs              # noqa: E402

CTX = ROOT / "data/context.gpkg"
RUNS = ROOT / "outputs/agents"
VARIANTS = RUNS / "variants"                     # variant.py-ийн үүсгэсэн туршилтын хувилбарууд
PLANS, SITES = ("soft", "super", "local20", "terrain", "hybrid"), ("A", "B")
NAMES = {"soft": "Soft City", "super": "Superblock", "local20": "20 минутын хот", "terrain": "Налуу дагасан", "hybrid": "Холимог"}
HH, NET_RATIO, UNIT_M2 = P["pop"]["hhSize"], P["pop"]["aptNetRatio"], P["scenario"]["unitM2"]
FLOOR_M = 3.0                                    # давхрын өндөр (05_scenarios, 3D харагдацтай ижил)
EPS = 1e-9


def read(layer, where=None, path=WORK):
    return gpd.read_file(path, layer=layer, **({"where": where} if where else {}))


def ctx(layer):
    """Одоогийн дэд бүтцийн лавлах давхарга (fetch_context.py). Татаагүй бол None."""
    try:
        return gpd.read_file(CTX, layer=layer)
    except Exception:
        return None


@functools.lru_cache(1)
def _dtm():
    import rasterio
    with rasterio.open(ROOT / "data/dtm_5m.tif") as r:
        a = r.read(1).astype(float)
        a[a == r.nodata] = np.nan
        return a, ~r.transform


def elev(xy):
    """Газрын өндөр, м (DTM 5 м, хоёр шугаман интерполяц). Растераас гадуур бол NaN."""
    a, inv = _dtm()
    xy = np.atleast_2d(np.asarray(xy, float))
    c, r = inv * (xy[:, 0], xy[:, 1])
    z = map_coordinates(a, [r - .5, c - .5], order=1, mode="constant", cval=np.nan)
    bad = ~np.isfinite(z)
    if bad.any():                                # ирмэг дээр: хамгийн ойрын нүд
        ri, ci = np.floor(r[bad]).astype(int), np.floor(c[bad]).astype(int)
        ok = (ri >= 0) & (ri < a.shape[0]) & (ci >= 0) & (ci < a.shape[1])
        z[np.flatnonzero(bad)[ok]] = a[ri[ok], ci[ok]]
    return z


# ── Хувилбар ──
class Plan:
    """bld:     id, role (res|school|kinder), floors, com (худалдаа, үйлчилгээний доод давхрын тоо), fp, gfa, gfa_res, gfa_com, hh, pop, seats, h, lot, zid, blk, x, y, z
    lots:    барилгажих талбай — lot, role (res|school), area; цэцэрлэг тусдаа талбайгүй, орон сууцны талбайд байрласан
    green:   role = court (хашаа) | park | pocket | slope (хамгаалалтын) | corridor (үерийн зурвас) | yard (сургуулийн), area
    streets: cls = perimeter|collector|local|inner|link|access, len, width (зурвасын өргөн, м)
    zones:   төлөвлөх газар (zid, area); par: params.json, туршилтын хувилбарын өөрчлөлттэй нь"""

    def __init__(self, scen, site="A", variant=None):
        assert scen in PLANS and site in SITES, (scen, site)
        self.scen, self.site, self.variant = scen, site, variant
        self.key = f"{scen}.{site}" + (f"+{variant}" if variant else "")
        src, self.par = (VARIANTS / f"{variant}.gpkg" if variant else WORK), copy.deepcopy(P)
        if variant:
            m = json.loads(src.with_suffix(".json").read_text(encoding="utf8"))
            assert (m["plan"], m["site"]) == (scen, site), f"{variant} нь {m['plan']}.{m['site']}-ийн туршилт"
            for k, (_, new) in m["changes"].items():
                *head, last = knobs(scen)[k][0].split("."); d = self.par
                for h in head: d = d[h]
                d[last] = new
        sv, sc = self.par["service"], self.par["scenario"]
        w = f"scen='{scen}' AND site='{site}'"
        f = read("plan_features", w, src)
        b = f[f.kind == "bld"].reset_index(drop=True).rename(columns={"area": "fp"})
        b["id"] = [f"Б{i + 1:03d}" for i in range(len(b))]
        res = b.role == "res"
        b["gfa"] = b.fp * b.floors
        b["gfa_com"] = np.where(res, b.fp * b.com, 0.)
        b["gfa_res"] = np.where(res, b.fp * (b.floors - b.com), 0.)
        b["hh"] = b.gfa_res * NET_RATIO / UNIT_M2                     # web/src/lib/model.ts scenQty-тэй ижил
        b["pop"] = b.hh * HH
        b["seats"] = b.role.map({"school": sv["schoolSeats"][scen], "kinder": sv["kinderSeats"]}).fillna(0).astype(int)
        b["h"] = b.floors * FLOOR_M
        c = b.geometry.representative_point()
        b["x"], b["y"] = c.x, c.y
        b["z"] = elev(np.c_[c.x, c.y])
        self.bld = b
        self.green = f[f.kind == "green"].reset_index(drop=True)
        self.lots = f[f.kind == "lot"].reset_index(drop=True)
        self.streets = read("plan_streets", w, src).explode(index_parts=False).reset_index(drop=True)
        if site == "A" and "width" not in self.streets:                # ерөнхий төлөвлөгөөний гудамж: зурсан огтлолын өргөн (streets.py SECT)
            from streets import HALF
            self.streets["width"] = [round(2 * HALF[{"collector": "main", "access": "lane"}.get(c, c)], 1) for c in self.streets.cls]
        own = sc[scen]                                                # гудамжны зурвасын өргөн, м — 05_scenarios.py reserve_of-той ижил
        if "width" not in self.streets: self.streets["width"] = [      # бүсчилсэн хувилбарт өргөн нь файлдаа бий
            sc["land"]["accessStreetM"] if c == "access" else own["street"] if "street" in own else own["streetOut" if c == "perimeter" else "streetIn"]
                                 for c in self.streets.cls]
        self.zones = read("plan_zones", f"site='{site}'", src)
        self.paths = read("plan_paths", path=src) if variant and m.get("paths") else None      # төлөвлөсөн явган холбоос (districts.py)
        self.boundary = read("boundary").union_all()
        hz = read("hazard")
        self.flood = hz[hz.kind == "flood"].union_all()
        self.steep = hz[hz.kind != "flood"].union_all()
        self.land = json.loads((ROOT / "web/src/config/planLand.json").read_text(encoding="utf8"))["sites"][site]
        self.pop, self.hh = float(b["pop"].sum()), float(b.hh.sum())

    @functools.cached_property
    def roads(self):
        """Одоогийн зам (бүгд хэвээр): hw, name, cls = arterial|local|service|walk; төслийн хил + 300 м"""
        r = gpd.clip(read("roads"), self.boundary.buffer(300)).explode(index_parts=False)
        if self.paths is not None: r = gpd.GeoDataFrame(__import__("pandas").concat([r, self.paths.assign(cls="walk", hw="footway", name="")[["hw", "name", "cls", "geometry"]]], ignore_index=True), crs=CRS)
        return r[(r.geom_type == "LineString") & (r.length > .3)].reset_index(drop=True)

    @functools.cached_property
    def kept(self):
        """Үлдэх барилга (бүх төрөл): bid, ug, floors, fp, gfa, hh"""
        b = read("buildings")
        return b[~b.bid.isin(self.land["gone"]["b"])].reset_index(drop=True)

    @functools.cached_property
    def gone(self):
        """Чөлөөлөх объект: {'b': барилга, 'g': гэр, 'p': нэгж талбар, 'd': сууц (өрх, хүн ам)}"""
        g = self.land["gone"]
        return {"b": (x := read("buildings"))[x.bid.isin(g["b"])], "g": (x := read("gers"))[x.gid.isin(g["g"])],
                "p": (x := read("parcels"))[x.pid.isin(g["p"])], "d": (x := read("dwellings"))[x.did.isin(g["d"])]}

    @functools.cached_property
    def stay(self):
        """Төслийн хилд үлдэж амьдрах өрх (одоогийн сууц): did, kind, hh, pop"""
        d = read("dwellings")
        return d[~d.did.isin(self.land["gone"]["d"])].reset_index(drop=True)

    @functools.cached_property
    def net(self):
        return Net(self)

    @functools.cached_property
    def walk(self):
        return Net(self, walk=True)


# ── Гудамжны граф ──
class Net:
    """xy, z — зангилаа; a, b, len, cls, new, sid, flood — ирмэг. walk=True бол явган зам, шатыг нэмнэ."""

    def __init__(self, plan, walk=False, step=12.):
        self.plan = plan
        r, s = plan.roads, plan.streets
        r = r if walk else r[r.cls != "walk"]
        old, new = r.geometry.to_numpy().copy(), s.geometry.to_numpy()
        ends = np.concatenate([sh.get_point(new, 0), sh.get_point(new, -1)])
        for e, j in zip(*sh.STRtree(old).query(ends, predicate="dwithin", distance=.05)):
            old[j] = sh.snap(old[j], ends[e], .06)                   # шинэ гудамжны үзүүр замын тэнхлэг дээр уулзвар үүсгэнэ
        src = np.concatenate([old, new])
        cls = np.concatenate([r.cls.to_numpy(object), s.cls.to_numpy(object)])
        parts = sh.get_parts(sh.union_all(src))
        parts = parts[(sh.get_type_id(parts) == 1) & (sh.length(parts) > .2)]
        xy, chain = sh.get_coordinates(sh.segmentize(parts, step), return_index=True)
        self.xy, node = np.unique(xy.round(1), axis=0, return_inverse=True)
        node = node.ravel()
        ok = (chain[1:] == chain[:-1]) & (node[1:] != node[:-1])
        a, b, L = node[:-1][ok], node[1:][ok], np.linalg.norm(np.diff(xy, axis=0)[ok], axis=1)
        o = np.argsort(L)                                            # давхардсан ирмэгийн богиныг үлдээнэ
        _, k = np.unique((np.minimum(a, b) * len(self.xy) + np.maximum(a, b))[o], return_index=True)
        k = np.sort(o[k])
        self.a, self.b, self.len = a[k], b[k], L[k]
        mid = sh.points((self.xy[self.a] + self.xy[self.b]) / 2)
        j = sh.STRtree(src).nearest(mid)
        self.cls, self.new = cls[j], j >= len(old)
        self.sid = np.where(self.new, j - len(old), j)               # plan.streets эсвэл roads-ийн мөр
        self.flood = sh.intersects(plan.flood, mid) if not plan.flood.is_empty else np.zeros(len(mid), bool)
        self.inside = sh.contains(plan.boundary.buffer(5), mid)
        self.z = elev(self.xy)
        self.n = len(self.xy)
        self.kd = cKDTree(self.xy)
        self.key = {(int(min(p, q)), int(max(p, q))): i for i, (p, q) in enumerate(zip(self.a, self.b))}

    def graph(self, w=None, up=None):
        """w — ирмэгийн жин (анхдагч урт). up өгвөл чиглэлтэй: b→a чиглэлийн жин."""
        w = self.len if w is None else w
        return csr_matrix((np.r_[w, w if up is None else up], (np.r_[self.a, self.b], np.r_[self.b, self.a])), shape=(self.n, self.n))

    def nearest(self, pts):
        """Цэгээс хамгийн ойрын зангилаа, зай."""
        d, i = self.kd.query(np.atleast_2d(pts))
        return i, d

    def hook(self, geoms, k=24):
        """Барилга (полигон) бүрийг хамгийн ойрын зангилаатай холбоно → зангилаа, холболтын шугам."""
        geoms = np.asarray(geoms, object)
        c = sh.get_coordinates(sh.centroid(geoms))
        _, cand = self.kd.query(c, k=k)
        d = sh.distance(sh.points(self.xy[cand]), geoms[:, None])
        n = cand[np.arange(len(geoms)), d.argmin(1)]
        return n, sh.shortest_line(sh.points(self.xy[n]), geoms)

    def dist(self, sources, w=None):
        """Эх зангилаануудаас бүх зангилаа хүртэлх хамгийн бага зай."""
        return dijkstra(self.graph(w), indices=np.unique(sources), min_only=True)

    def tree(self, sources, targets, w=None, up=None):
        """Шугамын мод: эх зангилаануудаас бүх зорилтот зангилаанд хүрэх бага урттай салаалсан сүлжээ
        (Takahashi–Matsuyama: ойрын хэрэглэгчээс эхлэн байгаа модонд хамгийн богино замаар залгана).
        up — урсгалын эсрэг чиглэлийн жин (татаал хоолойд өгсүүрийг үнэтэй болгоно). → Tree"""
        g = self.graph(w, up)
        src = np.unique(sources)
        parent = np.full(self.n, -1)
        inn = np.zeros(self.n, bool); inn[src] = True
        left = np.setdiff1d(np.unique(targets), src)
        root = np.full(self.n, -1); root[src] = src
        d0 = dijkstra(g, indices=src, min_only=True)
        if not np.isfinite(d0[left]).all():
            raise ValueError(f"{int((~np.isfinite(d0[left])).sum())} зангилаа эх үүсвэртэй холбогдоогүй")
        for t in left[np.argsort(d0[left])]:
            if inn[t]:
                continue
            _, pre, _ = dijkstra(g, indices=np.flatnonzero(inn), min_only=True, return_predecessors=True, limit=d0[t] + 1)
            path = [t]
            while not inn[path[-1]]:
                path.append(pre[path[-1]])
            for c, p in zip(path[:-1], path[1:]):
                parent[c] = p; inn[c] = True
            root[path] = root[path[-1]]
        return Tree(self, parent, inn, root)


    def downhill(self, outlets, spare=3., reach=130.):
        """Өөрийн урсгалтай (бохир, борооны) шугамд: гудамжаар outlets хүртэл spare м-ээс илүү өгсөх шаардлагатай зангилаанаас доош, төлөвлөх
        чөлөөт газраар (барилгаас ≥ 3 м) бага өгсөлттэй зангилаа руу шууд холбоос нэмсэн граф. Нэмсэн ирмэгийн cls = "off"."""
        p = self.plan
        dz = self.z[self.b] - self.z[self.a]
        C = dijkstra(self.graph(1e-6 * self.len + np.maximum(0, -dz), 1e-6 * self.len + np.maximum(0, dz)), indices=np.unique(outlets), min_only=True)
        free = sh.union_all([p.zones.union_all(), sh.union_all(sh.buffer(p.streets.geometry.to_numpy(), 6.)), sh.union_all(sh.buffer(p.roads.geometry.to_numpy(), 6.))])
        block = sh.union_all(sh.buffer(np.r_[p.bld.geometry.to_numpy(), p.kept.geometry.to_numpy()], 3.))
        free = free.difference(block); sh.prepare(free)
        u = np.flatnonzero((C > spare) & sh.intersects(free, sh.points(self.xy)))
        pairs = [(i, j) for i, js in zip(u, self.kd.query_ball_point(self.xy[u], reach)) for j in js]
        if not pairs:
            return self
        i, j = np.array(pairs).T
        L = np.linalg.norm(self.xy[i] - self.xy[j], axis=1)
        ok = (L > 15) & (self.z[i] - self.z[j] > .005 * L) & (C[j] < C[i] - 1); i, j, L = i[ok], j[ok], L[ok]
        o = np.lexsort((L, i)); i, j, L = i[o], j[o], L[o]
        ok = sh.covers(free, sh.linestrings(np.stack([self.xy[i], self.xy[j]], 1))); i, j, L = i[ok], j[ok], L[ok]
        first = np.r_[True, i[1:] != i[:-1]] if len(i) else np.zeros(0, bool)
        rank = np.arange(len(i)) - np.maximum.accumulate(np.where(first, np.arange(len(i)), 0)); ok = rank < 4
        return self.add(i[ok], j[ok], L[ok])

    def add(self, a, b, L, cls="off"):
        """Нэмэлт ирмэгтэй хуулбар граф."""
        m, new = copy.copy(self), [k for k in range(len(a)) if (min(a[k], b[k]), max(a[k], b[k])) not in self.key]
        a, b, L = a[new], b[new], L[new]; k = len(self.len)
        mid = sh.points((self.xy[a] + self.xy[b]) / 2)
        m.a, m.b, m.len = np.r_[self.a, a], np.r_[self.b, b], np.r_[self.len, L]
        m.cls, m.new, m.sid = np.r_[self.cls, np.full(len(a), cls, object)], np.r_[self.new, np.ones(len(a), bool)], np.r_[self.sid, np.full(len(a), -1)]
        m.flood, m.inside = np.r_[self.flood, sh.intersects(self.plan.flood, mid)], np.r_[self.inside, np.ones(len(a), bool)]
        m.key = {**self.key, **{(int(min(p, q)), int(max(p, q))): k + i for i, (p, q) in enumerate(zip(a, b))}}
        return m

    # ── Цагираг ──
    def core(self, use, sources, tips=False):
        """use — сүлжээнд орсон ирмэгийн маск. → (core: эх үүсвэрээс хоёр замаар тэжээгдэх зангилаа, far: бусад зангилаанаас тэр хэсэг хүртэлх зай).
        tips=True бол гурав дахь нь мухар салааны урт: аль нэг цагираг (ганц шугамаар тэжээгдсэн ч) эсвэл эх үүсвэр хүртэлх зай.
        Хэд хэдэн эх үүсвэр гадна сүлжээгээр холбогдсон гэж үзэж нэг зангилаа болгоно."""
        S, ix = self.n, np.arange(self.n + 1); ix[sources] = S
        adj = [[] for _ in range(self.n + 1)]
        for e in np.flatnonzero(use):
            p, q = int(ix[self.a[e]]), int(ix[self.b[e]])
            adj[p].append((q, e)); adj[q].append((p, e))
        low, num, k, bridge = {S: 0}, {S: 0}, 1, set()
        st = [(S, None, iter(adj[S]))]
        while st:                                                    # Тарьян: гүүр = тасрахад хэрэглэгч салах ирмэг
            v, via, it = st[-1]
            for w, e in it:
                if e == via:
                    continue
                if w in num:
                    low[v] = min(low[v], num[w])
                else:
                    num[w] = low[w] = k; k += 1
                    st.append((w, e, iter(adj[w]))); break
            else:
                st.pop()
                if st:
                    p = st[-1][0]; low[p] = min(low[p], low[v])
                    if low[v] > num[p]:
                        bridge.add(via)
        core = np.zeros(self.n + 1, bool); core[S] = True
        q = [S]
        while q:                                                     # эхтэй гүүргүй холбогдсон хэсэг = цагираг
            v = q.pop()
            for w, e in adj[v]:
                if not core[w] and e not in bridge:
                    core[w] = True; q.append(w)
        def spread(at):
            d = np.full(self.n + 1, np.inf); d[at] = 0.; q = list(np.flatnonzero(at))
            while q:
                v = q.pop()
                for w, e in adj[v]:
                    if d[w] > d[v] + self.len[e]:
                        d[w] = d[v] + self.len[e]; q.append(w)
            d[sources] = 0.
            return d[:-1]
        far = spread(core)
        if tips:
            ring = np.zeros(self.n + 1, bool); ring[S] = True
            for e in np.flatnonzero(use):
                if e not in bridge: ring[ix[[self.a[e], self.b[e]]]] = True
        core[sources] = True
        return (core[:-1], far, spread(ring)) if tips else (core[:-1], far)

    def loop(self, use, sources, limit, most=3., w0=None):
        """limit м-ээс урт мухар салааг цагирагт холбоно. Нэмэлт шугам мухрын уртаас most дахин их бол хийхгүй.
        1) Хос тэжээл: үзүүрээс эх үүсвэр хүртэл одоогийн замаасаа огт өөр зам хайна.
        2) Тийм зам байхгүй (гудамжны сүлжээ нэг цэгээр холбогдсон) салааг ядаж дотор нь цагираг болгоно; эх рүү очих хэсэг ганц шугамтай үлдэнэ.
        w0 — шинэ шугамын жин (анхдагч урт). → (use, цагирагт холбож чадаагүй үзүүрүүд)"""
        use, w0 = use.copy(), self.len if w0 is None else w0
        for both in (True, False):
            skip = np.zeros(self.n, bool)
            while True:
                core, far, tip = self.core(use, sources, tips=True)
                d = far if both else tip
                d = np.where(np.isfinite(d) & ~skip, d, 0.); t = int(d.argmax())
                if d[t] <= limit:
                    break
                own, v = [], t                                       # үзүүрээс хос тэжээлтэй хэсэг хүртэлх одоогийн зам
                while not core[v]:
                    es = np.flatnonzero(use & ((self.a == v) | (self.b == v)))
                    o = np.where(self.a[es] == v, self.b[es], self.a[es])
                    k = int(np.argmin(np.abs(far[o] + self.len[es] - far[v]) + 1e9 * (far[o] >= far[v])))
                    own.append(int(es[k])); v = int(o[k])
                w = np.where(use, self.len * .02, w0); w[own] = 1e6 if both else self.len[own] * most
                dist, pre = dijkstra(self.graph(w), indices=t, return_predecessors=True)
                v = g = int(np.where(core, dist, np.inf).argmin()); add = []
                while v != t:
                    p = int(pre[v]); add.append(self.key[(min(p, v), max(p, v))]); v = p
                hit = [e for e in own if e in set(add)] if both else []
                if hit:                                              # тойрох гудамжгүй хэсэг: түүний цаадахыг бүгдийг орхино
                    k = use.copy(); k[hit[-1]] = False; k = np.flatnonzero(k)
                    lab = connected_components(coo_matrix((np.ones(len(k)), (self.a[k], self.b[k])), shape=(self.n, self.n)), directed=False)[1]
                    skip |= lab == lab[t]; continue
                add = [e for e in add if not use[e]]
                if not add or both and dist[g] > most * d[t]:
                    skip[t] = True; continue
                use[add] = True
        return use, list(np.flatnonzero(skip))


class Tree:
    """parent[n] — эх үүсвэр рүү дараагийн зангилаа (−1: эх эсвэл модонд ороогүй)."""

    def __init__(self, net, parent, inn, root):
        self.net, self.parent, self.inn, self.root = net, parent, inn, root
        self.nodes = np.flatnonzero(parent >= 0)                     # ирмэг бүрийг доод (хэрэглэгч талын) зангилаагаар нь заана
        self.e = np.full(net.n, -1)
        self.e[self.nodes] = [net.key[(int(min(n, parent[n])), int(max(n, parent[n])))] for n in self.nodes]
        self.d = np.full(net.n, np.inf); self.d[inn & (parent < 0)] = 0.
        self.order = []                                              # эхээс зах руу
        kids = [[] for _ in range(net.n)]
        for n in self.nodes:
            kids[parent[n]].append(n)
        st = list(np.flatnonzero(inn & (parent < 0)))
        while st:
            n = st.pop(); self.order.append(n)
            for k in kids[n]:
                self.d[k] = self.d[n] + net.len[self.e[k]]; st.append(k)
        self.kids = kids

    @property
    def length(self):
        return float(self.net.len[self.e[self.nodes]].sum())

    def cost(self, w=None, up=None):
        """Модны нийт жин (Net.graph-тай ижил w, up)."""
        w = self.net.len if w is None else w
        e = self.e[self.nodes]
        return float(np.where(self.net.b[e] == self.nodes, w[e], (w if up is None else up)[e]).sum())

    def flow(self, demand):
        """Зангилаа бүрийн хэрэглээг эх рүү нь хуримтлуулна: f[n] = n→parent ирмэгээр урсах нийлбэр."""
        f = np.array(demand, float)
        for n in reversed(self.order):
            if self.parent[n] >= 0:
                f[self.parent[n]] += f[n]
        return f

    def segments(self, **attrs):
        """Ижил шинжтэй дараалсан ирмэгийг нэг шугам болгоно. attrs: нэр → зангилаагаар индекслэгдсэн массив.
        → GeoDataFrame (шугам хэрэглэгчээс эх рүү чиглэнэ; len, new, flood нэмэгдэнэ)"""
        net, rows = self.net, []
        same = lambda p, q: all(attrs[k][p] == attrs[k][q] for k in attrs)
        start = [n for n in self.nodes if len(self.kids[n]) != 1 or not same(self.kids[n][0], n)]
        for n in start:
            line, m, e = [n], n, []
            while True:
                e.append(self.e[m]); p = self.parent[m]; line.append(p)
                if self.parent[p] < 0 or len(self.kids[p]) != 1 or not same(m, p):
                    break
                m = p
            L = net.len[e]
            rows.append({**{k: v[n].item() if hasattr(v[n], "item") else v[n] for k, v in attrs.items()}, "len": float(L.sum()),
                         "new": bool(net.new[e][np.argmax(L)]), "flood": bool(net.flood[e].any()), "n0": int(n), "n1": int(line[-1]),
                         "geometry": sh.linestrings(net.xy[line])})
        if not rows: return gpd.GeoDataFrame({k: [] for k in (*attrs, "len", "new", "flood", "n0", "n1")}, geometry=[], crs=CRS).astype({"n0": int, "n1": int})      # бүх хэрэглэгч эх үүсвэрийн дэргэд
        return gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS)


# ── Норм ──
def lim(cid):
    """Нормын утга (planning/norms/*.json)."""
    return norms.value(cid)


def pick(sizes, ok):
    """ok(size) нөхцөлийг хангах хамгийн бага хэмжээ; олдохгүй бол хамгийн их."""
    return next((s for s in sizes if ok(s)), sizes[-1])


OK, BAD, NODATA, NONORM = "Нийцсэн", "Зөрсөн", "Өгөгдөл дутуу", "Норм уншаагүй"
_OPS = {"<=": lambda v, l: v <= l + EPS, ">=": lambda v, l: v >= l - EPS, "between": lambda v, l: l[0] - EPS <= v <= l[1] + EPS}


class Report:
    """Нэг чиглэлийн үр дүн. save() хүртэл санах ойд хуримтална."""

    def __init__(self, plan, domain, title, args=None):
        self.plan, self.domain = plan, domain
        self.d = {"domain": domain, "title": title, "plan": plan.scen, "site": plan.site, "variant": plan.variant, "args": args or {}, "summary": [],
                  "kpi": [], "assumptions": [], "checks": [], "world": [], "quantities": [], "questions": [], "tables": {}}
        self.layers = []

    def say(self, text):
        """Дүгнэлтийн өгүүлбэр (монголоор, тоотой)."""
        self.d["summary"].append(text)

    def kpi(self, key, label, value, unit="", note=""):
        self.d["kpi"].append({"key": key, "label": label, "value": _num(value), "unit": unit, **({"note": note} if note else {})})

    def assume(self, key, label, value, unit="", why=""):
        """Нормоос биш, баталгаажаагүй оролт. ТААМАГЛАЛ гэж тэмдэглэгдэнэ."""
        self.d["assumptions"].append({"key": key, "label": label, "value": _num(value), "unit": unit, "why": why})
        return value

    def check(self, title, value, op, cid=None, limit=None, unit="", where=(), note="", total=None):
        """value-г нормын хязгаартай тулгана. value=None бол «Өгөгдөл дутуу». where — зөрчилтэй объектын дугаарууд.
        limit өгөөгүй бол cid заалтын тоон утгыг авна; хүснэгтээс сонгосон бол limit-ийг өгнө."""
        c = norms.clause(cid) if cid else None
        if c and c["grade"] == "В":
            v = NONORM
        else:
            limit = c["value"] if limit is None and c else limit
            v = NODATA if value is None or limit is None else OK if _OPS[op](value, limit) else BAD
        self.d["checks"].append({"title": title, "value": _num(value), "op": op, "limit": _num(limit), "unit": unit or (c or {}).get("unit", ""), "verdict": v,
                                 "clause": cid, "ref": f"{c['code']} · {c['clause']}" if c else "", "grade": c["grade"] if c else "",
                                 "mandatory": bool(c.get("mandatory")) if c else False, "where": list(where)[:200], "n_bad": len(where),
                                 **({"total": total} if total is not None else {}), **({"note": note} if note else {})})
        return v

    def world(self, title, value, unit, bid, what, note=""):
        """Олон улсын жишигтэй харьцуулна (норм биш). what — жишгийн үзүүлэлтийн нэрийн хэсэг (norms.fact)."""
        b = norms.bench(bid)
        self.d["world"].append({"title": title, "value": _num(value), "unit": unit, "ref": norms.fact(bid, what), "bench": bid, "place": b["place"], "source": b["source"],
                                "url": b["url"], **({"note": note} if note else {})})

    def qty(self, key, label, amount, unit, **extra):
        """Өртөг, материалын тооцоонд орох тоо хэмжээ."""
        self.d["quantities"].append({"key": key, "label": label, "amount": _num(amount), "unit": unit, **extra})

    def ask(self, text, who, why=""):
        """Хүний шийдэх асуулт (ТУ, баталгаажуулалт, норм хоорондын зөрүү)."""
        self.d["questions"].append({"q": text, "who": who, "why": why, "decision": ""})

    def table(self, key, title, columns, rows):
        self.d["tables"][key] = {"title": title, "columns": columns, "rows": [[_num(v) for v in r] for r in rows]}

    def layer(self, name, gdf, **const):
        """Зурагт гарах давхарга. gdf: GeoDataFrame (EPSG:32648); багана нь шинж болно."""
        if gdf is None or not len(gdf):
            return
        g = gdf.copy(); g["k"] = name
        for k, v in const.items():
            g[k] = v
        self.layers.append(g)

    def save(self, run, quiet=False):
        """→ (json зам, хувилбарын дугаар)"""
        out = RUNS / run / self.plan.key; out.mkdir(parents=True, exist_ok=True)
        v = 1 + max((int(f.stem.split(".v")[1]) for f in out.glob(f"{self.domain}.v*.json")), default=0)
        d = {**self.d, "version": v, "run": run, "created": datetime.datetime.now().isoformat(timespec="minutes"), "tool": f"planning/{self.domain}.py",
             "layers": {g.k.iloc[0]: len(g) for g in self.layers}}
        f = out / f"{self.domain}.v{v}.json"
        f.write_text(json.dumps(d, ensure_ascii=False, indent=1, default=lambda x: x.item()), encoding="utf8")
        if self.layers:
            write_geojson(self.layers, f.with_suffix(".geojson"))
        if not quiet:
            show(d)
            print(f"\n→ {f.relative_to(ROOT).as_posix()}")
        return f, v


def _num(v):
    if isinstance(v, (np.floating, float)):
        return None if not np.isfinite(v) else round(float(v), 4)
    if isinstance(v, np.integer):
        return int(v)
    if isinstance(v, np.bool_):
        return bool(v)
    if isinstance(v, (list, tuple, np.ndarray)):
        return [_num(x) for x in v]
    return v


def write_geojson(layers, path, digits=7):
    """Давхаргууд → нэг GeoJSON (WGS84). Хоосон шинжийг бичихгүй."""
    feats = []
    for g in layers:
        cols = [c for c in g.columns if c != g.geometry.name]
        geo = g.geometry.to_crs(4326).to_numpy(); bad = ~sh.is_valid(geo); geo[bad] = sh.buffer(geo[bad], 0)      # өөрийгөө огтолсон нарийн хэсэг
        geo = sh.set_precision(geo, 10. ** -digits)
        for i in np.flatnonzero(sh.get_type_id(geo) == 7):                          # холимог бүрдлээс хамгийн том хэмжээстэй хэсгийг
            q = sh.get_parts(geo[i]); m = sh.get_dimensions(q); geo[i] = sh.union_all(q[m == m.max()]) if len(q) else None
        for row, geom in zip(g[cols].itertuples(index=False), geo):
            if geom is None or geom.is_empty:
                continue
            pr = {c: _num(v) for c, v in zip(cols, row) if v is not None and v == v}
            feats.append({"type": "Feature", "properties": pr, "geometry": json.loads(sh.to_geojson(geom))})
    path.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False, separators=(",", ":")), encoding="utf8")


def show(d):
    """Үр дүнг хүн, агент уншихаар хэвлэнэ."""
    print(f"\n══ {d['title']} · {NAMES[d['plan']]} · талбай {d['site']}{' · туршилт ' + d['variant'] if d.get('variant') else ''} ══")
    for s in d["summary"]:
        print("·", s)
    print("\nҮзүүлэлт")
    for k in d["kpi"]:
        print(f"  {k['label']}: {fmt(k['value'])} {k['unit']}" + (f"  ({k['note']})" if k.get("note") else ""))
    if d["assumptions"]:
        print("\nТААМАГЛАЛ (баталгаажуулах)")
        for a in d["assumptions"]:
            print(f"  {a['label']}: {fmt(a['value'])} {a['unit']} — {a['why']}")
    print("\nНормын дүгнэлт")
    for c in d["checks"]:
        n = f" · {c['n_bad']}{'/' + str(c['total']) if c.get('total') else ''} зөрчил" if c["n_bad"] else ""
        src = f" — {c['ref']} ({c['grade']}{'' if c['mandatory'] else ', зөвлөмж'})" if c["ref"] else ""
        print(f"  [{c['verdict']}] {c['title']}: {fmt(c['value'])} {c['op']} {fmt(c['limit'])} {c['unit']}{n}{src}")
    if d.get("world"):
        print("\nОлон улсын жишигтэй харьцуулахад")
        for w in d["world"]:
            print(f"  {w['title']}: {fmt(w['value'])} {w['unit']} · жишиг {fmt(w['ref'])} — {w['place']} ({w['bench']}){'. ' + w['note'] if w.get('note') else ''}")
    if d["questions"]:
        print("\nШийдвэр хүлээж буй асуулт")
        for q in d["questions"]:
            print(f"  ? {q['q']} [{q['who']}]")


def fmt(v):
    if isinstance(v, float):
        return f"{v:,.0f}" if abs(v) >= 100 else f"{v:,.1f}" if abs(v) >= 10 else f"{v:,.2f}"
    if isinstance(v, int) and not isinstance(v, bool):
        return f"{v:,}"
    return "—" if v is None else str(v)


# ── Командын мөр ──
def cli(doc, options=()):
    """Бүх хэрэгсэлд ижил: --plan soft --site A --run <нэр>. options: [(нэр, анхдагч, тайлбар)]"""
    sys.stdout.reconfigure(encoding="utf8")
    p = argparse.ArgumentParser(description=doc, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--plan", choices=PLANS, required=True, help="хувилбар")
    p.add_argument("--site", choices=SITES, default="A", help="талбай: A сул ба чөлөөлж болох, B + нягтлах")
    p.add_argument("--variant", default=None, help="variant.py-ээр үүсгэсэн туршилтын нэр")
    p.add_argument("--run", default=None, help="ажлын нэр (анхдагч: өнөөдрийн огноо)")
    p.add_argument("--quiet", action="store_true")
    for name, default, text in options:
        kind = {"action": argparse.BooleanOptionalAction} if isinstance(default, bool) else {"type": type(default) if default is not None else str}
        p.add_argument(f"--{name}", default=default, help=f"{text} (анхдагч: {default})".replace("%", "%%"), **kind)
    a = p.parse_args()
    a.run = a.run or datetime.date.today().isoformat()
    own = {n.replace("-", "_"): getattr(a, n.replace("-", "_")) for n, _, _ in options}
    return a, own


def main(domain, doc, build, options=()):
    """build(plan, **options) → Report. build нь run параметртэй бол өмнөх чиглэлүүдийн үр дүнг latest(run, plan.key, …)-ээр уншина."""
    a, own = cli(doc, options)
    call(build, Plan(a.plan, a.site, a.variant), a.run, own).save(a.run, a.quiet)


def call(build, plan, run, own=None):
    return build(plan, **(own or {}), **({"run": run} if "run" in inspect.signature(build).parameters else {}))


def latest(run, key, domain, version=None):
    """Тухайн ажлын хадгалсан үр дүн (version өгөөгүй бол сүүлийнх) → dict эсвэл None. d["_file"] — json зам."""
    fs = {int(f.stem.split(".v")[1]): f for f in (RUNS / run / key).glob(f"{domain}.v*.json")}
    if not fs or (version and version not in fs):
        return None
    f = fs[version or max(fs)]
    return {**json.loads(f.read_text(encoding="utf8")), "_file": f}
