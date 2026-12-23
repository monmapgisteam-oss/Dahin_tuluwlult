"""05 · Төлөвлөлтийн хувилбар — схем геометр (концепц; ажлын зураг БИШ).
  soft  — Soft city (Д.Сим): жижиг блок, 4–5 давхар хүрээлсэн барилга, дотоод хашаа, хамтын гудамж
  super — Superblock: 3×3 блокийн супер нүд, гадна талд тээвэр, дотор явган/ногоон гудамж, төвд цэцэрлэгт хүрээлэн + сургууль
  local15 — суурьшлын эрэлтээр үйлчилгээ хуваарилах жижиг блок
  terrain — газрын хаялбарын гол чиглэлд эргэсэн урт блок
  hybrid — гол замд ойр өндөр, налуу газарт нам блок
Талбай: гэр хорооллын хэсгүүд (zone=ger) ба сул хэсгүүд (zone=vacant, нөөц газар). Үерийн зам → ногоон коридор; эгц налуу → ногоон.
ТААМАГЛАЛ: блокийн хэмжээ, гудамжны өргөн, барилгын гүн, давхар — web/src/config/params.json «scenario»."""
import math
from functools import lru_cache
import rasterio
from rasterio import features
import shapely
from pyproj import Transformer
from scipy.spatial.distance import cdist
import numpy as np, pandas as pd, geopandas as gpd
from shapely.geometry import box, LineString, Polygon
from shapely.affinity import rotate
from shapely.ops import unary_union
from common import *
from retention import retained_parcels
from release_order import delay_proposals, release_constraints

SC = P["scenario"]
PLANS = tuple(SC["lowRiseFloors"])
u = rd("units"); bld = rd("buildings"); parcels = rd("parcels"); hz = rd("hazard"); B = rd("boundary").union_all()
flood = hz[hz.kind == "flood"].union_all() if (hz.kind == "flood").any() else Polygon()
roads = rd("roads")
arterial = roads[roads.cls == "arterial"].union_all()

def suitable_land():
    """Үндсэн жин, бороогоор бодсон тохиромжийн нүд. Схемийг дахин үүсгэхэд шинэчлэгдэнэ."""
    src, cfg = ROOT / "web/public/suit", P["suit"]
    m = json.loads((src / "meta.json").read_text(encoding="utf8"))
    mask = np.fromfile(src / "mask.u8", "u1").astype(bool)
    fl = (np.fromfile(src / f"flood_T{cfg['rainT']}.u16", "<u2") / 100).astype("f4").astype(float)
    slope = np.fromfile(src / "slope.f32", "<f4")
    total, weight = np.zeros(mask.size), np.zeros(mask.size)
    for key, w in cfg["weights"].items():
        if key == "flood":
            v = np.select([fl >= a for a, _ in cfg["floodClasses"]], [x for _, x in cfg["floodClasses"]])
        else:
            v = np.interp(np.fromfile(src / f"{key}.f32", "<f4"), *zip(*cfg["curves"][key]))
        valid = np.isfinite(v)
        total[valid] += w * v[valid].astype("f4").astype(float)
        weight[valid] += w
    score = (total / np.where(weight > 0, weight, np.nan)).astype("f4").astype(float)
    ok = mask & (score * 100 >= cfg["okMin"]) & (fl < cfg["exclFlood"]) & (slope <= cfg["exclSlope"]) & (slope < SC["slopeNoBuild"])
    ok = ok.reshape(m["ny"], m["nx"])
    tr = rasterio.transform.from_origin(m["x0"], m["y1"], m["cell"], m["cell"])
    geo = unary_union([shapely.geometry.shape(x) for x, _ in features.shapes(ok.astype("u1"), mask=ok, transform=tr)])
    return shapely.transform(geo, Transformer.from_crs(3857, CRS, always_xy=True).transform, interleaved=False)

usable = suitable_land()
with rasterio.open(ROOT / "data/dtm_5m.tif") as src:
    dtm, dt = src.read(1), src.transform

