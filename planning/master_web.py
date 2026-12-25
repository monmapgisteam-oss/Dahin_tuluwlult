"""Ерөнхий төлөвлөгөөг вэбийн болон ажлын өгөгдөл болгоно (A талбай; B талбайн мөрүүд хэвээр).

  python -B planning/master_web.py [--3d]      # master.py, master_art.py-ийн дараа; --3d: зөвхөн 3D загвар, гудамжны тоноглол

outputs/master/<загвар>.gpkg → data/work.gpkg (plan_features, plan_streets), web/public/data/{plans,plan_streets,plan_roads,plan_trees}.geojson, web/public/scen3d/plans.json
Дараа нь analysis/{plan_grading,13_traffic,16_benefits,19_footprints}.py-г ажиллуулна.
Газрын хуваалт давхцахгүй: үерийн зурвас, талбай, ой, хүрээлэн → барилгын эргэн тойрны нэгж талбар → үлдсэн ногоон.
"""
import ast, json, math, sys, time
from concurrent.futures import ProcessPoolExecutor

import geopandas as gpd, numpy as np, pandas as pd, rasterio, shapely as sh
from pyproj import Transformer
from scipy.spatial import Delaunay
from shapely.ops import unary_union

from lib import CRS, PLANS, ROOT, WORK, Plan, elev, read
from master import HW, OUT, axis, lines, polys
from master_art import accent, pitched, roof_color
from streets import HALF, SECT

WEB = ROOT / "web/public/data"; MESH = ROOT / "web/public/scen3d/plans.json"
TR = Transformer.from_crs(CRS, 3857, always_xy=True)
LOT0 = {p: 100000 * (i + 1) for i, p in enumerate(PLANS)}      # хуучин талбарын дугаартай давхцахгүй
TREES = 6000                                                    # 3D зурагт нэг загварын модны дээд тоо


def suit_fn():
    """Тохиромжийн оноо: analysis/05_scenarios.py-ийн яг тэр хоёр функц"""
    import common, shapely
    from rasterio import features; from rasterio.transform import from_origin; from pathlib import Path
    src = (ROOT / "analysis/05_scenarios.py").read_text(encoding="utf8"); t = ast.parse(src); keep = [n for n in t.body if isinstance(n, ast.FunctionDef) and n.name in ("suitability", "suit_mean")]
    m = Transformer.from_crs(CRS, 3857, always_xy=True).transform; ns = dict(ROOT=ROOT, P=common.P, SC=common.P["scenario"], json=json, np=np, shapely=shapely, features=features, from_origin=from_origin, rasterio=rasterio, TO_MERC=m)
    exec(compile(ast.Module(keep, []), "05", "exec"), ns); ns["SCORE"], *_, ns["GRID"] = ns["suitability"](); return ns["suit_mean"]


def zonal(geoms):
    with rasterio.open(ROOT / "data/slope_5m.tif") as s: a, t = s.read(1), s.transform
    out = []
    for g in geoms:
        x0, y0, x1, y1 = g.bounds; xx, yy = np.meshgrid(np.arange(x0 + 1, x1, 4), np.arange(y0 + 1, y1, 4)); q = np.c_[xx.ravel(), yy.ravel()]; q = q[sh.contains_xy(g, *q.T)] if len(q) else q
        if not len(q): q = np.array(g.representative_point().coords)
        c, r = ~t * (q[:, 0], q[:, 1]); v = a[np.clip(np.asarray(r).astype(int), 0, a.shape[0] - 1), np.clip(np.asarray(c).astype(int), 0, a.shape[1] - 1)]; v = v[(v >= 0) & (v < 500)]; out.append(round(float(v.mean()), 1) if len(v) else 0.)
    return out


def tag(g, zones, units):
    """Дүрс бүрийн төлөвлөх газар (zid), хэсэг (blk): хамгийн ойрынх"""
    c = sh.point_on_surface(np.asarray(g, dtype=object)); near = lambda t: sh.STRtree(np.asarray(t.geometry)).query_nearest(c, all_matches=False)[1]
    return zones.zid.values[near(zones)].astype(int), units.blk.values[near(units)].astype(int)


