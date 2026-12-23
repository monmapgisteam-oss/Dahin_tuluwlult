"""13 · Замын хөдөлгөөний симуляцийн сүлжээ (вэб: lib/traffic — Сэлбэ төслийн микросимуляцийн хөдөлгүүр).
15_screening-ийн дараа ажиллуулна.  Гаралт: web/public/traffic/plans/{now, <хувилбар>_<ээлж>[_v]}.json
  now        — одоогийн OSM зам (төслийн хил + bufferM), одоогийн өрх
  <scen>_<p> — I…p ээлжийн бүсэд хуучин гудамжийг авч, хувилбарын шинэ гудамжийг холбосон сүлжээ; үлдэх + шинэ өрх
Ирмэг бүр: p = оройнууд (EPSG:3857), c = ангиллын индекс (params.json → traffic.cls), h = тухайн ирмэгт хамгийн ойр өрхийн тоо.
portals = хайчилсан хүрээн дээрх үзүүрүүд (машин орж, гарах цэг)."""
import json
import pandas as pd
import numpy as np, geopandas as gpd, shapely
from shapely.geometry import LineString, Point
from shapely.ops import linemerge, unary_union
from shapely import STRtree
from pyproj import Transformer
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from common import *
from retention import retained_parcels
from release_order import release_constraints

T, pp, sc = P["traffic"], P["pop"], P["scenario"]
CLS = [c["k"] for c in T["cls"]]
HW = {"trunk": "trunk", "primary": "primary", "secondary": "secondary", "tertiary": "tertiary"}       # бусад: residential; service → service
B = rd("boundary").union_all(); A = B.buffer(T["bufferM"])
roads = rd("roads"); roads = roads[roads.cls.isin(["arterial", "local", "service"])].copy()
roads["k"] = np.where(roads.cls == "service", "service", roads.hw.map(HW).fillna("residential"))
roads = gpd.clip(roads, A).explode(index_parts=False).reset_index(drop=True); roads = roads[roads.geom_type == "LineString"]
u = rd("units"); Z = rd("scen_zones"); S = rd("scen_streets").explode(index_parts=False).reset_index(drop=True); F = rd("scen_features")
dw = rd("dwellings")
OUT = ROOT / "web/public/traffic/plans"; OUT.mkdir(parents=True, exist_ok=True)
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
        root = np.array([find(i) for i in range(len(key))])
        pos = np.zeros_like(xy)
        np.add.at(pos, root, xy)
        pos /= np.maximum(np.bincount(root, minlength=len(key)), 1)[:, None]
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
# 02_prepare.py — сууцтай барилгын мөрийн дарааллын дараа гэрийн цэгүүд ордог.
buildings = rd("buildings")
homes = buildings[buildings.hh > 0].reset_index(drop=True)
dw_homes = dw.set_index("did").loc[homes.index + 1]
assert np.all(shapely.distance(homes.centroid.values, dw_homes.geometry.values) < 0.01)
assert np.array_equal(homes.blk.values, dw_homes.blk.values, equal_nan=True)
# Үр өгөөж, нүүлгэлтийн тооцоотой адил наалдсан барилгуудын эцсийн төлвийг авна.
screening = json.loads((WEB / "screening.json").read_bytes())
held = set(screening["keepDid"])
kept_bids = {a["id"] for a in screening["assets"] if a["k"] == "b" and (a["c2"] == 2 or a["fl"] == 2)}
protected = buildings[buildings.bid.isin(kept_bids)]
assert set(homes.index[homes.bid.isin(kept_bids)] + 1) == held.intersection(dw_homes.index), "Refresh 15_screening.py"
low = dw.kind.isin(["house", "ger"]) & ~dw.did.isin(held)
no_cross = buildings[buildings.bid.isin(protected.bid) | ~buildings.blk.isin(u[u.redev].blk) | ~buildings.ug.isin(["house", "aux"])].union_all().buffer(2)
future = {}
no_cross = no_cross.union(retained_parcels(rd("parcels"), buildings, rd("gers"), protected).union_all().buffer(2))
dependencies = release_constraints(u, buildings, rd("gers"), rd("parcels"))
ger_zone = Z[Z.zone == "ger"].union_all()
vacant_zone = Z[Z.zone == "vacant"].union_all()
for p, vacant in ((p, v) for p in (1, 2, 3) for v in (False, True)):
    blk = set(u[u.redev & (u.phase <= p)].blk)
    protected_phase = no_cross.union(dependencies[dependencies.phase > p].union_all())
    zone = ger_zone.intersection(u[u.blk.isin(blk)].union_all().buffer(14))
    if vacant: zone = zone.union(vacant_zone)
    core = zone.buffer(-5)
    kept = []
    for g, k in base:
        if k in HW: kept.append((g, k)); continue           # гол, туслах зам хэвээр
        for x in lines(g.difference(core)): kept.append((x, k))
    old = unary_union([g for g, _ in kept])
    stay = dw[~(dw.blk.isin(blk) & low)][["geometry", "hh"]]
    for scen in sc["lowRiseFloors"]:
        ident = f"{scen}_{p}" + ("_v" if vacant else "")
        def active(g):
            return g[(g.scen == scen) & (((g.zone == "ger") & (g.phase <= p)) | ((g.zone == "vacant") & vacant))]
        st = active(S)
        new = [(g, "s_" + c) for g, c in zip(st.geometry, st.cls)]
        # шинэ гудамжны сул үзүүрийг ойрын үлдсэн замд холбоно (≤ 30 м)
        other_streets = STRtree([g for g, _ in new])
        avoid = protected_phase.union(active(F)[lambda g: g.kind == "bld"].union_all().buffer(2))
        con = []
        for i, (g, c) in enumerate(new):
            for end in (Point(g.coords[0]), Point(g.coords[-1])):
                d = old.distance(end)
                if d < 0.3 or d > 30: continue
                if any(j != i for j in other_streets.query(end, predicate="dwithin", distance=.3)): continue
                q = shapely.ops.nearest_points(end, old)[1]
                connector = LineString([end, q])
                if not avoid.intersects(connector): con.append((connector, c))
        f = active(F)
        f = f[(f.kind == "bld") & (f.role == "res")]
        shifted = {}
        for delta in range(-2, 4):
            floors = np.maximum(2, f.floors.values + delta)
            # Вэбийн scenQty-тэй ижил тоймлосон талбай.
            hh = f["area"].values * (floors - f.com.values) * pp["aptNetRatio"] / sc["unitM2"]
            nh = gpd.GeoDataFrame({"hh": hh}, geometry=f.geometry.centroid.values, crs=CRS)
            key = ident if delta == 0 else f"{ident}:{delta}"
            shifted[key] = pd.concat([stay, nh], ignore_index=True)
        future.update(shifted)
        build(ident, kept + new + con, shifted.pop(ident), shifted)
build("now", base, dw[["geometry", "hh"]], future)