def contour_angle(z, fallback):
    """Бүс дотор DTM-ээс хамгийн бага квадратын хавтгай тааруулж өндрийн дагуу чиглүүлнэ."""
    inside = features.geometry_mask([z], dtm.shape, dt, invert=True)
    y, x = np.where(inside & np.isfinite(dtm))
    if len(x) < 10:
        return fallback
    X = np.column_stack([(x - x.mean()) * dt.a, (y - y.mean()) * dt.e])
    a, b = np.linalg.lstsq(X, dtm[y, x] - dtm[y, x].mean(), rcond=None)[0]
    if math.hypot(a, b) < 0.01:
        return fallback
    return (math.degrees(math.atan2(-a, b)) + 90) % 180 - 90

# хадгалах барилга: орон сууц, нийгмийн, ≥3 давхар, томоохон үйлчилгээ
keep = bld[bld.ug.isin(["apt", "mixedres", "edu", "health", "public"]) | (bld.floors >= 3) | ((bld.ug == "commercial") & (bld.gfa >= 600))]
kp = parcels[parcels.pid.isin(keep.pid.dropna()) & ~parcels.grp.isin(["ger", "amin"])]
KEEP = unary_union(list(keep.geometry.buffer(8)) + list(kp.geometry.buffer(2)))
# Нүүлгэх төсөвт ороогүй үйлчилгээний барилга, нөөц талбар дахь объектыг давхар барилгажуулахгүй.
redev = u.loc[u.redev, "blk"]
retain = bld[bld.bid.isin(keep.bid) | ~bld.blk.isin(redev) | ~bld.ug.isin(["house", "aux"])]
gers = rd("gers")
red_lots = retained_parcels(parcels, bld, gers, keep).union_all()
# Exclude the whole retained lot, including entrances. A nearly complete
# block template can otherwise reach across a small hole in the street grid.
KEEP = KEEP.union(red_lots.buffer(2))
usable = usable.difference(flood.buffer(1)).difference(red_lots.buffer(2))
KEEP = unary_union([KEEP, retain.union_all().buffer(2), gers[~gers.blk.isin(redev)].union_all().buffer(4)])
retained = retain[retain.blk.isin(redev)].groupby("blk")[["fp", "gfa", "hh"]].sum().round(2)
retained.index = retained.index.astype(int)
(ROOT / "web/src/config/planRetained.json").write_text(retained.to_json(orient="index"), encoding="utf8")

def polys(g):
    if g.is_empty: return []
    if g.geom_type == "Polygon": return [g]
    return [x for x in getattr(g, "geoms", []) if x.geom_type == "Polygon"]

def clusters(sel, occupied=Polygon()):
    # Нарийн гудамжийн завсрыг нэгтгэж болох ч өөр төрлийн нэгж, өмнөх бүс рүү орохгүй.
    m = u[sel].geometry.buffer(6).union_all().buffer(-5.99)
    blocked = unary_union([KEEP, occupied, u[~sel].union_all()])
    m = m.intersection(B).difference(blocked).buffer(-2).buffer(2)
    return [g for g in (m.geoms if m.geom_type == "MultiPolygon" else [m]) if g.area >= SC["minZoneM2"]]

# Талбай сонгох (20_cleared.py): A = сул + чөлөөлж болох, B = + нягтлах. Одоогийн замын
# коридор (P.roadWidth: гол ба орон сууцны гудамж) нь блокийн хил болно; шинэ гудамж зөвхөн блок дотор.
cleared = gpd.read_file(WEB / "cleared.geojson").to_crs(CRS)
SITES = {k: cleared[(cleared.key == k) & (cleared.kind == "free")].union_all() for k in ("A", "B")}
_rw = P["roadWidth"]; _paths = roads[roads.hw.isin(_rw)]
CORRIDOR = unary_union([g.buffer(_rw[h] / 2) for g, h in zip(_paths.geometry, _paths.hw)]).intersection(B)
ZONES, POCKETS = [], []          # (site, kind, geom)
for site, area in SITES.items():
    for g in polys(area.difference(CORRIDOR).buffer(-1).buffer(1)):
        if g.area >= SC["minZoneM2"]: ZONES.append((site, "ger", g))
        elif g.area >= 150: POCKETS.append((site, g))