def split(g, seeds, reach):
    """g-г барилга бүрд ойр хэсгээр нь хуваана (Воронойн зааг), барилгаас reach м-ээс холгүй"""
    pts, own = [], []
    for i, b in enumerate(seeds):
        c = np.asarray(sh.segmentize(b.exterior, 4).coords)[:-1]; pts.append(c); own += [i] * len(c)
    pts = np.vstack(pts); pts, k = np.unique(pts.round(2), axis=0, return_index=True); own = np.array(own)[k]; cell = np.array(sh.voronoi_polygons(sh.multipoints(pts), extend_to=g.envelope).geoms); at = sh.STRtree(cell).query(sh.points(pts), predicate="within"); cells = [[] for _ in seeds]
    for p, c in at.T: cells[own[p]].append(cell[c])
    return [sh.union_all([sh.intersection(sh.intersection(sh.union_all(c), b.buffer(r)), g), b]) if c else b for c, b, r in zip(cells, seeds, reach)]


def shapes(plan):
    f = OUT / f"{plan}.gpkg"; L = {k: gpd.read_file(f, layer=k) for k in gpd.list_layers(f).name}; p = Plan(plan, "A"); get = lambda k: list(L[k].geometry) if k in L else []; zones = p.zones; units = read("units"); B = L["bld"]; bld = list(B.geometry); allb = unary_union(bld); land = unary_union(get("land"))
    r = p.roads[p.roads.cls.isin(["arterial", "local", "service"])]; st = [(g, c) for g, c in zip(L["street"].geometry, L["street"].cls)]; K = dict(zip(L["surf"].kind, L["surf"].geometry)); surf = lambda *a: unary_union([K[k] for k in a if k in K]) if any(k in K for k in a) else sh.Polygon()
    raw = [g for g, _ in st]; ax = list(r.geometry)
    for i, (g, c) in enumerate(st):      # үзүүр залгагдах тэнхлэгээ .4 м давна: сүлжээний тооцоонд уулзвар тасрахгүй
        q = np.asarray(g.coords)[:, :2].copy(); rest = unary_union(raw[:i] + raw[i + 1:] + ax)
        for a, b in ((0, 1), (-1, -2)):
            if rest.distance(sh.Point(q[a])) < 1.5: v = q[a] - q[b]; q[a] = q[a] + v / max(np.hypot(*v), 1e-6) * (rest.distance(sh.Point(q[a])) + .4)
        st[i] = (sh.LineString(q), c)
    car = surf("car", "bay", "bike", "walk"); rest = land.difference(car).buffer(-.3).buffer(.3); rows = []; k = L["park"]; pick = lambda *a: unary_union(list(k.geometry[k.kind.isin(a)])).buffer(0) if len(k) else sh.Polygon(); near = allb.buffer(3)
    for role, g in (("corridor", p.flood), ("pocket", unary_union(get("plaza"))), ("slope", pick("forest")), ("park", unary_union([pick("park", "green", "brook"), *get("pond"), *[w.buffer(2.5) for w in get("water")]]))):
        g = g.intersection(rest).difference(near); rest = rest.difference(g); rows += [dict(kind="green", role=role, geometry=q) for q in polys(g, 6)]
    lot = split(rest, bld, [60. if a != "res" else 9. for a in B.role]); rest = rest.difference(unary_union(lot).buffer(.01)); rows += [dict(kind="green", role="park", geometry=q) for q in polys(rest.buffer(-.4).buffer(.4), 12)]
    yard = [(l.difference(b.buffer(.5)), a) for l, b, a in zip(lot, bld, B.role) if a != "res"]; rows += [dict(kind="green", role="yard", geometry=q) for g, _ in yard for q in polys(g, 20)]
    court = unary_union(get("court")).buffer(0).intersection(unary_union([l for l, a in zip(lot, B.role) if a == "res"])).difference(allb.buffer(.5)); rows += [dict(kind="green", role="court", geometry=q) for q in polys(court, 20)]
    ids = [LOT0[plan] + i for i in range(len(bld))]; rows += [dict(kind="lot", role=a, lot=i, geometry=sh.make_valid(l)) for i, l, a in zip(ids, lot, B.role)]
    F = gpd.GeoDataFrame(rows, crs=CRS); b = gpd.GeoDataFrame(dict(kind="bld", role=B.role, floors=np.maximum(B.floors, 2), com=np.minimum(B.com, np.maximum(B.floors, 2) - 1), lot=ids), geometry=bld, crs=CRS); F = gpd.GeoDataFrame(pd.concat([F, b], ignore_index=True), crs=CRS)
    F["scen"], F["site"] = plan, "A"; F["zid"], F["blk"] = tag(F.geometry, zones, units); F["area"] = F.area.round(); F["slope"] = zonal(F.geometry); F["suit"] = np.round(np.nan_to_num(suit_fn()(F.geometry.values)), 1); F[["floors", "com", "lot"]] = F[["floors", "com", "lot"]].fillna(0).astype(int)
    S = gpd.GeoDataFrame(dict(scen=plan, site="A", cls=[{"main": "collector", "lane": "access"}.get(c, c) for _, c in st], len=[round(g.length) for g, _ in st]), geometry=[g for g, _ in st], crs=CRS); S["blk"] = tag(S.geometry, zones, units)[1]
    own = unary_union([a.buffer(HW.get(h, 4)) for a, h in zip(r.geometry, r.hw)]); path = unary_union([g.buffer(w / 2) for g, w in zip(L["path"].geometry, L["path"].w)]).difference(unary_union([car, own, surf("strip")])); keep = p.boundary.difference(allb.buffer(.5))
    R = gpd.GeoDataFrame([dict(scen=plan, site="A", kind=a, geometry=unary_union(polys(g.intersection(keep), 4))) for a, g in (("road", surf("car", "bay")), ("walk", unary_union([surf("walk"), path])), ("bike", surf("bike", "xbike")))], crs=CRS)
    t = L["tree"]; t = t.sample(min(len(t), TREES), random_state=3); T = gpd.GeoDataFrame(dict(scen=plan, site="A", sp=t.sp, h=(t.r * 2.5).round(1), rot=(np.arange(len(t)) * 137) % 360), geometry=t.geometry, crs=CRS); T = T[T.within(p.boundary)]
    return F, S, R, T, props(plan, L["item"], get("ger")), [mesh(plan, i, a, b) for i, (a, b) in enumerate(zip(B.itertuples(), F[F.kind == "bld"].itertuples()))], ways(plan, L, p, surf, own, allb)


