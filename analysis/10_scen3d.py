"""10 · Хувилбарын 3D харагдацын өгөгдөл (вэб).  Хэрэглээ:  python 10_scen3d.py     (05, 08-ын дараа)
  web/public/scen3d/plans.json     шинэ барилга: хананы хүрээ + дээврийн гурвалжин тор + суурийн түвшин (давхрыг вэб дээр өөрчилж болохоор өндрийг вэб тооцно)
  web/public/data/plan_roads.geojson   зорчих хэсэг / явган зам — бодит өргөнөөр (полигон)
  web/public/data/scen_ground.geojson  цэвэрлэсэн бүсийн суурь өнгө (ээлжээр) — доорх ортофотоны хуучин дээврийг хаана
  web/public/data/plan_trees.geojson   мод: ногоон байгууламжид тархаасан + гудамжны мод
Бүгд схем (концепц) — ТААМАГЛАЛ: зорчих хэсгийн өргөн, модны нягтрал."""
import json, math
import numpy as np, pandas as pd, rasterio
from scipy import ndimage as ndi
from scipy.spatial import Delaunay
from shapely.geometry import Point, Polygon, MultiPolygon
from shapely.ops import unary_union
from shapely.prepared import prep
from pyproj import Transformer
from common import *

OUT = ROOT / "web/public/scen3d"; OUT.mkdir(parents=True, exist_ok=True)
TR = Transformer.from_crs(CRS, 3857, always_xy=True)
CARR = {"collector": 7.5, "local": 6.0, "perimeter": 12.0, "inner": 5.5}          # зорчих хэсгийн өргөн, м (ТААМАГЛАЛ)
RESV = {"collector": P["scenario"]["soft"]["street"], "local": P["scenario"]["soft"]["street"], "perimeter": P["scenario"]["super"]["streetOut"], "inner": P["scenario"]["super"]["streetIn"]}
TREE_M2 = {"park": 130, "court": 200, "yard": 230, "pocket": 170, "corridor": 180, "slope": 280}   # нэг модонд ногдох талбай, м²
rng = np.random.default_rng(11)

with rasterio.open(ROOT / "data/dtm_5m.tif") as s: G = s.read(1); TG = s.transform
def ground(x, y):
    c = (np.asarray(x) - TG.c) / TG.a - 0.5; r = (np.asarray(y) - TG.f) / TG.e - 0.5
    return ndi.map_coordinates(G, [r, c], order=1, mode="nearest")
F = rd("scen_features"); S = rd("scen_streets"); Z = rd("scen_zones"); u = rd("units")[["blk", "phase", "redev", "geometry"]]
ox, oy = TR.transform(*rd("boundary").union_all().centroid.coords[0])

# ── 1) барилга ──
def dens(ring, step):
    c = np.asarray(ring.coords)[:, :2]; out = []
    for e in range(len(c) - 1):
        L = math.dist(c[e], c[e + 1]); n = max(1, int(math.ceil(L / step)))
        for k in range(n): out.append(c[e] + (c[e + 1] - c[e]) * k / n)
    return out
blds = []
for r in F[F.kind == "bld"].itertuples():
    for poly in (r.geometry.geoms if r.geometry.geom_type == "MultiPolygon" else [r.geometry]):
        poly = poly.simplify(0.35)
        if poly.is_empty or poly.geom_type != "Polygon" or poly.area < 25: continue
        Pp = prep(poly); inn = prep(poly.buffer(-2.0))
        bp = [p for ring in [poly.exterior, *poly.interiors] for p in dens(ring, 4.0)]
        x0, y0, x1, y1 = poly.bounds; gx, gy = np.meshgrid(np.arange(x0 + 2, x1, 5.0), np.arange(y0 + 2, y1, 5.0))
        ip = [p for p in np.c_[gx.ravel(), gy.ravel()] if inn.contains(Point(p))]
        pts = np.array(bp + ip)
        try: tri = Delaunay(pts).simplices
        except Exception: continue
        tri = tri[[Pp.contains(Point(c)) for c in pts[tri].mean(axis=1)]]
        if not len(tri): continue
        rings = []
        for ring in [poly.exterior, *poly.interiors]:
            c = np.asarray(ring.coords)[:, :2]
            if ring.is_ccw: c = c[::-1]
            mx, my = TR.transform(c[:, 0], c[:, 1]); L = np.hypot(np.diff(c[:, 0]), np.diff(c[:, 1]))
            rings.append({"xy": np.round(np.c_[mx - ox, my - oy], 2).ravel().tolist(), "len": np.round(L, 2).tolist()})
        g = ground(np.array(bp)[:, 0], np.array(bp)[:, 1]); mx, my = TR.transform(pts[:, 0], pts[:, 1])
        blds.append({"s": r.scen, "z": r.zone, "p": int(r.phase) if r.phase == r.phase else 1, "role": r.role, "fl": int(r.floors), "com": int(r.com),
                     "g0": round(float(np.percentile(g, 80)), 2), "gb": round(float(g.min()) - 0.8, 2), "rings": rings,
                     "pts": np.round(np.c_[mx - ox, my - oy], 2).ravel().tolist(), "tri": tri.ravel().astype(int).tolist()})