def frame(z):
    """Бүсийн гол чиглэл (хамгийн бага эргэсэн тэгш өнцөгтийн урт тал)."""
    r = list(z.minimum_rotated_rectangle.exterior.coords)
    e = max(((r[i], r[i + 1]) for i in range(4)), key=lambda s: math.dist(*s))
    a = math.degrees(math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0]))
    a = (a + 45) % 90 - 45
    return a, z.centroid

def slab(x0, y0, x1, y1): return box(min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1))

LOT, CELL = [0], [0]
def gen(scen, zkind, zid, z):
    p = SC[scen]; ang, org = frame(z)
    if scen == "terrain":
        ang = contour_angle(z, ang)
    compact = "street" in p
    zr = rotate(z, -ang, origin=org)
    fl_r = rotate(flood.intersection(z), -ang, origin=org) if not flood.is_empty else Polygon()
    net = zr.difference(fl_r.buffer(1)) if not fl_r.is_empty else zr
    X0, Y0, X1, Y1 = zr.bounds
    d, sb = p["depth"], p["setback"]
    feats, streets = [], []          # (kind, role, floors, com, geom[, lot, full])
    # ── торын шугам: одоогийн замаар хүрээлэгдсэн блокт тааруулж сунгана ──
    gap = p["street"] if compact else p["streetIn"]
    def axis(a0, a1, cell):
        n = max(1, int(((a1 - a0) + gap) / (cell + gap) + 0.5))
        c = ((a1 - a0) - (n - 1) * gap) / n
        return [a0 + k * (c + gap) for k in range(n)], c
    xs, bw = axis(X0, X1, p["blockW"]); ys, bh = axis(Y0, Y1, p["blockH"])
    cells = [(i, j, x, y) for i, x in enumerate(xs) for j, y in enumerate(ys)]
    inner = "local" if compact else "inner"
    for x in xs[1:]: streets.append((inner, LineString([(x - gap / 2, Y0), (x - gap / 2, Y1)])))
    for y in ys[1:]: streets.append((inner, LineString([(X0, y - gap / 2), (X1, y - gap / 2)])))
    edge = net.buffer(-p["edge"]); cur = [None, 0]
    def tag(upto):
        if cur[0] is not None:
            for k in range(cur[1], upto):
                if len(feats[k]) == 5: feats[k] = (*feats[k], cur[0], False)
    for (i, j, x, y) in cells:
        R = box(x, y, x + bw, y + bh); Pg = R.intersection(edge)
        for Q in polys(Pg):
            if Q.area < 80: continue
            full = Q.area >= 0.92 * R.area
            if Q.area < p["minBlock"]:
                feats.append(("green", "pocket", 0, 0, Q, 0, False)); continue
            CELL[0] += 1
            if compact: role = "park" if CELL[0] % (7 if scen == "local15" else 10) == 3 else "res"
            else: role = "park" if (i % 3, j % 3) == (1, 1) or (len(cells) < 9 and CELL[0] % 6 == 3) else "res"
            LOT[0] += 1; lot = LOT[0]; n0 = len(feats)
            if role == "park":
                feats.append(("green", "park", 0, 0, Q, lot, full)); continue
            cx, cy = Q.centroid.x, Q.centroid.y
            tag(len(feats)); feats.append(("lot", "res", 0, 0, Q, lot, full)); cur[0], cur[1] = lot, len(feats)
            fN, fS, fE = p["floorsHigh"], p["floorsLow"], p["floorsMid"]
            if compact:
                shop = scen == "local15" or (i % 3 == 0) or (j % 3 == 0)
                if full:
                    feats += [("bld", "res", fN, int(shop), slab(x + sb, y + bh - sb - d, x + bw - sb, y + bh - sb)),
                              ("bld", "res", fS, 0, slab(x + sb, y + sb, x + bw - sb, y + sb + d))]
                    if scen != "terrain":
                        feats += [("bld", "res", fE, 0, slab(x + sb, y + sb + d + 6, x + sb + d, y + bh - sb - d - 6)),
                                  ("bld", "res", fE, 0, slab(x + bw - sb - d, y + sb + d + 6, x + bw - sb, y + bh - sb - d - 6))]
                    feats.append(("green", "court", 0, 0, slab(x + sb + d + 4, y + sb + d + 4, x + bw - sb - d - 4, y + bh - sb - d - 4)))
                else:
                    ring = Q.buffer(-sb).difference(Q.buffer(-sb - d))
                    ring = ring.difference(slab(cx - 4, y - 5, cx + 4, y + bh + 5))
                    for pc in polys(ring):
                        pc = pc.buffer(-1).buffer(1)
                        if pc.area >= 180: feats.append(("bld", "res", fN if pc.centroid.y > cy else fS, int(scen == "local15" and pc.centroid.x < cx), pc))
                    ct = Q.buffer(-sb - d - 4)
                    if ct.area > 60: feats.append(("green", "court", 0, 0, ct))
            else:
                ci, cj = i % 3, j % 3
                hi, lo = p["floorsHigh"], p["floorsLow"]
                if cj != 1:   # хойд, урд эгнээ: зүүн-баруун чиглэлийн хоёр зэрэгцээ блок
                    fa, fb = (hi, lo) if cj == 2 else (lo, hi)      # гадна тал өндөр
                    pcs = [(fa, int(cj == 2), slab(x + sb, y + bh - sb - d, x + bw - sb, y + bh - sb)), (fb, int(cj == 0), slab(x + sb, y + sb, x + bw - sb, y + sb + d))]
                    if ci != 1: pcs.append((hi, 1, slab(*( (x + sb, y + sb + d + 8, x + sb + d, y + bh - sb - d - 8) if ci == 0 else (x + bw - sb - d, y + sb + d + 8, x + bw - sb, y + bh - sb - d - 8)))))
                else:        # дунд эгнээ: хойд-урд чиглэлийн блок
                    fa, fb = (hi, lo) if ci == 0 else (lo, hi)
                    pcs = [(fa, int(ci == 0), slab(x + sb, y + sb, x + sb + d, y + bh - sb)), (fb, int(ci == 2), slab(x + bw - sb - d, y + sb, x + bw - sb, y + bh - sb))]
                Qi = Q.buffer(-sb + 0.01)
                for f, com, g in pcs:
                    for pc in polys(g.intersection(Qi)):
                        if pc.area >= 220: feats.append(("bld", "res", f, com, pc))
                ct = Q.buffer(-sb - d - 5)
                if ct.area > 100: feats.append(("green", "court", 0, 0, ct))
    tag(len(feats)); cur[0] = None
    if not fl_r.is_empty:
        for q in polys(fl_r.intersection(zr)):
            if q.area > 150: feats.append(("green", "corridor", 0, 0, q))
    out = [dict(scen=scen, zone=zkind, zid=zid, kind=t[0], role=t[1], floors=t[2], com=t[3], lot=t[5] if len(t) > 5 else 0, full=bool(t[6]) if len(t) > 6 else False,
                geometry=rotate(t[4], ang, origin=org)) for t in feats if not t[4].is_empty]
    # Тасархай гудамжны хэсэг бүр өөр ээлжид харьяалагдаж болно.
    st = [dict(scen=scen, zone=zkind, zid=zid, cls=c, geometry=seg)
          for c, g in streets for seg in shapely.get_parts(rotate(g.intersection(zr), ang, origin=org).difference(CORRIDOR.buffer(3)))
          if seg.geom_type == "LineString" and seg.length > 15]
    return out, st