def mesh(plan, i, art, r):
    """Нэг барилгын 3D өгөгдөл: хананы хүрээ, дээврийн тор, z — налуу дээврийн нэмэлт өндөр, col — дээврийн өнгө"""
    ox, oy = ORIGIN; g = r.geometry.simplify(.1); g = g if g.geom_type == "Polygon" else r.geometry; _, l, w = axis(g); hip = bool(pitched(plan, art, w, g.area / max(l * w, 1) > .84)); edge = np.vstack([np.asarray(sh.segmentize(q, 4).coords)[:-1, :2] for q in (g.exterior, *g.interiors)])
    if hip:      # дөрвөн налуутай дээвэр: нурууны хоёр үзүүр + хүрээ
        t, l, w = axis(g); u = np.array([math.cos(t), math.sin(t)]); m = np.array(g.minimum_rotated_rectangle.centroid.coords[0]); s = np.linspace(-1, 1, 5)[:, None] * max(l / 2 - w * .42, .5); inn = m + s * u; inn = inn[sh.contains_xy(g, *inn.T)]
    else:
        x0, y0, x1, y1 = g.bounds; xx, yy = np.meshgrid(np.arange(x0 + 2, x1, 6), np.arange(y0 + 2, y1, 6)); inn = np.c_[xx.ravel(), yy.ravel()]; inn = inn[sh.contains_xy(g.buffer(-2), *inn.T)]
    pts = np.vstack([edge, inn]); tri = Delaunay(pts).simplices; tri = tri[sh.contains_xy(g.buffer(.02), *pts[tri].mean(axis=1).T)]; z = np.r_[np.zeros(len(edge)), np.full(len(inn), min(w * .3, 3.6) if hip else 0.)]; rings = []; h = elev(edge)
    for q in (g.exterior, *g.interiors):
        c = np.asarray(q.coords)[:, :2]; c = c[::-1] if q.is_ccw else c; x, y = TR.transform(*c.T); rings.append({"xy": np.round(np.c_[x - ox, y - oy], 2).ravel().tolist(), "len": np.round(np.hypot(*np.diff(c, axis=0).T), 2).tolist()})
    x, y = TR.transform(*pts.T); out = {"s": plan, "t": "A", "role": r.role, "fl": int(r.floors), "com": int(r.com), "g0": round(float(np.percentile(h, 80)), 2), "gb": round(float(h.min()) - .8, 2), "col": list(roof_color(plan, i, art)), "ac": accent(plan, i, art) if r.role == "res" else 1, "eq": [[k, *np.round(np.c_[TR.transform(*q.T)] - [ox, oy], 1).ravel().tolist()] for q, k in rooftop(g, r.floors)], "rings": rings, "pts": np.round(np.c_[x - ox, y - oy], 2).ravel().tolist(), "tri": tri.ravel().astype(int).tolist()}
    return out | ({"z": z.round(2).tolist()} if hip else {})