(OUT / "plans.json").write_text(json.dumps({"origin": [ox, oy], "floorH": 3.2, "b": blds}, separators=(",", ":")), encoding="utf8")

# ── 2) бүсийн суурь (ээлжээр) ──
phase_areas = u.loc[u.redev & (u.phase > 0), ["phase", "geometry"]].dissolve("phase").reset_index()
uz = gpd.overlay(Z.loc[Z.zone == "ger", ["zone", "zid", "geometry"]], phase_areas, how="intersection", keep_geom_type=True)
vz = Z[Z.zone == "vacant"].assign(phase=0)
gnd = pd.concat([uz[["zone", "phase", "geometry"]], vz[["zone", "phase", "geometry"]]]).dissolve(["zone", "phase"]).reset_index()
gnd["geometry"] = gnd.geometry.buffer(0.6).buffer(-0.6)
def web(gdf, name):
    geo = gdf.to_crs(4326)
    invalid = ~geo.is_valid
    if invalid.any():
        geo.loc[invalid, "geometry"] = geo.loc[invalid, "geometry"].buffer(0)
    assert geo.is_valid.all() and not geo.is_empty.any(), name
    (WEB / f"{name}.geojson").write_text(geo.to_json(drop_id=True, na="null"), encoding="utf8")
    return len(geo)

# ── 3) зам: зорчих хэсэг + явган зам ──
rows = []; BLD = {sc: unary_union(list(F[(F.kind == "bld") & (F.scen == sc)].geometry)) for sc in F.scen.unique()}
setbacks = {sc: g.buffer(1) for sc, g in BLD.items()}
phase_limits = phase_areas.set_index("phase").geometry
for (sc, zone, zid), d in S.groupby(["scen", "zone", "zid"]):
    zg = Z[(Z.zone == zone) & (Z.zid == zid)].union_all()
    car = unary_union([g.buffer(CARR[c] / 2, cap_style="flat") for g, c in zip(d.geometry, d.cls) if c != "inner"] or [Polygon()])
    inn = unary_union([g.buffer(CARR[c] / 2, cap_style="flat") for g, c in zip(d.geometry, d.cls) if c == "inner"] or [Polygon()])
    p = P["scenario"][sc]
    reserve = {key: p.get("street", p.get("streetOut" if key == "perimeter" else "streetIn", value)) for key, value in RESV.items()}
    walk = unary_union([g.buffer(reserve[c] / 2 - 0.8, cap_style="flat") for g, c in zip(d.geometry, d.cls)]).difference(car.buffer(0.01))
    for kind, geom in (("road", car), ("shared", inn.difference(car)), ("walk", walk.difference(inn))):
        geom = geom.intersection(zg).difference(setbacks[sc])
        if geom.is_empty: continue
        # ээлжээр хуваана (нэгжийн ээлж)
        for ph, ug in phase_limits.items() if zone == "ger" else [(0, zg)]:
            q = geom.intersection(ug)
            # Хэсгийн хилтэй давхардсан шугам, цэгээс болж талбайг бүхэлд нь хаяхгүй.
            if q.geom_type == "GeometryCollection":
                q = unary_union([part for part in q.geoms if part.area > 0])
            if not q.is_empty and q.area > 4: rows.append(dict(scen=sc, zone=zone, phase=int(ph), kind=kind, geometry=q))
roads = gpd.GeoDataFrame(rows, crs=CRS); roads = roads[roads.geom_type.isin(["Polygon", "MultiPolygon"])]