F, S = [], []
for scen in PLANS:
    for n, (site, zk, z) in enumerate(ZONES):
        a, b = gen(scen, zk, n + 1, z)
        F += [dict(r, site=site) for r in a]; S += [dict(r, site=site) for r in b]
    for site, g in POCKETS:
        F.append(dict(scen=scen, zone="ger", zid=0, kind="green", role="pocket", floors=0, com=0, lot=0, full=False, site=site, geometry=g))
    # Одоогийн гудамж — төлөвлөлтийн тулгуур (талбай дотор)
    for site, area in SITES.items():
        for seg in shapely.get_parts(_paths.geometry.intersection(area.buffer(8)).union_all()):
            if seg.geom_type == "LineString" and seg.length > 15:
                S.append(dict(scen=scen, zone="ger", zid=0, cls="existing", site=site, geometry=seg))
F = gpd.GeoDataFrame(F, crs=CRS); S = gpd.GeoDataFrame(S, crs=CRS)
# ── Цэцэрлэг, сургууль: хүн амын хэрэгцээгээр (params.service), бүтэн блокуудаас жигд тараан сонгоно ──
from shapely.affinity import translate
SV = P["service"]
shapely.prepare(usable)

def land_under(poly, land):
    """Орон нутгийн огтлолд зөвхөн тухайн талбайн ойр орчмын хил хэрэгтэй."""
    if land.covers(poly):
        return poly
    x0, y0, x1, y1 = poly.bounds
    nearby = shapely.clip_by_rect(land, x0 - 1, y0 - 1, x1 + 1, y1 + 1)
    return poly.intersection(nearby if nearby.is_valid else land)

