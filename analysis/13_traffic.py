"""13 · Замын хөдөлгөөний симуляцийн сүлжээ (вэб: lib/traffic — Сэлбэ төслийн микросимуляцийн хөдөлгүүр).
05_scenarios-ийн дараа ажиллуулна.  Гаралт: web/public/traffic/plans/{now, <хувилбар>.<талбай>}.json   (талбай: A, B)
  now           — одоогийн OSM зам (төслийн хил + bufferM), одоогийн өрх
  <scen>.<site> — одоогийн БҮХ зам хэвээр + хувилбарын шинэ гудамж (одоогийн замын тэнхлэгт уулзвараар холбогдоно); үлдэх + шинэ өрх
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

T, pp, sc = P["traffic"], P["pop"], P["scenario"]
CLS = [c["k"] for c in T["cls"]]
HW = {"trunk": "trunk", "primary": "primary", "secondary": "secondary", "tertiary": "tertiary"}       # бусад: residential; service → service
B = rd("boundary").union_all(); A = B.buffer(T["bufferM"])
roads = rd("roads"); roads = roads[roads.cls.isin(["arterial", "local", "service"])].copy()
roads["k"] = np.where(roads.cls == "service", "service", roads.hw.map(HW).fillna("residential"))
roads = gpd.clip(roads, A).explode(index_parts=False).reset_index(drop=True); roads = roads[roads.geom_type == "LineString"]
S = rd("plan_streets").explode(index_parts=False).reset_index(drop=True); F = rd("plan_features")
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
    # Одоогийн мухар замыг үргэлжлүүлсэн холбоос гудамж нэг шугам болж нийлдэг: шинэ гудамжны үзүүр дээр хувааж,
    # ирмэг бүр өөрийн ангилалтай (одоогийн зам / шинэ гудамж) үлдэнэ.
    cut = {(round(c[0], 2), round(c[1], 2)) for g, x in parts if x.startswith("s_") for c in (g.coords[0], g.coords[-1])}
    split = []
    for e in edges:
        cs = list(e.coords); start = 0
        for i in range(1, len(cs) - 1):
            if (round(cs[i][0], 2), round(cs[i][1], 2)) in cut:
                split.append(LineString(cs[start:i + 1])); start = i
        split.append(LineString(cs[start:]))
    edges = split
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
# Нүүх өрх (05_scenarios.py → planLand.json → sites.<талбай>.gone.d): чөлөөлөх сууц, гэрийн өрх шинэ барилгад шилжинэ.
LAND = json.loads((ROOT / "web/src/config/planLand.json").read_text(encoding="utf8"))["sites"]
base_tree = STRtree([g for g, _ in base])
future, total = {}, {}
for site in LAND:
    stay = dw[~dw.did.isin(LAND[site]["gone"]["d"])][["geometry", "hh"]]
    for scen in sc["lowRiseFloors"]:
        name = f"{scen}.{site}"
        st = S[(S.scen == scen) & (S.site == site)]
        new = [(g, "s_" + c) for g, c in zip(st.geometry, st.cls)]
        # Шинэ гудамжны үзүүр одоогийн замын тэнхлэг дээр байгаа: тэр цэгт замд орой нэмж уулзвар үүсгэнэ.
        ends = [Point(c) for g, _ in new for c in (g.coords[0], g.coords[-1])]
        kept, joined = list(base), 0
        for end in ends:
            for j in base_tree.query(end, predicate="dwithin", distance=0.05):
                kept[j] = (shapely.snap(kept[j][0], end, 0.06), kept[j][1]); joined += 1
        f = F[(F.scen == scen) & (F.site == site) & (F.kind == "bld") & (F.role == "res")]
        assert len(st) and len(f), name
        shifted = {}
        for delta in range(-2, 4):
            floors = np.maximum(2, f.floors.values + delta)
            # Вэбийн scenQty-тэй ижил тоймлосон талбай.
            hh = f["area"].values * (floors - f.com.values) * pp["aptNetRatio"] / sc["unitM2"]
            nh = gpd.GeoDataFrame({"hh": hh}, geometry=f.geometry.centroid.values, crs=CRS)
            shifted[name if delta == 0 else f"{name}:{delta}"] = pd.concat([stay, nh], ignore_index=True)
        future.update(shifted)
        total[name] = build(name, kept + new, shifted.pop(name), shifted)
        print(f"         шинэ гудамж {st.length.sum() / 1000:.1f} км · одоогийн замтай уулзвар {joined}")
total["now"] = build("now", base, dw[["geometry", "hh"]], future)
# Одоогийн зам бүрэн хадгалагдсан: хувилбарын сүлжээ одоогийнхоос богино байж болохгүй.
assert all(v >= total["now"] - 1 for v in total.values()), total
# Хуучин нэршлийн (ээлж, нөөц газраар ялгасан: soft_3, soft_3_v) файлыг үлдээхгүй.
# now-ubhub.json зэрэг өөр скриптийн (ubhub_traffic.py) файлд хүрэхгүй.
for path in OUT.glob("*_[0-9]*.json"):
    if path.stem not in total: path.unlink()