def yurt(plan, g):
    """Гэр асар: цагаан хана, шовгор дээвэр"""
    ox, oy = ORIGIN; c = g.centroid; r = math.sqrt(g.area / math.pi); a = np.linspace(0, -2 * np.pi, 17); e = np.c_[c.x + r * np.cos(a), c.y + r * np.sin(a)]; x, y = TR.transform(*np.vstack([e[:-1], [[c.x, c.y]]]).T); xy = np.round(np.c_[x - ox, y - oy], 2); h = elev(e)
    return {"s": plan, "t": "A", "role": "ger", "fl": 1, "com": 0, "g0": round(float(np.percentile(h, 80)), 2), "gb": round(float(h.min()) - .5, 2), "col": [252, 250, 244], "rings": [{"xy": np.vstack([xy[:-1], xy[:1]]).ravel().tolist(), "len": [round(r * .39, 2)] * 16}],
            "pts": xy.ravel().tolist(), "tri": [k for i in range(16) for k in (i, (i + 1) % 16, 16)], "z": [0.] * 16 + [round(r * .42, 2)]}


def props(plan, item, ger):
    """Гудамжны амьдрал: зогссон, явж буй машин, гэрэлтүүлэг; гэр асар. h — өндөр, м; rot — хойноос цагийн зүү дагуу"""
    rng = np.random.default_rng(3); out = [dict(k="ger", h=round(1.2 * math.sqrt(g.area / math.pi), 1), rot=0, geometry=g.centroid) for g in ger]
    for r in item[item.k != "tree"].itertuples(): out.append(dict(k="lamp", h=7, rot=int(r.rot), geometry=r.geometry) if r.k == "lamp" else dict(k=f"car{rng.choice(5, p=[.36, .24, .2, .12, .08])}", h=1.5, rot=int(r.rot), geometry=r.geometry))
    return gpd.GeoDataFrame(out, crs=CRS).assign(scen=plan, site="A")


def ways(plan, L, p, surf, own, built):
    """Замын ангилал, шугамаар: main, local, lane — машин зам; bike — тусгаарласан дугуйн зам, share — машинтай хуваалцах; walk — явган зам; old — одоогийн зам. m — маршрутын урт"""
    out = []; drive = unary_union([surf("car", "bay"), own]); add = lambda k, g, m=None: out.extend(dict(k=k, m=round(q.length if m is None else m * q.length), geometry=q) for q in lines(g, 3)) if not g.is_empty else None
    for g, c in zip(L["street"].geometry, L["street"].cls):
        add(c, g); o = HALF[c] - SECT[c][3] / 2; [add("walk", g.offset_curve(s * o).difference(drive.buffer(-.5))) for s in (1, -1)]
    for g, k in zip(L["bike"].geometry, L["bike"].kind):
        if k == "street": [add("bike", g.offset_curve(s * 5.9), .5) for s in (1, -1)]      # хоёр талын зурвас нэг маршрут
        else: add("share" if k == "shared" else "bike", g)
    add("walk", surf("verge")); green = unary_union([g.buffer(2.6) for g, k in zip(L["bike"].geometry, L["bike"].kind) if k == "green"] or [sh.Polygon()])
    for g in L["path"].geometry: add("walk", g.difference(unary_union([drive, green])))
    for g, k in zip(L["bike"].geometry, L["bike"].kind):
        if k == "green": add("walk", g.offset_curve(2.3).difference(drive))      # хүрээлэнгийн зам: дугуй, явган зэрэгцээ
    r = p.roads[p.roads.cls.isin(["arterial", "local", "service"])]; [add("old", g.intersection(p.boundary)) for g in r.geometry]
    return gpd.GeoDataFrame(out, crs=CRS).assign(scen=plan)


def rooftop(g, fl):
    """Дээврийн тоноглол: шатны гарц (0), нарны хавтан (1) — дөрвөн өнцөг"""
    t, l, w = axis(g); u = np.array([math.cos(t), math.sin(t)]); v = np.array([-u[1], u[0]]); v = v if v[1] > 0 else -v; m = np.array(g.centroid.coords[0]); safe = g.buffer(-1.6); out, used = [], []
    def add(a, b, x, y, k):
        q = np.array([m + u * (a - x) + v * (b - y), m + u * (a + x) + v * (b - y), m + u * (a + x) + v * (b + y), m + u * (a - x) + v * (b + y)]); s = sh.Polygon(q)
        if safe.contains(s) and not any(s.distance(o) < .5 for o in used): used.append(s); out.append((q, k))
    n = max(1, round(l / 24))
    for i in range(n): add(-l / 2 + (i + .5) * l / n, 0, 2.3, 1.6, 0)
    if fl <= 8:
        for a in np.arange(-l / 2 + 4, l / 2 - 3, 2.6):
            for b in ((-2.6, 2.6) if w > 11 else (0,)): add(a, b, 1.1, .85, 1)
    return out