@lru_cache(maxsize=256)
def fac_geom(Q, fp):
    # Сургууль, цэцэрлэгийн үндсэн суурийг мөн тохиромжтой хэсэгт байрлуулна.
    Q = max(polys(land_under(Q, usable)), key=lambda p: p.area, default=Polygon())
    if Q.area < fp:
        return Polygon()
    r = list(Q.minimum_rotated_rectangle.exterior.coords)
    e = max(((r[k], r[k + 1]) for k in range(4)), key=lambda t: math.dist(*t)); L = math.dist(*e)
    ln = min(L * 0.66, fp / 16); w = fp / ln
    pad = Q.buffer(-2)
    if pad.is_empty: return Polygon()
    angle = math.degrees(math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0]))
    candidates = []
    for c in (Q.centroid, pad.representative_point()):
        rect = box(c.x - ln / 2, c.y - w / 2, c.x + ln / 2, c.y + w / 2)
        candidates += polys(rotate(rect, angle, origin=c).intersection(pad))
    return max(candidates, key=lambda p: p.area, default=Polygon())
def tag_units(F):
    nn = tagged(F, F.representative_point())
    F["blk"] = nn.blk.values; F["phase"] = nn.phase.values; F["slope"] = nn.slope.values
    # DSM-ээс гаргасан 5 м налуугийн растер байвал: барилга/блок бүрийн доорх (8 м орчимтой) бодит налуу — хэсгийн дунджаас нарийн
    sp = ROOT / "data/slope_5m.tif"
    if sp.exists() and json.loads((ROOT / "data/terrain_meta.json").read_text(encoding="utf8")).get("hasDsm"):
        z = zonal_mean(F.geometry, sp, pad=8)
        F["slope"] = np.where(np.isfinite(z), np.round(z, 1), F.slope)
    return F
def clean(F):
    F["geometry"] = F.geometry.buffer(0)
    return F[F.geom_type.isin(["Polygon", "MultiPolygon"]) & (F.area > 30)].reset_index(drop=True)

def tagged(frame, points):
    # Хэсгийн төрөлтэй заавал тааруулна, гудамжин дээрх төв цэг өөр бүсэд орохгүй.
    groups = []
    for zone, part in frame.groupby("zone"):
        pts = gpd.GeoDataFrame(geometry=points.loc[part.index], crs=CRS)
        nn = gpd.sjoin_nearest(pts, u[["blk", "phase", "slope", "geometry"]], how="left")
        groups.append(nn[~nn.index.duplicated()])
    return pd.concat(groups).loc[frame.index]

