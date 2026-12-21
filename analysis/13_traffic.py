"""13 · Замын хөдөлгөөний симуляцийн сүлжээ (вэб: lib/traffic — Сэлбэ төслийн микросимуляцийн хөдөлгүүр).
05_scenarios-ийн дараа ажиллуулна.  Гаралт: web/public/traffic/{now, soft_1..3, super_1..3}.json
  now        — одоогийн OSM зам (төслийн хил + bufferM), одоогийн өрх
  <scen>_<p> — I…p ээлжийн бүсэд хуучин гудамжийг авч, хувилбарын шинэ гудамжийг холбосон сүлжээ; үлдэх + шинэ өрх
Ирмэг бүр: p = оройнууд (EPSG:3857), c = ангиллын индекс (params.json → traffic.cls), h = тухайн ирмэгт хамгийн ойр өрхийн тоо.
portals = хайчилсан хүрээн дээрх үзүүрүүд (машин орж, гарах цэг)."""
import json
import numpy as np, geopandas as gpd, shapely
from shapely.geometry import LineString, Point
from shapely.ops import linemerge, unary_union
from shapely import STRtree
from pyproj import Transformer
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from common import *

T, pp, sc = P["traffic"], P["pop"], P["scenario"]
CLS = [c["k"] for c in T["cls"]]
HW = {"trunk": "trunk", "primary": "primary", "secondary": "secondary", "tertiary": "tertiary"}       # бусад: residential; service → service
B = rd("boundary").union_all(); A = B.buffer(T["bufferM"])
roads = rd("roads"); roads = roads[roads.cls.isin(["arterial", "local", "service"])].copy()
roads["k"] = np.where(roads.cls == "service", "service", roads.hw.map(HW).fillna("residential"))
roads = gpd.clip(roads, A).explode(index_parts=False).reset_index(drop=True); roads = roads[roads.geom_type == "LineString"]
u = rd("units"); Z = rd("scen_zones"); S = rd("scen_streets").explode(index_parts=False).reset_index(drop=True); F = rd("scen_features")
dw = rd("dwellings")
OUT = ROOT / "web/public/traffic"; OUT.mkdir(parents=True, exist_ok=True)
tr = Transformer.from_crs(CRS, 3857, always_xy=True)

def lines(g):
    return [x for x in (g.geoms if hasattr(g, "geoms") else [g]) if x.geom_type == "LineString" and x.length > 0.3]

MIN_EDGE, PORTAL_LEN = 15.0, 45.0
def tidy(edges, k):
    """Симуляцид зориулж топологийг цэвэрлэнэ: ойрхон (< MIN_EDGE) уулзваруудыг нэг зангилаа болгож, богино мухар салааг хасна;
    хайчилсан хүрээн дээрх орц/гарцын ирмэгийг гадагш сунгаж ≥ PORTAL_LEN болгоно (богино ирмэг дээр машин багтахгүй, уулзвар түгжигдэнэ)."""
    bd = A.boundary
    for _ in range(4):
        key = {}; ends = []
        for e in edges: ends.append([key.setdefault((round(c[0], 1), round(c[1], 1)), len(key)) for c in (e.coords[0], e.coords[-1])])
        xy = np.array(list(key)); deg = np.bincount(np.array(ends).ravel(), minlength=len(key))
        par = list(range(len(key)))
        def find(a):
            while par[a] != a: par[a] = par[par[a]]; a = par[a]
            return a
        drop = set()
        for i, (e, (a, b)) in enumerate(zip(edges, ends)):
            if e.length >= MIN_EDGE or a == b: continue
            pa, pb = bd.distance(Point(xy[a])) < 1, bd.distance(Point(xy[b])) < 1
            if pa or pb: continue                                   # орц/гарцыг хөндөхгүй
            if deg[a] == 1 or deg[b] == 1: drop.add(i); continue     # богино мухар салаа
            par[find(a)] = find(b)
        if not drop and all(find(i) == i for i in range(len(key))): break
        root = np.array([find(i) for i in range(len(key))]); pos = np.array([xy[root == r].mean(0) for r in range(len(key))]) if len(key) else xy
        out, ok = [], []
        for i, (e, (a, b)) in enumerate(zip(edges, ends)):
            if i in drop or (root[a] == root[b] and e.length < MIN_EDGE * 2): continue
            cs = list(e.coords); cs[0] = tuple(pos[root[a]]); cs[-1] = tuple(pos[root[b]])
            g = LineString(cs)
            if g.length > 0.5: out.append(g); ok.append(k[i])
        edges, k = out, ok
    res = []
    for e in edges:
        cs = [np.array(c[:2]) for c in e.coords]
        for end in (0, -1):
            if bd.distance(Point(cs[end])) < 1 and e.length < PORTAL_LEN:
                v = cs[end] - cs[1 if end == 0 else -2]; v = v / (np.linalg.norm(v) or 1)
                cs[end] = cs[end] + v * (PORTAL_LEN - e.length)
        res.append(LineString(cs))
    return res, k