# ── 4) мод ──
def scatter(poly, m2, minr):
    n = int(poly.area / m2 * 1.6);
    if n < 1: return []
    x0, y0, x1, y1 = poly.bounds; Pp = prep(poly.buffer(-1.5)); out = []; cell = {}
    for x, y in np.c_[rng.uniform(x0, x1, n * 4), rng.uniform(y0, y1, n * 4)]:
        if len(out) >= poly.area / m2: break
        k = (int(x // minr), int(y // minr))
        if any((k[0] + a, k[1] + b) in cell and math.dist((x, y), cell[(k[0] + a, k[1] + b)]) < minr for a in (-1, 0, 1) for b in (-1, 0, 1)): continue
        if Pp.contains(Point(x, y)): cell[k] = (x, y); out.append((x, y))
    return out
trees = []
for r in F[F.kind == "green"].itertuples():
    for x, y in scatter(r.geometry, TREE_M2.get(r.role, 130), 5.0):
        con = r.role == "slope" or rng.random() < 0.18          # энгэрт голдуу шилмүүст (шинэс)
        trees.append(dict(scen=r.scen, zone=r.zone, phase=int(r.phase) if r.phase == r.phase else 1, sp="con" if con else ("pop" if rng.random() < 0.5 else "dec"),
                          h=round(float(rng.uniform(4.5, 7) if r.role in ("court", "yard") else rng.uniform(5, 9.5)), 1), rot=int(rng.uniform(0, 360)), geometry=Point(x, y)))
ROAD = {sc: roads[(roads.scen == sc) & (roads.kind != "walk")].union_all() for sc in F.scen.unique()}
for r in S[S.cls != "inner"].itertuples():        # гудамжны мод: зорчих хэсгийн хоёр талд
    off = CARR[r.cls] / 2 + 2.2; step = 16.0 if r.cls in ("collector", "perimeter") else 24.0
    for ln in (r.geometry.geoms if r.geometry.geom_type == "MultiLineString" else [r.geometry]):
        for side in (1, -1):
            try: o = ln.parallel_offset(off, "left" if side > 0 else "right")
            except Exception: continue
            for seg in (o.geoms if hasattr(o, "geoms") else [o]):
                for dd in np.arange(step * rng.uniform(.3, .7), seg.length, step):
                    p = seg.interpolate(dd)
                    if ROAD[r.scen].distance(p) > 1.2 and BLD[r.scen].distance(p) > 2.5:
                        trees.append(dict(scen=r.scen, zone=r.zone, phase=int(r.phase) if r.phase == r.phase else 1, sp="pop", h=round(float(rng.uniform(6, 8.5)), 1), rot=int(rng.uniform(0, 360)), geometry=p))
trees = gpd.GeoDataFrame(trees, crs=CRS)
zu = {(z, i): g for z, i, g in zip(Z.zone, Z.zid, Z.geometry)}
trees = trees[trees.within(Z.union_all())]
n = {"ground": web(gnd, "scen_ground"), "roads": web(roads, "plan_roads"), "trees": web(trees, "plan_trees")}
print(f"барилга {len(blds)} · {n} · мод/хувилбар {trees.groupby('scen').size().to_dict()} · зам га {roads.groupby(['scen', 'kind']).apply(lambda d: round(d.area.sum() / 1e4, 1)).to_dict()} · plans.json {(OUT / 'plans.json').stat().st_size / 1e6:.1f} МБ")

# ── 5) шинэ барилгын ханын давтагдах зураг (цайвар суурь; өнгийг оройн өнгөөр үржүүлнэ) ──
from PIL import Image, ImageDraw
def tex(kind):
    S_ = 256; im = Image.new("RGB", (S_, S_), (246, 246, 246)); d = ImageDraw.Draw(im); r2 = np.random.default_rng(3)
    if kind == "res":       # цонх + тагт
        d.rectangle([0, S_ - 12, S_, S_], fill=(222, 222, 222))
        d.rectangle([34, 50, 118, 196], fill=(60, 76, 94)); d.rectangle([34, 50, 118, 74], fill=(92, 112, 134)); d.line([76, 50, 76, 196], fill=(214, 214, 214), width=4)
        d.rectangle([146, 50, 226, 196], fill=(52, 66, 82)); d.rectangle([138, 150, 234, 206], fill=(206, 206, 206)); d.rectangle([138, 150, 234, 158], fill=(170, 170, 170))
    else:                   # дэлгүүрийн нүүр
        d.rectangle([0, 0, S_, 46], fill=(226, 226, 226)); d.rectangle([14, 58, 242, 236], fill=(48, 64, 82)); d.rectangle([14, 58, 242, 92], fill=(88, 110, 134))
        for x in (90, 166): d.line([x, 58, x, 236], fill=(200, 200, 200), width=5)
        d.rectangle([0, 238, S_, S_], fill=(168, 168, 168))
    a = np.asarray(im).astype(np.int16) + r2.integers(-4, 5, (S_, S_, 1)); Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(OUT / f"wall_{kind}.png")
for k in ("res", "shop"):
    if not (OUT / f"wall_{k}.png").exists(): tex(k)