def fit_buildings(F):
    # Бүтэн суурийг шалгана. Нэг барилгын суурийг хоёр тасархай хэсэг болгон тоолохгүй.
    output = []
    for zid, part in F.groupby("zid"):
        land = usable.intersection(ZONES[zid - 1][2]).buffer(-0.15) if zid else Polygon()
        shapely.prepare(land)
        for row in part[part.kind == "bld"].itertuples():
            poly = land_under(row.geometry, land)
            if poly.is_empty:
                continue
            if poly is not row.geometry:
                trimmed = poly.buffer(-3, quad_segs=2).buffer(3, quad_segs=2)
                poly = trimmed.intersection(poly)
            poly = max(polys(poly), key=lambda p: p.area, default=Polygon())
            if poly.area < 170:
                continue
            F.at[row.Index, "geometry"] = poly
            output.append(row.Index)
    return F[(F.kind != "bld") | F.index.isin(output)].copy()

# 1) хэсэг (нэгж), үе шат, налуу → эгц бол ногоон / давхар бууруулна (сургууль, цэцэрлэг хуваарилахаас ӨМНӨ — хэрэгцээг эцсийн хүн амаар тооцно)
F = tag_units(clean(fit_buildings(clean(F))))
mix = (F.scen == "hybrid") & (F.kind == "bld")
near = F.loc[mix].centroid.distance(arterial) <= SC["hybrid"]["arterialM"]
F.loc[mix, "floors"] = np.where(near, SC["hybrid"]["floorsHigh"], np.where(F.loc[mix, "slope"] < 10, SC["hybrid"]["floorsMid"], SC["hybrid"]["floorsLow"]))
F.loc[mix, "com"] = near.astype(int)
steep = F.slope >= SC["slopeNoBuild"]
F.loc[(F.kind == "lot") & steep, ["kind", "role"]] = ["green", "slope"]
F = F[~((F.kind == "bld") & steep)]
F = F[~((F.kind == "green") & F.role.isin(["court", "yard"]) & steep)]
mid = (F.kind == "bld") & (F.slope >= SC["slopeLowRise"]) & (F.role == "res")
F.loc[mid, "floors"] = np.minimum(F.loc[mid, "floors"], F.loc[mid, "scen"].map(SC["lowRiseFloors"]))   # эгцэвтэр (slopeLowRise–slopeNoBuild) налууд: дэнжлэсэн бага/дунд давхар
F = F.reset_index(drop=True)

# 2) сургууль, цэцэрлэг — шинэ хүн амын хэрэгцээгээр (нэг сургууль нэмэх бүрд тухайн блокийн айл хасагдана)
def popf(r): return (r.area * (r.floors - r.com)).sum() * P["pop"]["aptNetRatio"] / SC["unitM2"] * P["pop"]["hhSize"]
def spread(cands, n):
    """Эхнийх нь төвд, дараагийнх нь сонгогдсоноос хамгийн хол — жигд тархалт."""
    if not len(cands) or n <= 0: return []
    pts = np.c_[cands.centroid.x, cands.centroid.y]
    if scen == "local15" and len(r):
        # Сууцны орон зайн эрэлтээр 15 минутын доторх, аль болох ойр үйлчилгээг дараалан сонгоно.
        p = SC["local15"]
        minutes = cdist(pts, np.c_[r.centroid.x, r.centroid.y]) * p["detour"] / p["walkMPerMin"]
        w = (r.area * (r.floors - r.com)).values
        nearest = np.full(len(w), 15.0)
        ch = []
        for _ in range(min(n, len(pts))):
            gain = np.maximum(0, nearest - minutes) @ w
            gain[ch] = -1
            idx = int(gain.argmax())
            ch.append(idx)
            nearest = np.minimum(nearest, minutes[idx])
        return [cands.iloc[k] for k in ch]
    ch = [int(np.argmin(((pts - pts.mean(0)) ** 2).sum(1)))]
    while len(ch) < min(n, len(cands)):
        dmin = np.min([((pts - pts[c]) ** 2).sum(1) for c in ch], axis=0); dmin[ch] = -1; ch.append(int(np.argmax(dmin)))
    return [cands.iloc[k] for k in ch]