def build(name, parts, pts, alt=None):
    """parts: [(geometry, ангилал)]; pts: GeoDataFrame(geometry=цэг, hh) — өрхийг ойрын ирмэгт онооно.
    alt: {нэр: pts} — ижил сүлжээн дээрх өөр эрэлт (гудамж шинэчлэхгүйгээр нягтруулсан тохиолдол)."""
    src = [g for g, _ in parts]; kinds = [k for _, k in parts]
    edges = lines(linemerge(unary_union(src)))
    tree = STRtree(src)
    mid = [e.interpolate(0.5, normalized=True) for e in edges]
    k = [kinds[i] for i in tree.nearest(mid)]
    # холбогдсон хамгийн том хэсгийг л үлдээнэ (тасархай үлдэгдэл дээр машин эргэлдэхгүй)
    key = {}; ends = []
    for e in edges:
        ab = []
        for c in (e.coords[0], e.coords[-1]): ab.append(key.setdefault((round(c[0], 1), round(c[1], 1)), len(key)))
        ends.append(ab)
    ends = np.array(ends); n = len(key)
    _, lab = connected_components(csr_matrix((np.ones(len(ends)), (ends[:, 0], ends[:, 1])), shape=(n, n)), directed=False)
    L = np.array([e.length for e in edges]); comp = lab[ends[:, 0]]
    big = np.bincount(comp, weights=L).argmax(); keep = comp == big
    edges = [e for e, m in zip(edges, keep) if m]; k = [x for x, m in zip(k, keep) if m]
    edges, k = tidy(edges, k)
    et = STRtree(edges); hh = np.zeros(len(edges))
    np.add.at(hh, et.nearest(list(pts.geometry)), pts.hh.values)
    bd = A.boundary
    # орц/гарц: гол, туслах зам хайчилсан хүрээг огтолсон үзүүр (гэр хорооллын гудамжны үзүүрээр машин гарахгүй)
    portals = {(round(c[0], 1), round(c[1], 1)) for e, x in zip(edges, k) if x in HW for c in (e.coords[0], e.coords[-1]) if bd.distance(Point(c)) < PORTAL_LEN and not A.buffer(-1).contains(Point(c))}
    def xy(cs): x, y = tr.transform(*np.array(cs).T[:2]); return [[round(float(a), 1), round(float(b), 1)] for a, b in zip(x, y)]
    js = {"name": name, "upm": round(1 / np.cos(np.radians(47.93)), 5), "hh": round(float(pts.hh.sum()), 1), "portals": xy(sorted(portals)) if portals else [],
          "edges": [{"p": xy(e.simplify(0.4).coords), "c": CLS.index(x), "h": round(float(h), 1)} for e, x, h in zip(edges, k, hh)]}
    for a, ap in (alt or {}).items():
        h2 = np.zeros(len(edges)); np.add.at(h2, et.nearest(list(ap.geometry)), ap.hh.values)
        js.setdefault("alt", {})[a] = {"hh": round(float(ap.hh.sum()), 1), "h": [round(float(v), 1) for v in h2]}
    (OUT / f"{name}.json").write_text(json.dumps(js, separators=(",", ":")), encoding="utf8")
    km = {x: round(sum(e.length for e, y in zip(edges, k) if y == x) / 1000, 1) for x in CLS}
    el = np.array([e.length for e in edges])
    print(f"{name:8s} ирмэг {len(edges):4d} · {el.sum() / 1000:5.1f} км (тасархай {L[~keep].sum() / 1000:.1f}) · хамгийн богино {el.min():.0f} м, <15 м {int((el < 15).sum())} · портал {len(portals):2d} · өрх {pts.hh.sum():6.0f} ·", {a: b for a, b in km.items() if b})
    return L[keep].sum()

base = [(g, k) for g, k in zip(roads.geometry, roads.k)]

low = dw.kind.isin(["house", "ger"])
future = {}
for scen in ("soft", "super"):
    for p in (1, 2, 3):
        blk = set(u[u.redev & (u.phase <= p)].blk)
        zone = Z[Z.zone == "ger"].union_all().intersection(u[u.blk.isin(blk)].union_all().buffer(14))
        core = zone.buffer(-5)
        kept = []
        for g, k in base:
            if k in HW: kept.append((g, k)); continue           # гол, туслах зам хэвээр
            for x in lines(g.difference(core)): kept.append((x, k))
        st = S[(S.scen == scen) & (S.zone == "ger") & (S.phase <= p)]
        new = [(g, "s_" + c) for g, c in zip(st.geometry, st.cls)]
        # шинэ гудамжны сул үзүүрийг ойрын үлдсэн замд холбоно (≤ 30 м)
        old = unary_union([g for g, _ in kept]); allnew = unary_union([g for g, _ in new]) if new else None
        con = []
        for g, c in new:
            for end in (Point(g.coords[0]), Point(g.coords[-1])):
                d = old.distance(end)
                if d < 0.3 or d > 30: continue
                if allnew.difference(g).distance(end) < 0.3: continue      # өөр шинэ гудамжтай аль хэдийн нийлсэн
                q = shapely.ops.nearest_points(end, old)[1]; con.append((LineString([end, q]), c))
        f = F[(F.scen == scen) & (F.zone == "ger") & (F.phase <= p) & (F.kind == "bld") & (F.role == "res")]
        nh = gpd.GeoDataFrame({"hh": f.area.values * (f.floors.values - f.com.values) * pp["aptNetRatio"] / sc["unitM2"]}, geometry=f.geometry.centroid.values, crs=CRS)
        stay = dw[~(dw.blk.isin(blk) & low)][["geometry", "hh"]]
        import pandas as pd
        future[f"{scen}_{p}"] = pd.concat([stay, nh], ignore_index=True)
        build(f"{scen}_{p}", kept + new + con, future[f"{scen}_{p}"])
build("now", base, dw[["geometry", "hh"]], future)