ORIGIN = json.loads(MESH.read_text(encoding="utf8"))["origin"]


def web(g, name, fields, digits=1e-7):
    """Вэбийн файлд A талбайн мөрийг солино; бусад мөр (B талбай, одоогийн гудамж) хэвээр"""
    old = gpd.read_file(WEB / f"{name}.geojson"); old = old[(old.site != "A") | ((old.cls == "existing") if "cls" in old else False)]; g = g[[*fields, "geometry"]].copy()
    if g.geom_type.str.contains("Polygon").all(): g.geometry = g.geometry.simplify(.12)
    g = g.to_crs(4326)
    if g.geom_type.str.contains("Polygon").all(): g.geometry = g.geometry.buffer(0)
    g.geometry = sh.set_precision(g.geometry.values, digits); bad = ~g.is_valid; g.loc[bad, "geometry"] = g.geometry[bad].buffer(0); thin = g.is_empty & (g.kind == "green") if "kind" in g else g.is_empty & False; g = g[~thin]      # хэт нимгэн үлдэгдэл ногоон
    assert not g.is_empty.any() and g.is_valid.all(), name; out = pd.concat([g, old[[*fields, "geometry"]]], ignore_index=True)
    for c in ("floors", "com", "lot", "blk", "zid", "rot"):
        if c in out: out[c] = out[c].astype(int)
    tmp = WEB / f"{name}.tmp"; tmp.write_text(gpd.GeoDataFrame(out, crs=4326).to_json(drop_id=True, na="null", separators=(",", ":")), encoding="utf8"); tmp.replace(WEB / f"{name}.geojson")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    with ProcessPoolExecutor(5) as ex: got = list(ex.map(shapes, PLANS))
    X = gpd.GeoDataFrame(pd.concat([g[4] for g in got], ignore_index=True), crs=CRS).to_crs(4326); X.geometry = sh.set_precision(X.geometry.values, 1e-7); (WEB / "plan_props.geojson").write_text(X.to_json(drop_id=True, separators=(",", ":")), encoding="utf8"); print(X.k.value_counts().to_dict())
    W = gpd.GeoDataFrame(pd.concat([g[6] for g in got], ignore_index=True), crs=CRS); print((W.pivot_table(index="k", columns="scen", values="m", aggfunc="sum") / 1000).round(1).to_string()); W.geometry = W.geometry.simplify(.15); W = W.to_crs(4326); W.geometry = sh.set_precision(W.geometry.values, 1e-6); W = W[~W.is_empty]; (WEB / "plan_ways.geojson").write_text(W[["scen", "k", "m", "geometry"]].to_json(drop_id=True, separators=(",", ":")), encoding="utf8")
    F, S, R, T = (gpd.GeoDataFrame(pd.concat([g[i] for g in got], ignore_index=True), crs=CRS) for i in range(4))
    if "--3d" not in sys.argv:
      for layer, g in (("plan_features", F), ("plan_streets", S)):
          old = read(layer); g = g.assign(zone="ger", phase=1); gpd.GeoDataFrame(pd.concat([g[[c for c in old.columns]], old[old.site != "A"]], ignore_index=True), crs=CRS).to_file(WORK, layer=layer, driver="GPKG")
      web(F, "plans", ["scen", "site", "zid", "kind", "role", "floors", "com", "lot", "blk", "slope", "suit", "area"]); web(S, "plan_streets", ["scen", "site", "cls", "blk", "len"], 1e-8); web(R, "plan_roads", ["scen", "site", "kind"]); web(T, "plan_trees", ["scen", "site", "sp", "h", "rot"])
    d = json.loads(MESH.read_text(encoding="utf8")); d.pop("ger", None); d["b"] = [b for g in got for b in g[5]] + [b for b in d["b"] if b["t"] != "A"]; MESH.write_text(json.dumps(d, separators=(",", ":")), encoding="utf8")
    (ROOT / "web/src/config/master.json").write_text(json.dumps({"v": int(time.time())}), encoding="utf8")      # нээлттэй хуудас шинэ зургаа авна
    for p in PLANS:
        f = F[F.scen == p]; print(p, f.kind.value_counts().to_dict(), {k: round(v / 1e4, 1) for k, v in f[f.kind == "green"].groupby("role").area.sum().items()}, "талбар га", round(f[f.kind == "lot"].area.sum() / 1e4, 1), "мод", (T.scen == p).sum())