add, kill, cut = [], set(), {}
for scen in PLANS:
    for zk in SITES:
        q = F[(F.scen == scen) & (F.site == zk)]; r = q[(q.kind == "bld")]
        flat = q.slope < SC["slopeLowRise"]
        def civic_sites(candidates, size):
            # Суудлын тоо тодорхой, хэт жижиг болсон суурийг сонгохгүй.
            return candidates.loc[[fac_geom(g, size).area >= 0.85 * size for g in candidates.geometry]]
        lots = civic_sites(q[(q.kind == "lot") & flat & (q.area >= SV["schoolLotM2"][scen])], SV["schoolFp"][scen]); seats = SV["schoolSeats"][scen]; mine = []
        for L in spread(lots, len(lots)):                                  # сургууль — том блок
            if len(mine) * seats >= popf(r[~r.lot.isin(mine)]) / 1000 * SV["schoolPer1000"]: break
            mine.append(L.lot); kill.add(L.lot); g = fac_geom(L.geometry, SV["schoolFp"][scen])
            base = dict(scen=scen, zone="ger", site=zk, zid=L.zid, lot=L.lot, full=True, com=0)
            add += [dict(base, kind="lot", role="school", floors=0, geometry=L.geometry), dict(base, kind="bld", role="school", floors=SV["schoolFloors"][scen], geometry=g),
                    dict(base, kind="green", role="yard", floors=0, geometry=L.geometry.difference(g.buffer(6)).buffer(-3))]
        nk = math.ceil(popf(r[~r.lot.isin(mine)]) / 1000 * SV["kinderPer1000"] / SV["kinderSeats"])
        grn = q[(q.kind == "green") & flat & ~q.lot.isin(mine)]
        pick = spread(civic_sites(grn[(grn.role == "park") & (grn.area >= 1500)], SV["kinderFp"]), nk)
        if len(pick) < nk: pick += spread(civic_sites(grn[(grn.role == "court") & (grn.area >= 1500)], SV["kinderFp"]), nk - len(pick))
        small = civic_sites(q[(q.kind == "lot") & flat & ~q.lot.isin(mine) & (q.area >= 1500) & (q.area <= 3200)], SV["kinderFp"])
        for L in (spread(small, nk - len(pick)) if len(pick) < nk else []):                                  # тэгээд ч дутвал жижиг блокийг цэцэрлэгийн талбай болгоно
            kill.add(L.lot); g = fac_geom(L.geometry, SV["kinderFp"]); base = dict(scen=scen, zone="ger", site=zk, zid=L.zid, lot=L.lot, full=False, com=0); nk -= 1
            add += [dict(base, kind="lot", role="kinder", floors=0, geometry=L.geometry), dict(base, kind="bld", role="kinder", floors=2, geometry=g),
                    dict(base, kind="green", role="yard", floors=0, geometry=L.geometry.difference(g.buffer(5)).buffer(-3))]
        if len(pick) < nk: print(f"  ! {scen}/{zk}: цэцэрлэг дутав {nk - len(pick)}")
        for L in pick:
            g = fac_geom(L.geometry, SV["kinderFp"]); cut[L.lot] = g.buffer(5)
            add.append(dict(scen=scen, zone="ger", site=zk, zid=L.zid, lot=L.lot, full=False, com=0, kind="bld", role="kinder", floors=2, geometry=g))
for lot, g in cut.items():
    m = (F.lot == lot) & (F.kind == "green")
    F.loc[m, "geometry"] = F.loc[m, "geometry"].difference(g)
if add:
    F = pd.concat([F[~F.lot.isin(kill) | (F.lot == 0)], gpd.GeoDataFrame(add, crs=CRS)], ignore_index=True)
F = tag_units(clean(F))
# Ногоон талбайд давхар тоолсон хэсэг, барилгын суурийг хасна.
for scen, site in [(a, b) for a in PLANS for b in SITES]:
    part = F[(F.scen == scen) & (F.site == site)]
    built = shapely.STRtree(part.loc[part.kind == "bld", "geometry"])
    green = part.loc[part.kind == "green", "geometry"]
    tree = shapely.STRtree(green)
    used = []
    for i, geom in green.items():
        near = built.query(geom, predicate="intersects")
        rem = geom.difference(unary_union(built.geometries[near])) if near.size else geom
        clashes = [used[j] for j in tree.query(rem, predicate="intersects") if j < len(used)]
        if clashes: rem = rem.difference(unary_union(clashes))
        F.at[i, "geometry"] = rem
        used.append(rem)
F = clean(F)
F["area"] = F.area.round(0)
footprints = F.loc[F.kind == "bld", "geometry"]
for site, area in SITES.items():
    fp = footprints[F.loc[footprints.index, "site"] == site]
    assert fp.difference(area.buffer(0.5)).area.max() < 1e-3, site
assert footprints.intersection(flood).area.max() < 1e-5
S["blk"] = tagged(S, S.interpolate(0.5, normalized=True)).blk.values
F["phase"] = 1; S["phase"] = 1          # ээлжгүй
S["len"] = S.length.round(0)
Z = gpd.GeoDataFrame({"zid": range(1, len(ZONES) + 1), "site": [s for s, _, _ in ZONES], "zone": [k for _, k, _ in ZONES], "area": [round(g.area) for _, _, g in ZONES]}, geometry=[g for _, _, g in ZONES], crs=CRS)
KG = gpd.GeoDataFrame({"bid": keep.bid, "ug": keep.ug, "floors": keep.floors}, geometry=keep.geometry, crs=CRS)
A = lambda g: g[g.site == "A"].reset_index(drop=True)
for n, g in [("plan_features", F), ("scen_features", A(F)), ("scen_streets", A(S[S.cls != "existing"])), ("scen_zones", A(Z)), ("keep_buildings", KG)]: wr(g, n)

def export_plan(frame, fields, filename):
    g = frame[fields + ["geometry"]].copy()
    g.geometry = g.geometry.simplify(0.12)
    g = g.to_crs(4326)
    if filename != "plan_streets.geojson": g.geometry = g.buffer(0)
    g.geometry = shapely.set_precision(g.geometry.values, 1e-8 if filename == "plan_streets.geojson" else 1e-6)
    assert not g.is_empty.any()
    (WEB / filename).write_text(g.to_json(drop_id=True, na="null", separators=(",", ":")), encoding="utf8")

export_plan(F, ["scen", "site", "zone", "zid", "kind", "role", "floors", "com", "lot", "blk", "phase", "slope", "area"], "plans.geojson")
export_plan(S, ["scen", "site", "zone", "cls", "blk", "phase", "len"], "plan_streets.geojson")
export_plan(Z, ["zid", "site", "zone", "area"], "scen_zones.geojson")

for scen in PLANS:
    f = F[F.scen == scen]
    for zk in SITES:
        q = f[f.site == zk]; za = SITES[zk].area; b = q[q.kind == "bld"]; r = b[b.role == "res"]
        if not za: continue
        gfa = (b.area * b.floors).sum(); grn = q[q.kind == "green"].area.sum()
        hh = (r.area * (r.floors - r.com)).sum() * P["pop"]["aptNetRatio"] / SC["unitM2"]
        print(f"{scen:5} {zk:6} бүс {za / 1e4:5.1f} га | барилга {len(b):4} fp {b.area.sum() / 1e4:4.1f} га BCR {b.area.sum() / za * 100:4.1f}% FAR {gfa / za:4.2f} | өрх {hh:6.0f} хүн {hh * P['pop']['hhSize']:6.0f} нягт {hh * P['pop']['hhSize'] / (za / 1e4):4.0f}/га | ногоон {grn / 1e4:4.1f} га ({grn / za * 100:2.0f}%) {grn / max(hh * P['pop']['hhSize'], 1):4.1f} м²/хүн | гудамж {S[(S.scen == scen) & (S.zone == zk)].len.sum() / 1000:4.1f} км | цэцэрлэг {((q.kind == 'bld') & (q.role == 'kinder')).sum()} сургууль {((q.kind == 'bld') & (q.role == 'school')).sum()}")
