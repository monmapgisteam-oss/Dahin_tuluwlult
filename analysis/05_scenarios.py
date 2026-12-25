"""05 · Төлөвлөлтийн таван загвар — схем геометр (концепц; ажлын зураг БИШ).

Газар: «Бэлтгэл → Талбай сонгох» (20_cleared.py → cleared.geojson). A = «Сул ба чөлөөлж болох газар» (үндсэн),
  B = нягтлах боломжтой талбарыг нэмсэн хувилбар. Хоёуланд нь ижил дүрмээр тус тусад нь төлөвлөнө.
  • гэр хороолол, сул хэсэг бүхэлдээ, бусад хэсэгт зөвхөн чөлөөлөх боломжтой нэгж талбар төлөвлөлтөд орно;
    орон сууц, үйлчилгээний хорооллын дундах талбаргүй хашаа, дотоод зам хэвээр үлдэнэ.
  • дараагийн шатны давхарга (3D, замын хөдөлгөөн, үр өгөөж) мөн талбай тус бүрээр бодогдоно.
Тохиромж: «Тохиромж»-ийн эцсийн оноо (үндсэн жин, T100 бороо). ≥ okMin оноотой, хязгаарлалтгүй нүдэнд л барилга,
  оноо < suitFull бол нам давхар, тохиромж бага хэсэг хамгаалалтын ногоон болно. Сургууль, цэцэрлэг хамгийн тохиромжтой тэгш блокт.
Зам: одоогийн бүх авто зам (гол, туслах, орон нутгийн, орц) хэвээр. Шинэ гудамж нь одоогийн замын тэнхлэгээс салаална:
  • блокийн тор (collector, local, perimeter, inner) — хоёр үзүүр нь замтай эсвэл өөр шинэ гудамжтай холбогдоно;
  • холбоос (link) — одоогийн мухар замыг төлөвлөх газраар үргэлжлүүлж өөр зам, гудамжтай холбоно;
  • нэвтрэх (access) — гудамжнаас хол үлдсэн барилгажих газарт хүрнэ; боломжтой бол нэвт, үгүй бол богино мухар гудамж.
Загвар:
  soft    — Soft City: жижиг блок, 5–6 давхар хүрээлсэн барилга, дотоод хашаа
  super   — Superblock: одоогийн зам гадна хүрээ, дотор нь тайван гудамж, өндөр шугаман барилга, том ногоон
  local20 — 20 минутын хот: холимог ашиглалттай жижиг блок, сургууль, цэцэрлэгийг 20 минутын алхалтаар хуваарилна
  terrain — налуу дагасан: хаялбарын дагуух эгнээ барилга, гудамж
  hybrid  — холимог: гол замын дагуу өндөр, тэгш газарт дунд, налууд нам
ТААМАГЛАЛ: web/src/config/params.json → scenario."""
import json, math, os, sys
from collections import Counter
from functools import lru_cache

import numpy as np, pandas as pd, geopandas as gpd, rasterio, shapely
from pyproj import Transformer
from rasterio import features
from rasterio.transform import from_origin
from scipy.spatial.distance import cdist
from shapely.affinity import rotate
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import linemerge, polylabel, substring, unary_union

from common import *

# Туршилтын хувилбар (planning/variant.py): нэг загвар, нэг талбайг өөр параметрээр бодож тусдаа файлд бичнэ. Үндсэн өгөгдөлд хүрэхгүй.
VARIANT = json.loads(os.environ.get("PLAN_VARIANT") or "null")
if VARIANT and "file" in VARIANT:                                     # бүсийн хил ихтэй даалгавар файлаар ирнэ
    with open(VARIANT["file"], encoding="utf8") as job_: VARIANT = json.load(job_)
for path, value in (VARIANT or {}).get("set", {}).items():
    *head, last = path.split(".")
    node = P
    for k in head: node = node[k]
    assert last in node, path
    node[last] = value
SC, SV = P["scenario"], P["service"]
LD = SC["land"]
PLANS = (VARIANT["plan"],) if VARIANT else tuple(SC["lowRiseFloors"])
# Бүсчилсэн төлөвлөлт (planning/districts.py): бүс бүр өөрийн загвар, параметртэй. ZONES хоосон бол бүх блок нэг загвараар (үндсэн горим).
ZONES, ONLY, FIT = (VARIANT or {}).get("zones", []), (VARIANT or {}).get("only"), (VARIANT or {}).get("fit", {})
MODEL = {}
for z_ in ZONES:
    SC[z_["id"]] = {**SC[z_["model"]], **z_["set"]}; MODEL[z_["id"]] = z_["model"]
    SC["parkShare"][z_["id"]] = z_["set"].get("parkShare", SC["parkShare"][z_["model"]])
    SC["lowRiseFloors"][z_["id"]] = z_["set"].get("lowRiseFloors", SC["lowRiseFloors"][z_["model"]])
model_of = lambda scen: MODEL.get(scen, scen)
TO_UTM = Transformer.from_crs(3857, CRS, always_xy=True).transform
TO_MERC = Transformer.from_crs(CRS, 3857, always_xy=True).transform


def polys(g):
    if g is None or g.is_empty: return []
    if g.geom_type == "Polygon": return [g]
    return [x for x in getattr(g, "geoms", []) if x.geom_type == "Polygon" and not x.is_empty]


def lines(g, shortest=0.3):
    if g is None or g.is_empty: return []
    if g.geom_type == "LineString": return [g] if g.length > shortest else []
    return [x for x in getattr(g, "geoms", []) if x.geom_type == "LineString" and x.length > shortest]


def tidy(g, r):
    """Нарийн хүзүү, хэлтэрхийг арилгана. Гарах дүрс эх дүрсээс гадагш гарахгүй."""
    q = g.buffer(-r, join_style=2).buffer(r, join_style=2)
    try: return q.intersection(g)
    except shapely.errors.GEOSException: return shapely.intersection(q.buffer(0), g.buffer(0), grid_size=.001)      # бараг давхцсан ирмэг


# ── Тохиромжийн тор (веб lib/suit.ts-тэй ижил томьёо) ──
def suitability():
    src, cfg = ROOT / "web/public/suit", P["suit"]
    m = json.loads((src / "meta.json").read_text(encoding="utf8"))
    mask = np.fromfile(src / "mask.u8", "u1").astype(bool)
    depth = (np.fromfile(src / f"flood_T{cfg['rainT']}.u16", "<u2") / 100).astype("f4").astype(float)
    slope = np.fromfile(src / "slope.f32", "<f4").astype(float)
    total, weight = np.zeros(mask.size), np.zeros(mask.size)
    for key, w in cfg["weights"].items():
        if key == "flood":
            v = np.select([depth >= a for a, _ in cfg["floodClasses"]], [x for _, x in cfg["floodClasses"]])
        else:
            v = np.interp(np.fromfile(src / f"{key}.f32", "<f4"), *zip(*cfg["curves"][key]))
        valid = np.isfinite(v)
        total[valid] += w * v[valid].astype("f4").astype(float)
        weight[valid] += w
    score = (total / np.where(weight > 0, weight, np.nan)).astype("f4").astype(float)
    barred = (depth >= cfg["exclFlood"]) | (slope > cfg["exclSlope"]) | (slope >= SC["slopeNoBuild"])
    score[~mask] = np.nan
    ok = mask & (score * 100 >= cfg["okMin"]) & ~barred
    shape = m["ny"], m["nx"]
    return (score.reshape(shape) * 100, ok.reshape(shape), (mask & barred).reshape(shape), (mask & (slope >= SC["slopeNoBuild"])).reshape(shape),
            from_origin(m["x0"], m["y1"], m["cell"], m["cell"]))


SCORE, OK, BARRED, STEEP, GRID = suitability()


def cells(mask):
    """Торын нүднүүдийг UTM полигон болгоно."""
    if not mask.any(): return Polygon()
    geo = unary_union([shapely.geometry.shape(x) for x, _ in features.shapes(mask.astype("u1"), mask=mask, transform=GRID)])
    return shapely.transform(geo, TO_UTM, interleaved=False)


def suit_mean(geoms):
    """Дүрс тус бүрийн доорх тохиромжийн дундаж оноо (0–100)."""
    inv, (H, W), out = ~GRID, SCORE.shape, []
    for g in shapely.transform(np.asarray(geoms, dtype=object), TO_MERC, interleaved=False):
        x0, y0, x1, y1 = g.bounds
        c0, r0 = inv * (x0, y1); c1, r1 = inv * (x1, y0)
        r0, r1, c0, c1 = max(0, int(r0)), min(H, int(r1) + 1), max(0, int(c0)), min(W, int(c1) + 1)
        if r1 <= r0 or c1 <= c0:
            out.append(np.nan); continue
        inside = features.geometry_mask([g], (r1 - r0, c1 - c0), GRID * rasterio.Affine.translation(c0, r0), invert=True, all_touched=True)
        v = SCORE[r0:r1, c0:c1][inside]; v = v[np.isfinite(v)]
        out.append(float(v.mean()) if len(v) else np.nan)
    return np.array(out)


# ── Одоогийн байдал ──
u = rd("units"); bld = rd("buildings"); parcels = rd("parcels"); gers = rd("gers"); hz = rd("hazard"); roads = rd("roads")
B = rd("boundary").union_all()
for frame_, name, key in ((bld, "buildings", "bid"), (parcels, "parcels", "pid"), (gers, "gers", "gid")):
    # Чөлөөлөх ангилал (15_screening.py → clr): 0 чөлөөлөх боломжтой, 1 нягтлах, 2 чөлөөлөх боломжгүй.
    web = gpd.read_file(WEB / f"{name}.geojson", ignore_geometry=True)
    assert np.array_equal(web[key], frame_[key]), name
    frame_["clr"] = web.clr.values
cleared = gpd.read_file(WEB / "cleared.geojson").to_crs(CRS)
for frame_ in (u, bld, parcels, gers, hz, roads, cleared):      # эх өгөгдлийн Z координат гаралтыг хоёр дахин томруулдаг
    frame_["geometry"] = shapely.force_2d(frame_.geometry.values)
B = shapely.force_2d(B)
# Талбай → чөлөөлөх ангиллын дээд хязгаар: A-д зөвхөн чөлөөлөх боломжтой (clr 0), B-д нягтлах (clr 1) нэмэгдэнэ.
SITE_CAP = {"A": 0, "B": 1}
if VARIANT: SITE_CAP = {VARIANT["site"]: SITE_CAP[VARIANT["site"]]}
SITES = {k: cleared[(cleared.key == k) & (cleared.kind == "free")].union_all() for k in SITE_CAP}
flood = hz[hz.kind == "flood"].union_all() if (hz.kind == "flood").any() else Polygon()
floodway = flood.buffer(LD["floodM"])
home = u[u.utype.isin(["ger", "vacant"])].union_all()
old_green = shapely.force_2d(rd("green").union_all()).intersection(B)

# Одоогийн авто зам хэвээр: тэнхлэгээс ангиллын өргөний хагас + явган замын зай.
drive = roads[roads.cls.isin(["arterial", "local", "service"]) & roads.intersects(B.buffer(80))].copy()
drive["half"] = drive.hw.map(lambda h: P["roadWidth"].get(h, LD["serviceRoadM"]) / 2)
ROADS = unary_union(list(drive.geometry))
CORRIDOR = unary_union([g.buffer(h + LD["roadMarginM"]) for g, h in zip(drive.geometry, drive.half)])
MAIN = unary_union(list(drive[drive.cls != "service"].geometry))
ARTERIAL = roads[roads.cls == "arterial"].union_all()


def site_land(site):
    """Талбайн төлөвлөх газар, чөлөөлөх объект, хадгалах объект, блокууд."""
    cap, area = SITE_CAP[site], SITES[site]
    # Төлөвлөх газар: гэр хороолол, сул хэсэг + бусад хэсгийн чөлөөлөх нэгж талбар.
    land = area.intersection(unary_union([home, parcels[parcels.clr <= cap].union_all()])).buffer(0)
    # Чөлөөлөх боломжтой объект (урьдчилсан): төлөвлөх газарт байгаа гэр, чөлөөлөх ангиллын барилга, тэдгээрийн нэгж талбар.
    gone_b = ((bld.clr <= cap) & (bld.intersection(land).area >= 0.5 * bld.area)).values
    gone_g = gers.within(land).values
    gone_p = ((parcels.clr <= cap) & (parcels.intersection(land).area >= 0.5 * parcels.area)).values
    stay = bld[~gone_b]
    obstacle = unary_union([stay[stay.clr == 2].buffer(LD["keepBuildingM"]).union_all(), stay[stay.clr < 2].buffer(LD["stayBuildingM"]).union_all(),
                            gers[~gone_g].buffer(LD["stayGerM"]).union_all(), parcels[parcels.clr > cap].buffer(LD["keepParcelM"]).union_all()])
    net = land.difference(obstacle).difference(old_green.buffer(1))
    blocks = [g for g in polys(tidy(net.difference(CORRIDOR), 2.5)) if g.area >= LD["minBlockM2"]]
    blocks.sort(key=lambda g: (-round(g.centroid.y, 1), round(g.centroid.x, 1)))
    ground = unary_union(blocks)
    # Эцсийн чөлөөлөх объект: блокт бодитоор орсон нэгж талбар, түүн дээрх барилга, гэр, мөн блокоос хамгаалах зайд орсон нь.
    # Блок үүсээгүй (хэт жижиг, тусгаарлагдсан) газрын объектыг нүүлгэхгүй — шаардлагагүй нүүлгэлт тооцохгүй.
    gone_p = gone_p & (parcels.intersection(ground).area >= 1).values
    taken = set(parcels.pid[gone_p])
    gone_b = gone_b & (bld.pid.isin(taken).values | bld.intersects(ground.buffer(LD["stayBuildingM"])).values)
    gone_g = gone_g & (gers.pid.isin(taken).values | gers.intersects(ground.buffer(LD["stayGerM"])).values)
    fixed = unary_union([bld[~gone_b].union_all(), parcels[parcels.clr > cap].union_all(), gers[~gone_g].buffer(3).union_all()])
    return {"area": area, "gone_b": gone_b, "gone_g": gone_g, "gone_p": gone_p, "stay": fixed, "blocks": blocks, "ground": ground}


LAND = {site: site_land(site) for site in SITES}
BLOCKS = [g for site in SITES for g in LAND[site]["blocks"]]          # zid = дараалал + 1
SITE_OF = [site for site in SITES for _ in LAND[site]["blocks"]]
ZONE_OF = {}                                                          # блок → бүс (хамгийн их давхцсан нь)
if ZONES:
    shapes_ = [shapely.from_wkt(z["wkt"]) for z in ZONES]
    for i, block in enumerate(BLOCKS):
        ZONE_OF[i] = ZONES[int(np.argmax([block.intersection(g).area for g in shapes_]))]["id"]
    if ONLY: SITE_OF = [k if ZONE_OF[i] == ONLY else None for i, k in enumerate(SITE_OF)]
rule_of = lambda scen, i: ZONE_OF.get(i, scen)


def rule_at(scen, g):
    """Гудамж аль бүсийн дүрмээр явах: дундаж цэгт хамгийн ойр блок."""
    if not ZONE_OF: return scen
    c = g.interpolate(0.5, normalized=True)
    return ZONE_OF[min(range(len(BLOCKS)), key=lambda i: BLOCKS[i].distance(c))]


usable = cells(OK)
usable = usable.buffer(3).buffer(-6).buffer(3).difference(cells(BARRED)).difference(floodway)
if ZONES:      # үлдэх барилгаас галын зай
    (site_,) = SITES
    KEPT = bld[~LAND[site_]["gone_b"]]
    usable = usable.difference(KEPT.buffer(FIT["fireM"]).union_all())
    # Нормын зай: одоогийн замын ирмэгээс хана хүртэл; гол гудамжны ирмэгээс барилга, орон сууцны талбай хүртэл; 2040 оны бүсийн зориулалт, давхар.
    edge = lambda q, m: unary_union([g.buffer(h + m) for g, h in zip(q.geometry, q.half)]) if len(q) else Polygon()
    usable = usable.difference(edge(drive, FIT["wallM"] + 0.1)).difference(edge(drive[drive.hw.isin(FIT["mainRoads"])], FIT["mainM"] + 0.2))
    Z40 = gpd.read_file(WEB / "zones2040.geojson").to_crs(CRS); Z40["geometry"] = shapely.force_2d(Z40.geometry.buffer(0).values); free_ = Z40.name.isin(FIT["amend"])
    usable = usable.difference(Z40[(Z40.T_store == 0) & ~free_].buffer(0.2).union_all())
    NOHOME = unary_union([edge(drive[drive.hw == k], m + 0.2) for k, m in FIT["homeM"].items()] + [Z40[(Z40.Pop_dens == 0) & ~free_].union_all(), shapely.from_wkt(FIT["plants"]).buffer(FIT["plantM"] + 0.2)])
    CAPS = Z40[(Z40.T_store > 0) & ~free_]
    # Үлдэх барилга нь дангаараа хязгаарт хүрсэн бүсэд шинээр барихгүй
    KSUM = {}
    live_ = rd("dwellings"); live_ = live_[~live_.did.isin(json.loads((ROOT / "web/src/config/planLand.json").read_text(encoding="utf8"))["sites"][site_]["gone"]["d"])]; kc_ = KEPT.geometry.centroid.values
    for r in CAPS.itertuples():
        ok_ = shapely.contains_properly(r.geometry, kc_); KSUM[r.Index] = [KEPT.gfa.values[ok_].sum(), KEPT.area.values[ok_].sum(), live_["pop"][live_.within(r.geometry)].sum()]
        if KSUM[r.Index][0] > 0.98 * r.T_FAR * r.geometry.area or KSUM[r.Index][1] > 0.98 * r.T_BCR * r.geometry.area: usable = usable.difference(r.geometry.buffer(0.2))
        elif r.Pop_dens and KSUM[r.Index][2] > 0.98 * r.Pop_dens * r.geometry.area / 1e4: NOHOME = NOHOME.union(r.geometry)
    REDLINE = edge(drive[drive.cls != "service"], LD["roadMarginM"])
    usable = usable.buffer(-1).buffer(1)
steep = cells(STEEP)
steep = steep.buffer(-3).buffer(3)
with rasterio.open(ROOT / "data/dtm_5m.tif") as src:
    dtm, dt = src.read(1), src.transform


def frame(z):
    """Блокийн гол чиглэл (хамгийн бага эргэсэн тэгш өнцөгтийн урт тал)."""
    r = list(z.minimum_rotated_rectangle.exterior.coords)
    e = max(((r[i], r[i + 1]) for i in range(4)), key=lambda s: math.dist(*s))
    a = math.degrees(math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0]))
    return (a + 45) % 90 - 45


def contour_angle(z, fallback):
    """Блок дотор DTM-ээс хамгийн бага квадратын хавтгай тааруулж өндрийн шугамын дагуу чиглүүлнэ."""
    inside = features.geometry_mask([z], dtm.shape, dt, invert=True)
    y, x = np.where(inside & np.isfinite(dtm))
    if len(x) < 10:
        return fallback
    X = np.column_stack([(x - x.mean()) * dt.a, (y - y.mean()) * dt.e])
    a, b = np.linalg.lstsq(X, dtm[y, x] - dtm[y, x].mean(), rcond=None)[0]
    if math.hypot(a, b) < 0.03:      # 3%-иас бага хаялбартай бол блокийн хэлбэрийг дагана
        return fallback
    return (math.degrees(math.atan2(-a, b)) + 90) % 180 - 90


FRAMES = {}
for i, z in enumerate(BLOCKS):
    base = frame(z)
    if ZONES:      # ойролцоох үлдэх барилгууд нэг чиглэлтэй бол шинэ блок тэр чиглэлийг дагана
        q = KEPT[(KEPT.floors >= 3) & (KEPT.distance(z) <= FIT["alignM"])]
        if len(q) >= 2:
            a = np.exp(4j * np.radians([frame(g) for g in q.geometry])); m = (a * q.area.values).sum() / q.area.sum()
            if abs(m) > 0.85: base = math.degrees(np.angle(m)) / 4
    FRAMES[i] = {"org": z.centroid, "grid": base, "contour": contour_angle(z, base)}
if ZONES:      # налуу блокт гудамж, барилга хаялбарын дагуу
    for i, v in enumerate(zonal_mean(BLOCKS, ROOT / "data/slope_5m.tif")):
        if v >= FIT["contourSlope"]: FRAMES[i]["grid"] = FRAMES[i]["contour"]


def angle_of(scen, i):
    return FRAMES[i]["contour" if model_of(rule_of(scen, i)) == "terrain" else "grid"]


rk = lambda c: (round(c[0], 2), round(c[1], 2))


def dead_ends():
    """Одоогийн авто замын мухар үзүүр: (цэг, гадагш чиглэл, тухайн замын хэсэг)."""
    parts = lines(ROADS)
    degree = Counter(k for g in parts for k in (rk(g.coords[0]), rk(g.coords[-1])))
    out = []
    for g in parts:
        for end in (0, -1):
            if degree[rk(g.coords[end])] != 1:
                continue
            p = np.array(g.coords[end][:2])
            back = np.array(g.interpolate(min(10, g.length) if end == 0 else max(g.length - 10, 0)).coords[0][:2])
            d = p - back
            if np.linalg.norm(d) > 0.5 and B.covers(Point(p)):
                out.append((p, d / np.linalg.norm(d), g))
    return out


DEAD = dead_ends()


# ── Бүсчилсэн горим: сургууль, цэцэрлэгийн тусдаа талбайг гудамж, сууцнаас ТҮРҮҮЛЖ нөөцөлнө ──
def height(xy):
    """Газрын өндөр, 7.5 м радиуст дундажилсан (planning/transport.py smooth-той ижил зарчим)."""
    a = np.arange(8) * math.pi / 4; o = np.c_[np.cos(a), np.sin(a)] * 7.5; o = np.r_[[[0.0, 0.0]], o, o / 2]
    q = (np.atleast_2d(np.asarray(xy, float))[:, None, :2] + o).reshape(-1, 2); c, r = ~dt * (q[:, 0], q[:, 1])
    r, c = np.clip(np.floor(r).astype(int), 0, dtm.shape[0] - 1), np.clip(np.floor(c).astype(int), 0, dtm.shape[1] - 1)
    return np.nanmean(dtm[r, c].astype(float).reshape(-1, len(o)), axis=1)


def campuses():      # HOMES-ийг мөн тогтооно
    """Улаан шугамаас redM, хөрш барилгаас зайтай суурь, түүнийг тойрсон хашаа. Радиуст багтах сууцны газар хамгийн их байхаар дараалан сонгоно."""
    core = [block.intersection(usable) for block in BLOCKS]; homes = [c.difference(NOHOME) for c in core]
    pts_, w = [], []      # сууцны газрыг 25 м-ийн тороор: жин = талбай × давхар
    for i, h in enumerate(homes):
        if h.is_empty or not SC[ZONE_OF[i]].get("housing", True): continue
        x0, y0, x1, y1 = h.bounds; q = np.array([v.ravel() for v in np.meshgrid(np.arange(x0 + 6, x1, 25), np.arange(y0 + 6, y1, 25))]).T; q = q[shapely.contains_xy(h, q[:, 0], q[:, 1])]
        if len(q): pts_.append(q); w += [h.area / len(q) * SC[ZONE_OF[i]]["floorsHigh"]] * len(q)
    at, w = np.concatenate(pts_), np.array(w)
    global HOMES; HOMES = (w, at); out, taken = [], Polygon()
    for kind in ("school", "kinder"):
        q = FIT["campus"][kind]; cands = []
        for i, block in enumerate(BLOCKS):
            room = core[i].difference(REDLINE.buffer(q["redM"] + 0.1)).difference(KEPT.buffer(q["wallM"]).union_all()).difference(taken)
            yard = block.difference(CORRIDOR).difference(floodway).difference(steep).difference(taken).difference(KEPT.buffer(FIT["fireM"]).union_all())
            if room.area < q["fp"] or yard.area < q["area"][0]: continue
            x0, y0, x1, y1 = room.bounds; pts = shapely.points(*[v.ravel() for v in np.meshgrid(np.arange(x0 + 4, x1, 12), np.arange(y0 + 4, y1, 12))]); shapely.prepare(room); pts = pts[shapely.contains(room, pts)]; rects = []
            for c in pts:
                for ang in (FRAMES[i]["grid"], FRAMES[i]["grid"] + 90):
                    rect = rotate(box(c.x - q["len"] / 2, c.y - q["fp"] / q["len"] / 2, c.x + q["len"] / 2, c.y + q["fp"] / q["len"] / 2), ang, origin=c)
                    if room.covers(rect): rects.append(rect)
            for rect, v in zip(rects, zonal_mean(rects, ROOT / "data/slope_5m.tif", pad=4)):
                    if not v <= FIT["campusSlope"]: continue
                    for r in range(20, 74, 6):
                        part = next((g for g in polys(tidy(yard.intersection(rect.buffer(r, join_style=2)), 3)) if g.covers(rect)), None)
                        if part is not None and part.area >= q["area"][1]: break
                    if part is not None and part.area >= q["area"][0]: cands.append((i, rect, part))
        if not cands: continue
        D = cdist(np.array([[c[1].centroid.x, c[1].centroid.y] for c in cands]), at) * FIT["detour"]; cost = np.array([part.difference(NOHOME).intersection(usable).area * SC[ZONE_OF[i]]["floorsHigh"] for i, _, part in cands])
        served, ok, total = np.zeros(len(w), bool), np.ones(len(cands), bool), w.sum()
        for _ in range(q["max"]):
            gain = ((D <= q["far"]) & ~served) @ w - cost + 1e-4 * total * (1 - np.minimum(D, 3000) @ w / total / 3000); gain[~ok] = -np.inf
            k = int(gain.argmax())
            if not np.isfinite(gain[k]) or (gain[k] < q["least"] * total and sum(c["role"] == kind for c in out) >= q["min"]): break
            i, rect, part = cands[k]; served |= D[k] <= q["far"]; taken = taken.union(part.buffer(0.1)); ok &= ~np.array([c[2].intersects(part) for c in cands])
            out.append({"role": kind, "block": i, "bld": rect, "lot": part, "red": q["redM"]})
    # Жижиг блоктой загварт 1 га хүрээлэн гудамж татсаны дараа багтдаггүй тул мөн түрүүлж нөөцөлнө
    side, cands = math.sqrt(FIT["parkM2"]), []
    for i, h in enumerate(homes if FIT.get("parkFirst") else []):
        yard = BLOCKS[i].difference(CORRIDOR).difference(floodway).difference(steep).difference(taken).difference(KEPT.buffer(FIT["fireM"]).union_all())
        if yard.area < FIT["parkM2"]: continue
        x0, y0, x1, y1 = yard.bounds
        for x in np.arange(x0 + 20, x1, 15):
            for y in np.arange(y0 + 20, y1, 15):
                for k in (1, 1.5):
                    q = rotate(box(x - side * k / 2, y - side / k / 2, x + side * k / 2, y + side / k / 2), FRAMES[i]["grid"], origin=(x, y))
                    if yard.covers(q): cands.append((i, q))
    if cands:
        D = cdist(np.array([[q.centroid.x, q.centroid.y] for _, q in cands]), at) * 2.2; k = int(((D <= 500) @ w - 1.5 * np.array([q.intersection(homes[i]).area * SC[ZONE_OF[i]]["floorsHigh"] for i, q in cands])).argmax())
        out.append({"role": "park", "block": cands[k][0], "bld": None, "lot": cands[k][1], "red": 0})
    return out


HOMES = None                                                          # блок бүрийн сууцны газар × давхар, төв
if ZONES: usable = usable.difference(unary_union([Point(p_ + d_ * 4).buffer(FIT["turnM"]) for p_, d_, _ in DEAD])) if DEAD else usable      # одоогийн мухар замын эргэх талбай
CAMPUS = campuses() if ZONES else []
YARDS = unary_union([c["lot"] for c in CAMPUS]) if CAMPUS else Polygon()
KEEPOUT = unary_union([c["lot"].buffer(5) if c["bld"] is None else unary_union([c["lot"], c["bld"].buffer(c["red"] + FIT["streetM"] / 2 + 0.2)]) for c in CAMPUS] + [Point(x, y).buffer(4) for x, y, do in FIT.get("edits", []) if do == "cut"]) if ZONES else Polygon()
if CAMPUS: usable = usable.difference(YARDS.buffer(0.1))


def grade(a, b):
    za, zb = height([a, b]); return abs(za - zb) / max(math.dist(a[:2], b[:2]), 1.0) * 100


def gentle(raw, heads=()):
    """Дагуу налуу: одоогийн замтай нийлэх хоёр цэгийн өндрийн зөрүү гудамжны уртад хязгаараас хэтэрвэл тэр замын хамгийн эгц хэсгийг хасна."""
    if not ZONES: return raw
    from scipy.sparse import csr_matrix
    from scipy.sparse.csgraph import dijkstra
    while raw:
        parts = lines(unary_union([g for _, g in raw])); tree = shapely.STRtree([g for _, g in raw]); kinds = [raw[tree.nearest(g.interpolate(0.5, normalized=True))][0] for g in parts]
        ends = [(rk(g.coords[0]), rk(g.coords[-1])) for g in parts]; names = sorted({k for e in ends for k in e}); no = {k: n for n, k in enumerate(names)}; n = len(names)
        a, b = np.array([no[e[0]] for e in ends]), np.array([no[e[1]] for e in ends]); L = np.array([g.length for g in parts]); z = height(names)
        fix = np.array([ROADS.distance(Point(k)) < 0.05 for k in names]); f = np.flatnonzero(fix)
        if len(f) < 2: break
        d, pre = dijkstra(csr_matrix((np.r_[L, L], (np.r_[a, b], np.r_[b, a])), shape=(n, n)), indices=f, return_predecessors=True)
        over = np.abs(z[f][:, None] - z[f][None]) - FIT["slopeMax"] / 100 * d[:, f]; over[~np.isfinite(over)] = -1
        u, v = np.unravel_index(over.argmax(), over.shape)
        if over[u, v] <= 0.02: break
        path, k = [], f[v]
        while k != f[u]: path.append({k, int(pre[u, k])}); k = int(pre[u, k])
        on = [e for e in range(len(parts)) if {int(a[e]), int(b[e])} in path]; worst = max(on, key=lambda e: abs(z[a[e]] - z[b[e]]) / L[e])
        raw = resolve([(kinds[e], parts[e]) for e in range(len(parts)) if e != worst], heads)
    return raw


# ── Шинэ гудамж: блок доторх тор → одоогийн замтай холбох → мухар салааг хасах ──
def reserve_of(scen, cls):
    p = SC[scen]
    if cls == "access":
        return LD["accessStreetM"]
    return p["street"] if "street" in p else p["streetOut" if cls == "perimeter" else "streetIn"]


def lattice(scen, i, block):
    scen = rule_of(scen, i); p = SC[scen]; compact = "street" in p
    ang, org = angle_of(scen, i), FRAMES[i]["org"]      # scen энд бүсийн түлхүүр байж болно
    br = rotate(block, -ang, origin=org)
    X0, Y0, X1, Y1 = br.bounds
    s = p["street"] if compact else p["streetIn"]
    nx = max(1, round((X1 - X0) / (p["blockW"] + s))); ny = max(1, round((Y1 - Y0) / (p["blockH"] + s)))
    body = br.buffer(-LD["edgeM"])
    out = []
    for vertical, n, lo, hi in ((True, nx, X0, X1), (False, ny, Y0, Y1)):
        for k in range(1, n):
            v = lo + k * (hi - lo) / n
            ln = LineString([(v, Y0 - 5), (v, Y1 + 5)]) if vertical else LineString([(X0 - 5, v), (X1 + 5, v)])
            parts = [g for g in lines(ln.intersection(body)) if g.length >= LD["minStreetM"]]
            if compact:
                cls = "collector" if sum(g.length for g in parts) >= 180 else "local"
            else:
                cls = "collector" if ZONES and k % 2 == 0 else "inner" if ZONES else "perimeter" if k % (2 if model_of(scen) == "hybrid" else 3) == 0 else "inner"
            out += [(cls, rotate(g, ang, origin=org)) for g in parts]
    return out


def connect(seg, allowed):
    """Гудамжны үзүүрийг чиглэлийн дагуу одоогийн замын тэнхлэг хүртэл сунгана."""
    cs = [np.array(c[:2]) for c in seg.coords]
    for end, nb in ((0, 1), (-1, -2)):
        d = cs[end] - cs[nb]; d = d / np.linalg.norm(d)
        hit = LineString([cs[end], cs[end] + d * LD["reachM"]]).intersection(ROADS)
        if hit.is_empty:
            continue
        pts = shapely.get_coordinates(hit)
        q = pts[np.argmin(np.linalg.norm(pts - cs[end], axis=1))]
        if np.linalg.norm(q - cs[end]) < 0.05 or allowed.covers(LineString([cs[end], q])):
            cs[end] = q
    return LineString(cs)


unit = lambda deg: np.array([math.cos(math.radians(deg)), math.sin(math.radians(deg))])




def first_hit(p, v, reach, net):
    """p-ээс v чиглэлд net-тэй хамгийн түрүүнд огтлолцох цэг (эхний 2 м-ийг тооцохгүй)."""
    hit = LineString([p + v * 2.0, p + v * reach]).intersection(net)
    if hit.is_empty:
        return None
    pts = shapely.get_coordinates(hit)
    return pts[np.argmin(np.linalg.norm(pts - p, axis=1))]


def passable(path, allowed, wet=0.0):
    """Шинэ гудамж зөвхөн төлөвлөх газар, одоогийн замын зурвасаар явна; эгц налууг огтлохгүй.
    wet = үерийн зурвасыг гүүр, хоолойгоор огтлох зөвшөөрөгдсөн урт (өөр гарцгүй үед л 0-ээс их)."""
    if ZONES and path.length > 0.5:
        q = shapely.get_coordinates(shapely.segmentize(path, 25.0)); L = np.r_[0.0, np.cumsum(np.linalg.norm(np.diff(q, axis=0), axis=1))]; z = height(q)
        if path.intersects(KEEPOUT) or np.abs(z[-1] - z[0]) / max(L[-1], 1) * 100 > FIT["slopeMax"] or (np.abs(np.diff(z)) / np.maximum(np.diff(L), 1)).max() * 100 > FIT["slopeMax"] + 4: return False
    return allowed.covers(path) and path.intersection(floodway).length <= wet and path.intersection(steep).length <= LD["steepCrossM"]


JUNCTIONS = [np.array(k) for k, n in Counter(rk(c) for g in lines(ROADS) for c in (g.coords[0], g.coords[-1])).items() if n >= 3]


def crowded(q, net_ends):
    """Шинэ уулзвар одоогийн болон шинэ уулзвараас junctionGapM-ээс ойр (гэхдээ яг дээр нь биш) бол шатласан уулзвар үүснэ."""
    return any(0.5 < np.linalg.norm(q - e) < LD["junctionGapM"] for e in net_ends)


def street_ends(streets):
    return JUNCTIONS + [np.array(c[:2]) for _, g in streets for c in (g.coords[0], g.coords[-1])]


def meets_well(q, v, net):
    """Уулзварын өнцөг: хурц өнцгөөр нийлэх гудамжийг зөвшөөрөхгүй."""
    near = lines(net.intersection(Point(q).buffer(4)), 0.5)
    if not near:
        return True
    g = max(near, key=lambda x: x.length)
    t = np.array(g.coords[-1][:2]) - np.array(g.coords[0][:2])
    cosine = abs(float(v @ t)) / max(np.linalg.norm(t), 1e-9)
    return math.degrees(math.acos(min(1.0, cosine))) >= LD["junctionDegMin"]


def finish(p, q, v):
    """Шугамын төгсгөл: одоогийн зам дээр бол яг тэнхлэгт, шинэ гудамж дээр бол огтлолцож зангилаа үүсгэнэ."""
    return q if ROADS.distance(Point(q)) < 0.05 else q + v * 0.5


def link_streets(scen, site, raw, allowed):
    """Одоогийн мухар замыг төлөвлөх газраар үргэлжлүүлж өөр зам, гудамжтай холбоно (холбоос гудамж)."""
    ground = LAND[site]["ground"]
    mine = [i for i, k in enumerate(SITE_OF) if k == site]
    ends = [(p, d, own) for p, d, own in DEAD if ground.distance(Point(p)) <= LD["linkNearM"]]
    fan, facing = LD["linkFanDeg"], math.cos(math.radians(35))
    out, done = [], []
    for p, d, own in ends:
        if any(np.linalg.norm(p - q) < 1 for q in done):
            continue
        net = unary_union([ROADS] + [g for _, g in raw + out])
        taken = street_ends(raw + out)
        best = None
        # 1) өөд өөдөөсөө харсан хоёр мухар үзүүрийг шууд холбоно
        for p2, d2, own2 in ends:
            w = p2 - p; L = float(np.linalg.norm(w))
            if own2 is own or not LD["linkMinM"] <= L <= LD["linkMaxM"] or any(np.linalg.norm(p2 - q) < 1 for q in done):
                continue
            w = w / L
            if w @ d < facing or -(w @ d2) < facing or LineString([p + w * 2, p2 - w * 2]).intersects(ROADS):
                continue
            path = LineString([p, p2])
            if passable(path, allowed) and (best is None or L * 0.6 < best[0]):
                best = (L * 0.6, path, p2)
        # 2) замын чиглэлээр, эсвэл ойрын блокийн торын тэнхлэгээр үргэлжлүүлнэ
        i = min(mine, key=lambda k: BLOCKS[k].distance(Point(p)))
        dirs = [(d, 0.0)] + [(unit(math.degrees(math.atan2(d[1], d[0])) + a), abs(a)) for a in (-fan, fan)]
        for k in range(4):
            v = unit(angle_of(scen, i) + 90 * k)
            off = math.degrees(math.acos(max(-1.0, min(1.0, float(v @ d)))))
            if 3 < off <= 40: dirs.append((v, off))
        for v, off in dirs:
            q = first_hit(p, v, LD["linkMaxM"], net)
            if q is None:
                continue
            L = float(np.linalg.norm(q - p))
            if L < LD["linkMinM"] or own.distance(Point(q)) < 1:      # өөрийн замдаа буцаж нийлэх гогцоог тооцохгүй
                continue
            path = LineString([p, q])
            # холбоос нь заавал байх гудамж биш тул үерийн зурвасыг (гүүрээр) огтлохгүй
            if not passable(path, allowed) or not meets_well(q, v, net) or crowded(q, taken):
                continue
            # одоогийн замтай зэрэгцэн шахаж явах гудамж илүүц
            inner = [path.interpolate(t) for t in np.arange(14, L - 14, 10)]
            if any(ROADS.distance(m) < 9 for m in inner):
                continue
            score = L * (1 + off / 60)
            if best is None or score < best[0]:
                best = (score, LineString([p, finish(p, q, v)]), None)
        if best:
            out.append(("link", best[1])); done.append(p)
            if best[2] is not None: done.append(best[2])
    return out


def access_streets(scen, i, block, core, raw, allowed):
    """Гудамжнаас accessM-ээс хол үлдсэн барилгажих газарт хүрэх гудамж: хоёр тийш гарцтай бол нэвт, үгүй бол мухар."""
    axes = [unit(angle_of(scen, i) + 90 * k) for k in range(4)]
    near = block.buffer(LD["accessM"] + LD["accessMaxM"] + 5)
    old = ROADS.intersection(near)
    out, heads, skip = [], [], []
    for _ in range(30 if ZONES else 10):
        net = unary_union([old] + [g for _, g in raw + out if g.intersects(near)])
        far = core.difference(net.buffer(LD["accessM"]))
        if skip: far = far.difference(unary_union(skip))
        pieces = [g for g in polys(tidy(far, 4)) if g.area >= LD["accessMinM2"]]
        if not pieces:
            break
        piece = max(pieces, key=lambda g: g.area)
        c = np.array(polylabel(piece, 2).coords[0])
        taken = street_ends(raw + out)
        rays = {}
        for k, v in enumerate(axes):
            q = first_hit(c, v, LD["accessMaxM"], net)
            if q is not None and passable(LineString([c, q]), allowed) and meets_well(q, v, net) and not crowded(q, taken):
                rays[k] = (float(np.linalg.norm(q - c)), finish(c, q, v))
        pairs = [(rays[k][0] + rays[k + 2][0], k) for k in (0, 1) if k in rays and k + 2 in rays]
        if pairs and min(pairs)[0] <= LD["throughMaxM"]:
            k = min(pairs)[1]
            out.append(("local", LineString([rays[k][1], c, rays[k + 2][1]])))
        elif rays:
            k = min(rays, key=lambda k: rays[k][0])
            out.append(("access", LineString([c, rays[k][1]]))); heads.append(rk(c))
        else:
            # Гүнд байгаа төвөөс гарцгүй: хэсгийн дотор 10 м-ийн тороор цэг авч, бүх чиглэлд 15° алхмаар хамгийн богино гарцыг хайна.
            # Үерийн зурвасыг гүүр, хоолойгоор огтлох гарц хуурай гарц байхгүй үед л сонгогдоно.
            inside = piece.buffer(-8)
            if inside.is_empty: inside = piece
            x0, y0, x1, y1 = inside.bounds
            starts = [c] + [np.array([x, y]) for x in np.arange(x0, x1 + 1, 10) for y in np.arange(y0, y1 + 1, 10) if inside.covers(Point(x, y))]
            fan = []
            for st in starts:
                for a in range(0, 360, 15):
                    v = unit(angle_of(scen, i) + a)
                    q = first_hit(st, v, LD["accessMaxM"], net)
                    if q is None or not meets_well(q, v, net) or crowded(q, taken):
                        continue
                    path = LineString([st, q])
                    if passable(path, allowed, LD["floodCrossM"]):
                        fan.append((path.length + 1000 * (path.intersection(floodway).length > 0), len(fan), st, q, v))
            if not fan:
                skip.append(piece.buffer(1)); continue
            _, _, st, q, v = min(fan, key=lambda r: r[:2])
            # гарцыг хэсгийн гүн рүү шулуунаар нь үргэлжлүүлнэ (нийт урт accessMaxM-ээс хэтрэхгүй)
            room = LD["accessMaxM"] - float(np.linalg.norm(q - st))
            deep = [g for g in lines(LineString([st, st - v * max(room, 0.1)]).intersection(piece), 0) if g.distance(Point(st)) < 0.5]
            tip = st - v * max(0.0, max((g.length for g in deep), default=0.0) - 10)
            if not passable(LineString([tip, st]), allowed): tip = st
            out.append(("access", LineString([tip, finish(st, q, v)]))); heads.append(rk(tip))
    # Үерийн зурвасыг огтолсон гарц дараа нь хуурай гарцаар орлогдсон бол илүүц: хасна.
    def unserved(streets):
        net = unary_union([old] + [g for _, g in raw + streets if g.intersects(near)])
        return sum(g.area for g in polys(tidy(core.difference(net.buffer(LD["accessM"])), 4)) if g.area >= LD["accessMinM2"])
    for item in [x for x in out if x[1].intersection(floodway).length > 0]:
        rest = [x for x in out if x is not item]
        if unserved(rest) <= unserved(out) + 1 and not any(x[1].distance(item[1]) < 0.6 for x in rest):
            out = rest; heads = [h for h in heads if h != rk(item[1].coords[0])]
    return out, heads


def resolve(raw, heads=(), served=None):
    """Сүлжээг зангидна: уулзварт хуваах → мухар салааг хасах → одоогийн замтай холбогдоогүйг хасах → ангиллаар нэгтгэх.
    heads = нэвтрэх гудамжны зөвшөөрөгдсөн мухар төгсгөл; served өгвөл түүнд хүрэхгүй хэсгийг хасна."""
    if not raw:
        return []
    tree = shapely.STRtree([g for _, g in raw])
    parts = lines(unary_union([g for _, g in raw]))
    kinds = [raw[tree.nearest(g.interpolate(0.5, normalized=True))][0] for g in parts]
    ends = [(rk(g.coords[0]), rk(g.coords[-1])) for g in parts]
    nodes = {k for e in ends for k in e}
    anchor = {k for k in nodes if ROADS.distance(Point(k)) < 0.05}      # одоогийн замын тэнхлэг дээрх үзүүр
    tips = {k for k in nodes if k in heads}
    alive = {i for i, g in enumerate(parts) if served is None or g.intersects(served)}
    while True:      # мухар салаа: замд хүрээгүй сул үзүүртэй хэсгийг давтан хасна
        degree = Counter(k for i in alive for k in ends[i])
        dead = {i for i in alive if any(degree[k] == 1 and k not in anchor and k not in tips for k in ends[i])}
        if not dead:
            break
        alive -= dead
    parent = {k: k for k in nodes}
    def find(k):
        while parent[k] != k:
            parent[k] = parent[parent[k]]; k = parent[k]
        return k
    for i in alive:
        parent[find(ends[i][0])] = find(ends[i][1])
    linked = {find(k) for k in anchor}
    keep = sorted(i for i in alive if find(ends[i][0]) in linked)
    # Ижил ангиллын залгаа хэсгийг нэг шугам болгоно.
    out = []
    for cls in sorted({kinds[i] for i in keep}):
        same = [parts[i] for i in keep if kinds[i] == cls]
        out += [(cls, g) for g in lines(linemerge(same) if len(same) > 1 else same[0])]
    return out


def street_network(scen, site, served=None):
    """Блокийн тор → мухар замын холбоос → нэвтрэх гудамж. Үе бүрийн дараа сүлжээг зангидаж, үлдсэн гудамжинд тулгуурлана.
    served өгвөл түүнд (барилгын ойр орчим) хүрэхгүй хэсгийг хасна — барилгагүй газрыг тойрсон гудамж үлдээхгүй."""
    raw, cores = [], {}
    fence = lambda block: shapely.prepared.prep(unary_union([block, CORRIDOR.intersection(block.buffer(LD["reachM"] + 5))]).buffer(0.6))
    for i, block in enumerate(BLOCKS):
        if SITE_OF[i] != site:
            continue
        serve = [g for g in polys(tidy(block.intersection(usable), 6)) if g.area >= SC[rule_of(scen, i)]["minBlock"]]
        if not serve:      # барилга барих газаргүй блокт шинэ гудамж татахгүй
            continue
        cores[i] = unary_union(serve)
        serve = cores[i].buffer(LD["serveM"])
        allowed = fence(block)
        for cls, seg in lattice(scen, i, block):
            for part in lines((seg.difference(steep).difference(KEEPOUT) if ZONES else seg.difference(steep)).intersection(serve)):
                if part.length >= LD["minStreetM"]:
                    raw.append((cls, connect(part, allowed)))
    net = gentle(resolve(raw))
    ground = LAND[site]["ground"]
    across = shapely.prepared.prep(unary_union([ground, CORRIDOR.intersection(ground.buffer(LD["linkMaxM"]))]).buffer(0.6))
    net = gentle(resolve(net + link_streets(scen, site, net, across)))
    heads = set()
    for i, core in cores.items():
        more, tips = access_streets(scen, i, BLOCKS[i], core, net, across)
        for cls, g in more:
            if served is not None and rk(g.coords[0]) in tips:
                # мухар гудамжийг барилгатай хэсэг хүртэл нь л үлдээнэ (үзүүр → уулзвар чиглэлтэй шугам)
                reach = [g.project(Point(c)) for part in lines(g.intersection(served), 1) for c in part.coords]
                if not reach:
                    continue
                g = substring(g, max(0.0, min(reach) - 6), g.length)
                if g.length < LD["minStreetM"]:
                    continue
            net = net + [(cls, g)]
            if cls == "access": heads.add(rk(g.coords[0]))
    return gentle(resolve(net, heads, served), heads)


# ── Барилгын байрлал (блокийн өөрийн тэнхлэгт) ──
def swap(g):
    return shapely.transform(g, lambda a: a[:, ::-1])


def cut_long(g, limit, gap):
    """X тэнхлэгийн дагуу хэт урт барилгыг явган гарцаар тасална."""
    x0, y0, x1, y1 = g.bounds
    n = math.ceil((x1 - x0) / limit)
    if n <= 1:
        return [g]
    cuts = unary_union([box(x0 + k * (x1 - x0) / n - gap / 2, y0 - 1, x0 + k * (x1 - x0) / n + gap / 2, y1 + 1) for k in range(1, n)])
    return polys(g.difference(cuts))


def fit(C, xa, xb, ya, yb, shortest):
    """[xa,xb]×[ya,yb] зурвасаас C дотор бүтнээрээ багтах тэгш өнцөгтүүд (1 м тутмын хөндлөн огтлолоор шалгана)."""
    if xb - xa < shortest or yb <= ya:
        return []
    xs = np.linspace(xa, xb, int(round(xb - xa)) + 1)
    cross = shapely.linestrings(np.stack([np.c_[xs, np.full(len(xs), ya)], np.c_[xs, np.full(len(xs), yb)]], axis=1))
    inside = np.append(shapely.covers(C, cross), False)
    out, start = [], None
    for k, ok in enumerate(inside):
        if ok and start is None:
            start = k
        elif not ok and start is not None:
            if xs[k - 1] - xs[start] >= shortest:
                out.append(box(xs[start], ya, xs[k - 1], yb))
            start = None
    return out


def band(C, xa, xb, edge, d, inward, shortest):
    """Захын зурвас: ирмэгээс дотогш 0–4 м шилжүүлж хамгийн их багтах байрлалыг сонгоно → (доод y, тэгш өнцөгтүүд)."""
    best = (0.0, None, [])
    for off in (0, 2, 4):
        ya = edge - d - off if inward else edge + off
        got = fit(C, xa, xb, ya, ya + d, shortest)
        total = sum(g.area for g in got)
        if total > best[0] * 1.08:
            best = (total, ya, got)
    return best[1], best[2]


def ring(C, d, gap, sides, shortest):
    """Хүрээлсэн блок: хойд, урд, зүүн, баруун талын тэгш өнцөгт барилга, дунд нь хашаа."""
    x0, y0, x1, y1 = C.bounds
    if min(x1 - x0, y1 - y0) < 2 * d + 16:
        return []
    out, top, bottom = [], y1, y0
    if "N" in sides:
        ya, got = band(C, x0, x1, y1, d, True, shortest)
        if got: top = ya
        out += [("N", piece) for g in got for piece in cut_long(g, 80, 8)]
    if "S" in sides:
        ya, got = band(C, x0, x1, y0, d, False, shortest)
        if got: bottom = ya + d
        out += [("S", piece) for g in got for piece in cut_long(g, 80, 8)]
    if "W" in sides or "E" in sides:
        # Хажуу жигүүр хойд барилгатай залгаж (U хэлбэр), урд барилгаас gap зайтай — нар урдаас хашаанд тусна.
        T = swap(C); shapely.prepare(T)
        lo, hi = bottom + (gap if bottom > y0 or "S" not in sides else 0), top
        for side, edge, inward in (("W", x0, False), ("E", x1, True)):
            if side in sides:
                out += [(side, swap(piece)) for g in band(T, lo, hi, edge, d, inward, max(12, 200 / d))[1] for piece in cut_long(g, 80, 8)]
    return out


def rows(C, d, space, shortest, limit=64, gap=8):
    """Эгнээ барилга: X тэнхлэгийн дагуух зэрэгцээ тэгш өнцөгт. Эгнээний эхлэлийг хэд хэдэн байрлалаар туршиж хамгийн их багтсаныг авна."""
    x0, y0, x1, y1 = C.bounds
    h, pitch = y1 - y0, d + space
    n = max(1, int((h + space) // pitch))
    best = []
    for off in dict.fromkeys(round(v, 1) for v in ((h - (n * d + (n - 1) * space)) / 2, 0, pitch / 3, 2 * pitch / 3)):
        out, k = [], 0
        while y1 - off - d - k * pitch >= y0 - 1e-6:
            ya = y1 - off - d - k * pitch
            for g in fit(C, x0, x1, ya, ya + d, shortest):
                out += [("N" if k == 0 else "R", piece) for piece in cut_long(g, limit, gap)]
            k += 1
        if footprint(out) > footprint(best) * 1.03:
            best = out
    return best


def subcells(C, mw, mh, gap=10):
    """Гудамжгүй том талбайг явган гарцаар блокийн хэмжээтэй хэсгүүдэд хуваана."""
    x0, y0, x1, y1 = C.bounds
    nx = max(1, round((x1 - x0) / mw)); ny = max(1, round((y1 - y0) / mh))
    if nx * ny == 1:
        return [C]
    cuts = [box(x0 + k * (x1 - x0) / nx - gap / 2, y0 - 1, x0 + k * (x1 - x0) / nx + gap / 2, y1 + 1) for k in range(1, nx)]
    cuts += [box(x0 - 1, y0 + k * (y1 - y0) / ny - gap / 2, x1 + 1, y0 + k * (y1 - y0) / ny + gap / 2) for k in range(1, ny)]
    return [c for c in polys(C.difference(unary_union(cuts))) if c.area >= 250]


def typology(scen, near, slope):
    scen = model_of(scen)
    if scen == "terrain": return "rows"
    if scen == "super": return "slab"
    if scen == "hybrid": return "slab" if near else "ring" if slope < 10 else "rows"
    return "ring"


def footprint(items):
    return sum(g.area for _, g in items)


def layout(scen, C, kind, turned):
    p = SC[scen]; d = p["depth"]; shortest = max(18, 220 / d)
    shapely.prepare(C)
    if kind == "rows":
        return rows(C, d, p.get("rowGap", 18), shortest)
    if kind == "slab":
        T = swap(C) if turned else C
        shapely.prepare(T)
        got = [(("W" if s == "S" else "E") if turned else s, swap(g) if turned else g) for s, g in ring(T, d, 8, "NS", shortest)]
        alt = rows(C, d, 30, shortest, 70, 10)
        return got if got and footprint(got) >= 0.7 * footprint(alt) else alt
    got, alt = ring(C, d, p.get("ringGap", 6), "NSEW", shortest), rows(C, d, p.get("altGap", 16), shortest)
    return got if got and footprint(got) >= 0.8 * footprint(alt) else alt


def build(scen, lot, base, org, kind, order):
    """Нэг блокийн барилга: [(тал, геометр)]. Барилга бүр тэгш өнцөгт, блокийн хилээс setback зайтай.
    Том талбайг блокийн тэнхлэгээр хэсэглээд, хэсэг бүрд блокийн болон өөрийн тэнхлэгийг туршиж илүү багтсаныг авна."""
    p, out = SC[scen], []
    inner = rotate(lot.buffer(-p["setback"], join_style=2), -base, origin=org)
    pieces = [rotate(c, base, origin=org) for part in polys(inner) for c in subcells(part, p["blockW"], p["blockH"])]
    for n, piece in enumerate(pieces):
        own = contour_angle(piece, frame(piece)) if model_of(scen) == "terrain" else frame(piece)
        best = []
        angles = [base] if abs((base - own + 45) % 90 - 45) < 3 else [base, own]
        if kind == "ring": angles += [a + 90 for a in angles]      # хүрээлсэн блокийг хоёр чиглэлд туршина
        for ang in angles:
            C = rotate(piece, -ang, origin=org)
            got = []
            for side, g in layout(scen, C, kind, (order + n) % 2 == 1):
                q = g.intersection(C)
                parts = [g] if q.area >= g.area - 0.05 else polys(tidy(q, 1.2))
                got += [(side, rotate(x, ang, origin=org)) for x in parts if x.area >= 200 and not x.buffer(-4).is_empty]
            if footprint(got) > footprint(best) * 1.05:
                best = got
        out += best
    return out


def floors_of(scen, kind, side, near, slope):
    p = SC[scen]
    if model_of(scen) == "hybrid":
        return p["floorsHigh"] if near else p["floorsMid"] if slope < 10 else p["floorsLow"]
    if kind == "slab":
        return p["floorsHigh"] if side in "NW" else p["floorsLow"]
    if kind == "rows":
        return p["floorsHigh"] if side == "N" else p["floorsMid"]
    return {"N": p["floorsHigh"], "S": p["floorsLow"]}.get(side, p["floorsMid"])


SLOPE_TIF = ROOT / "data/slope_5m.tif"
LOT = [0]


def generate(scen, site):
    first, streets = LOT[0], street_network(scen, site)
    feats = arrange(scen, site, streets)
    built = [f["geometry"] for f in feats if f["kind"] == "bld"]
    if streets and built:
        again = street_network(scen, site, unary_union(built).buffer(LD["servedM"]))
        if abs(sum(g.length for _, g in again) - sum(g.length for _, g in streets)) > 1:
            LOT[0], streets = first, again
            feats = arrange(scen, site, streets)
    return feats, streets


def popf(r):
    return (r.area * (r.floors - r.com)).sum() * P["pop"]["aptNetRatio"] / SC["unitM2"] * P["pop"]["hhSize"]


def park_sites(free, net):
    """Норм: 1 га-аас том хүрээлэн 500 м дотор. free = [(гудамжгүй газар, блок)]; гудамжтай залгаа, хамгийн олон сууцанд ойр байрлалыг дараалан нөөцөлнө → [(полигон, блок)]."""
    if ONLY or HOMES is None: return []
    w, at = HOMES; served, out, cands, want = np.zeros(len(w), bool), [], [], FIT["parkM2"]
    for Q, i in free:
        for g in polys(tidy(Q.difference(steep), 6)):
            if g.area < want: continue
            r = list(g.minimum_rotated_rectangle.exterior.coords); e = max(((r[a], r[a + 1]) for a in range(4)), key=lambda t: math.dist(*t)); o = np.array(e[0]); u = (np.array(e[1]) - o) / math.dist(*e); n = np.array([-u[1], u[0]]) * 1000
            s = (shapely.get_coordinates(g) - o) @ u; lo, hi = s.min(), s.max()
            for v in np.linspace(0, 1, 7):
                width = want / g.area * (hi - lo)
                for _ in range(12):
                    a = lo + v * (hi - lo - width); q = Polygon([o + u * a + n, o + u * (a + width) + n, o + u * (a + width) - n, o + u * a - n]).intersection(g); q = max(polys(q), key=lambda x: x.area, default=Polygon())
                    if q.area >= want: break
                    width = min(hi - lo, width * 1.1)
                if q.area >= want and q.distance(net) <= 10: cands.append((q, i))
    if not cands: return []
    D = cdist(np.array([[q.centroid.x, q.centroid.y] for q, _ in cands]), at) * FIT["detour"]; loss = np.array([q.intersection(usable).difference(NOHOME).area * SC[ZONE_OF[i]]["floorsHigh"] * bool(SC[ZONE_OF[i]].get("housing", True)) for q, i in cands]); ok = np.ones(len(cands), bool)
    for _ in range(FIT["parks"]):
        gain = ((D <= 500) & ~served) @ w - 1.5 * loss; gain[~ok] = -np.inf; k = int(gain.argmax())
        if gain[k] <= 0.02 * w.sum(): break
        served |= D[k] <= 500; out.append(cands[k]); ok &= np.array([not c.intersects(cands[k][0].buffer(1)) for c, _ in cands])
    return out


def arrange(scen, site, streets):
    reserve = unary_union([g.buffer(reserve_of(rule_at(scen, g), cls) / 2 + (1.1 if ZONES and cls == "access" else 0)) for cls, g in streets]) if streets else Polygon()
    main = unary_union([MAIN] + [g for cls, g in streets if cls in ("collector", "perimeter") or scen == "local20"])
    reach = unary_union([ROADS] + [g for _, g in streets])      # одоогийн зам + шинэ гудамж: барилга бүрд хүрэх зам
    feats, lots = [], []
    add = lambda kind, role, geom, zid, **more: feats.append({"scen": scen, "site": site, "zid": zid + 1, "kind": kind, "role": role, "floors": 0, "com": 0, "lot": 0, **more, "geometry": geom})
    parks_ = park_sites([(Q, i) for i, block in enumerate(BLOCKS) if SITE_OF[i] == site for Q in polys(tidy(block.difference(reserve).difference(floodway).difference(YARDS), 1.5))], reach) if ZONES else []
    for q, i in parks_: LOT[0] += 1; add("green", "park", q, i, lot=LOT[0])
    GARDEN = unary_union([q for q, _ in parks_]).buffer(0.05) if parks_ else Polygon()
    for i, block in enumerate(BLOCKS):
        if SITE_OF[i] != site:
            continue
        p = SC[rule_of(scen, i)]
        for q in polys(flood.intersection(block)):
            if q.area >= LD["minGreenM2"]: add("green", "corridor", q, i)
        free = block.difference(reserve).difference(floodway)
        if ZONES: free = free.difference(YARDS).difference(GARDEN)
        for Q in polys(tidy(free, 1.5)):
            if Q.area < 80:
                continue
            if Q.area < p["minBlock"] or Q.buffer(-LD["lotThinM"]).is_empty:
                if Q.area >= LD["minGreenM2"]: add("green", "pocket", Q, i)
                continue
            good = [g for g in polys(tidy(Q.intersection(usable), 2)) if g.area >= p["minBlock"] and not g.buffer(-LD["lotThinM"]).is_empty]
            rest = Q.difference(unary_union(good).buffer(0.01)) if good else Q
            for g in polys(tidy(rest, 1)):
                # Тохиромж бага, эгц, үерт автах хэсэг барилгагүй хамгаалалтын ногоон.
                if g.area >= LD["minGreenM2"]: add("green", "pocket" if ZONES and np.nanmean(zonal_mean([g], SLOPE_TIF)) < 12 and g.intersection(steep).area < 0.1 * g.area else "slope", g, i)
            lots += [(g, i) for g in good]
    WORK = set()
    if ZONES:      # орон сууцны талбай, үйлчилгээний талбайг тусад нь; 0.9 га-аас том талбайг явган гарцаар хуваана
        parted = []
        for g, i in lots:
            p = SC[rule_of(scen, i)]
            for zone_, work in ((g.difference(NOHOME) if p.get("housing", True) else Polygon(), False), (g.intersection(NOHOME) if p.get("housing", True) else g, True)):
                for part in polys(tidy(zone_, 3)):
                    ang, org = angle_of(scen, i), FRAMES[i]["org"]; x0, y0, x1, y1 = rotate(part, -ang, origin=org).bounds
                    n = math.ceil(part.area / FIT["lotM2"]); cells_ = [part]
                    if n > 1:
                        wide = x1 - x0 >= y1 - y0; lo, hi = (x0, x1) if wide else (y0, y1)
                        cuts = [lo + k * (hi - lo) / n for k in range(1, n)]
                        cells_ = polys(part.difference(unary_union([rotate(box(v - 3, y0 - 1, v + 3, y1 + 1) if wide else box(x0 - 1, v - 3, x1 + 1, v + 3), ang, origin=org) for v in cuts])))
                    for c in cells_:
                        if c.area >= p["minBlock"] * 0.7 and not c.buffer(-LD["lotThinM"]).is_empty and (not work or p.get("work", True)):
                            if work: WORK.add(len(parted))
                            parted.append((c, i))
                        elif c.area >= LD["minGreenM2"]: add("green", "pocket", c, i)
        lots = parted
    for c in CAMPUS:
        if SITE_OF[c["block"]] != site: continue
        if c["bld"] is None: LOT[0] += 1; add("green", "park", c["lot"], c["block"], lot=LOT[0]); continue
        LOT[0] += 1; add("lot", c["role"], c["lot"], c["block"], lot=LOT[0]); add("bld", c["role"], c["bld"], c["block"], lot=LOT[0], floors=FIT["campus"][c["role"]]["floors"]); add("green", "yard", c["lot"].difference(c["bld"].buffer(5)).buffer(-1), c["block"], lot=LOT[0])
    if not lots:
        return feats
    shapes = [g for g, _ in lots]
    slopes = zonal_mean(shapes, SLOPE_TIF)
    near = np.array([g.centroid.distance(ARTERIAL) <= SC["hybrid"]["arterialM"] for g in shapes])
    # Цэцэрлэгт хүрээлэн: дунд зэргийн хэмжээтэй блокуудаас жигд тараан сонгоно.
    areas = np.array([g.area for g in shapes])
    cand = np.flatnonzero((areas >= 1200) & (areas <= 9000))
    parks, rules = set(), [rule_of(scen, i) for _, i in lots]
    for key in dict.fromkeys(rules):      # үндсэн горимд нэг л бүлэг; бүсчилсэн горимд бүс бүр өөрийн цэцэрлэгт хүрээлэнтэй
        own = [c for c in cand if rules[c] == key]
        parks |= set(own[k] for k in spread_index(np.array([[shapes[c].centroid.x, shapes[c].centroid.y] for c in own]), round(SC["parkShare"][key] * rules.count(key))))
    for n, (lot, i) in enumerate(lots):
        LOT[0] += 1
        if n in parks:
            add("green", "park", lot, i, lot=LOT[0]); continue
        key, p = rules[n], SC[rules[n]]
        kind = typology(key, near[n], slopes[n])
        placed = build(key, lot, angle_of(scen, i), FRAMES[i]["org"], kind, n)
        # гудамжнаас хол (машин, галын техник хүрэхгүй) барилгыг байрлуулахгүй — тэр газар ногоон хэвээр үлдэнэ
        placed = [(side, g) for side, g in placed if g.distance(reach) <= LD["farBuildM"]]
        if not placed:
            add("green", "pocket", lot, i); continue
        if ZONES:      # талбайг барилгадаа тааруулж шахна: коэффициент 0.5-аас доошгүй; үлдсэн нь нийтийн ногоон
            house, whole = unary_union([g for _, g in placed]), lot; gfa_ = sum(g.area * min(floors_of(key, kind, side, near[n], slopes[n]), 3 if n in WORK else 99) for side, g in placed)
            for r in (30, 24, 19, 15, 12, 10):
                trial = max(polys(tidy(house.buffer(r + 14, join_style=2).buffer(-14, join_style=2).intersection(whole), 2)), key=lambda g: g.area, default=None)
                if trial is None or not trial.buffer(0.05).covers(house): break
                lot = trial
                if gfa_ >= FIT["farMin"] * lot.area: break
            for g in polys(tidy(whole.difference(lot.buffer(0.05)), 1.5)):
                if g.area >= LD["minGreenM2"]: add("green", "pocket", g, i)
        if ZONES:      # хашаа 20 %-д хүрэхгүй нарийн талбай: жижиг барилгыг хасна, ганц барилгатай бол ногоон
            open_ = lambda q: sum(g.area for g in polys(tidy(lot.buffer(-0.5).difference(unary_union([g for _, g in q]).buffer(3)), 1.2)) if g.area >= 60)
            while placed and open_(placed) < 0.22 * lot.area: placed = sorted(placed, key=lambda v: -v[1].area)[:-1]
            if not placed: add("green", "pocket", lot, i); continue
        add("lot", "res", lot, i, lot=LOT[0])
        for side, g in placed:
            add("bld", "res", g, i, lot=LOT[0], floors=floors_of(key, kind, side, near[n], slopes[n]), **({"work": n in WORK} if ZONES else {}),
                com=int({"none": False, "all": True}.get(p.get("com"), g.distance(main) <= p["setback"] + reserve_of(key, "collector") / 2 + 6 and (model_of(key) != "hybrid" or bool(near[n])))))
        court = tidy(lot.buffer(-p["setback"]).difference(unary_union([g for _, g in placed]).buffer(4)), 2)
        crowd = 0 if not ZONES or n in WORK else popf(gpd.GeoDataFrame({"floors": [floors_of(key, kind, side, near[n], slopes[n]) for side, _ in placed], "com": 0}, geometry=[g for _, g in placed]))
        if ZONES and court.area < max(FIT["courtMin"] * lot.area, FIT["yardPP"] * crowd): court = tidy(lot.buffer(-0.5).difference(unary_union([g for _, g in placed]).buffer(3)), 1.2)
        for g in polys(court):
            if g.area >= 60: add("green", "court", g, i, lot=LOT[0])
    return feats


def spread_index(pts, n):
    """Эхнийх нь төвд, дараагийнх нь сонгогдсоноос хамгийн хол — жигд тархалт."""
    if not len(pts) or n <= 0: return []
    chosen = [int(np.argmin(((pts - pts.mean(0)) ** 2).sum(1)))]
    while len(chosen) < min(n, len(pts)):
        dmin = np.min([((pts - pts[c]) ** 2).sum(1) for c in chosen], axis=0); dmin[chosen] = -1
        chosen.append(int(np.argmax(dmin)))
    return chosen


F, S = [], []
for scen in PLANS:
    for site in SITES:
        a, b = generate(scen, site)
        F += a; S += [dict(scen=scen, site=site, cls=cls, geometry=g) for cls, g in b]
F = gpd.GeoDataFrame(F, crs=CRS); S = gpd.GeoDataFrame(S, columns=["scen", "site", "cls", "geometry"], crs=CRS)


def clean(F):
    F["geometry"] = F.geometry.buffer(0)
    return F[F.geom_type.isin(["Polygon", "MultiPolygon"]) & (F.area > 30)].reset_index(drop=True)


def tag_units(F):
    """Хэсэг (blk), барилга/блок бүрийн доорх бодит налуу, тохиромжийн дундаж оноо."""
    pts = gpd.GeoDataFrame(geometry=F.representative_point(), crs=CRS)
    nn = gpd.sjoin_nearest(pts, u[["blk", "slope", "geometry"]], how="left")
    nn = nn[~nn.index.duplicated()].loc[F.index]
    z = zonal_mean(F.geometry, SLOPE_TIF, pad=8)
    F["blk"] = nn.blk.values
    F["slope"] = np.where(np.isfinite(z), np.round(z, 1), nn.slope.values)
    F["suit"] = np.round(suit_mean(F.geometry.values), 1)
    return F


# 1) налуу, тохиромжоор давхрыг бууруулна (сургууль, цэцэрлэгийг хуваарилахаас ӨМНӨ — хэрэгцээг эцсийн хүн амаар тооцно)
F = tag_units(clean(F))
RULE = pd.Series([rule_of(s, z - 1) for s, z in zip(F.scen, F.zid)], F.index, dtype=object)
res = (F.kind == "bld") & (F.role == "res")
low = res & (F.suit < SC["suitFull"])
F.loc[low, "floors"] = np.minimum(F.loc[low, "floors"], RULE[low].map(lambda s: SC[s]["floorsLow"]).astype(int))
mid = res & (F.slope >= SC["slopeLowRise"])
F.loc[mid, "floors"] = np.minimum(F.loc[mid, "floors"], RULE[mid].map(SC["lowRiseFloors"]).astype(int))
if ZONES:
    # Үлдэх орон сууцтай уялдуулах: хоорондын зай багасах тусам шинэ барилга намхан (нар, цонхны зай).
    near_home = F.geometry.distance(KEPT[KEPT.ug.isin(["apt", "mixedres", "house"])].union_all())
    for d_, top in FIT["stepDown"]:
        q = res & (near_home < d_); F.loc[q, "floors"] = np.minimum(F.loc[q, "floors"], top)
    # Үлдэх үйлдвэр, аж ахуйн газрын зурваст сууцгүй: үйлчилгээ, ажлын байрны нам барилга (com = бүх давхар).
    q = res & (F.area < 380); F.loc[q, "floors"] = np.minimum(F.loc[q, "floors"], 5)      # богино барилга өндөр биш
    for r in CAPS.itertuples():      # 2040 оны бүсийн давхрын хязгаар
        q = res & (F.geometry.intersects(r.geometry) | F.lot.isin(F.lot[(F.kind == "lot") & (F.intersection(r.geometry).area > 0.25 * F.area)])); F.loc[q, "floors"] = np.minimum(F.loc[q, "floors"], r.T_store)
    plant = shapely.from_wkt(FIT["plants"])
    q = res & ((F.geometry.distance(plant) < FIT["plantM"]) | (F.work == True) | RULE.map(lambda s: not SC[s].get("housing", True)))
    F.loc[q, "floors"] = np.minimum(F.loc[q, "floors"], FIT["workFloors"]); F.loc[q, "com"] = F.loc[q, "floors"]
    # Барилга хоорондын зай: хүрэлцэхгүй хосын давхрыг зайд нь таарах хүртэл бууруулна; 2 давхарт ч багтахгүй бол жижгийг нь хасна.
    sys.path.append(str(ROOT / "planning"))
    import zoning as zn
    k_ = KEPT[KEPT.ug.isin(["apt", "mixedres", "house"])]
    idx = F.index[res].to_numpy(); g_ = np.r_[F.geometry[idx].to_numpy(), shapely.force_2d(k_.geometry.to_numpy())]; n_ = len(idx)
    tree = shapely.STRtree(g_); i_, j_ = tree.query(g_[:n_], predicate="dwithin", distance=45.0); i_, j_ = i_[i_ < j_], j_[i_ < j_]
    d_ = np.round(shapely.distance(g_[i_], g_[j_]), 2); ok_ = d_ >= 0.5; i_, j_, d_ = i_[ok_], j_[ok_], d_[ok_]
    if len(i_):
        hit = tree.query(shapely.shortest_line(g_[i_], g_[j_]), predicate="intersects"); third = (hit[1] != i_[hit[0]]) & (hit[1] != j_[hit[0]])
        free = np.ones(len(i_), bool); free[hit[0][third]] = False; i_, j_, d_ = i_[free], j_[free], d_[free]
        S_ = zn.sides(g_); over, la, lb, _ = zn.facing(*(tuple(v[q] for v in S_) for q in (i_, j_)))
        table = np.where((over > 1) & la & lb, 0, np.where(over > 1, 1, 2)); gone_ = set()
        for a_, b_, dist, kind_ in sorted(zip(i_, j_, d_, table), key=lambda r: r[2]):
            if kind_ == 2 or a_ in gone_ or b_ in gone_: continue
            top = max([n for n, need in FIT["gap"][kind_] if need <= dist], default=0)
            if top < 2: gone_.add(a_ if b_ >= n_ or g_[a_].area <= g_[b_].area else b_); continue
            for c in (a_, b_):
                if c < n_ and F.at[idx[c], "floors"] > top:
                    work = F.at[idx[c], "com"] >= F.at[idx[c], "floors"]; F.at[idx[c], "floors"] = top
                    if work: F.at[idx[c], "com"] = top
        if gone_: print(f"  ! зай хүрэлцээгүй тул хассан барилга: {len(gone_)}"); F = F.drop(index=[idx[c] for c in gone_])
        # 2040 оны бүсийн коэффициент, хувь, нягтрал: үлдэх + шинэ барилга бүсийн хилээр. Хэтэрвэл жижиг барилгаас эхэлж хасна.
        over_ = []
        for r in CAPS.itertuples():
            base_ = list(KSUM[r.Index])
            mine = F[(F.kind == "bld") & F.representative_point().within(r.geometry)]; mine = mine.assign(a=mine.area).sort_values("a", ascending=False); limit = [r.T_FAR * r.geometry.area, r.T_BCR * r.geometry.area, r.Pop_dens * r.geometry.area / 1e4]
            for m in mine.itertuples():
                person = m.a * (m.floors - m.com) * P["pop"]["aptNetRatio"] / SC["unitM2"] * P["pop"]["hhSize"] if m.role == "res" else 0; v = [m.a * m.floors, m.a, person]
                if m.role == "res" and any(b + x > l for b, x, l, need in zip(base_, v, limit, (1, 1, person > 0)) if need): over_.append(m.Index)
                else: base_ = [b + x for b, x in zip(base_, v)]
        if over_ and not ONLY: print(f"  ! 2040 оны бүсийн нийт хязгаарт багтаагүй тул хассан барилга: {len(over_)}"); F = F.drop(index=over_)
        # Шалгалтаас буцсан засвар (districts.py fix): барилга хасах, эсвэл доод давхрыг үйлчилгээ болгох
        for x, y, do in FIT.get("edits", []):
            at_ = F[(F.kind == "bld") & F.geometry.contains(Point(x, y))]
            if len(at_) and do == "drop": F = F.drop(index=at_.index)
            elif len(at_) and do == "low": F.loc[at_.index, "floors"] = np.maximum(at_.floors - 2, 2)
            elif len(at_): F.loc[at_.index, "com"] = np.minimum(at_.com + 1, at_.floors)
        # Хашаа хүний тоонд хүрэлцэхгүй талбайн хамгийн өндөр барилгыг нэг давхраар намсгана
        for lot_ in F.lot[(F.kind == "bld") & (F.role == "res")].unique():
            yard_ = F[(F.lot == lot_) & (F.kind == "green") & (F.role == "court")].area.sum(); k_ = F.index[(F.lot == lot_) & (F.kind == "bld") & (F.role == "res")]
            while yard_ < FIT["yardMin"] * popf(F.loc[k_]) and (F.floors[k_] - F.com[k_]).max() > 0 and F.floors[k_].max() > 2: F.at[F.floors[k_].idxmax(), "floors"] -= 1
            F.loc[k_, "com"] = np.minimum(F.com[k_], F.floors[k_])
        empty = (F.kind == "lot") & (F.role == "res") & ~F.lot.isin(F.lot[F.kind == "bld"])      # барилгагүй үлдсэн талбай: ногоон
        F = F[~((F.kind == "green") & (F.role == "court") & F.lot.isin(F.lot[empty]))].copy(); F.loc[empty[empty].index, ["kind", "role"]] = ["green", "pocket"]


# 2) сургууль, цэцэрлэг — шинэ хүн амын хэрэгцээгээр (нэг сургууль нэмэх бүрд тухайн блокийн айл хасагдана)
@lru_cache(maxsize=1024)
def fac_geom(Q, fp):
    """Сургууль, цэцэрлэгийн суурь: талбайд бүтнээрээ багтах тэгш өнцөгт (төвд ойр байрлалаас эхэлж хайна)."""
    pad = Q.buffer(-2)
    if pad.is_empty: return Polygon()
    r = list(Q.minimum_rotated_rectangle.exterior.coords)
    e = max(((r[k], r[k + 1]) for k in range(4)), key=lambda t: math.dist(*t)); length = math.dist(*e)
    angle = math.degrees(math.atan2(e[1][1] - e[0][1], e[1][0] - e[0][0]))
    c0 = Q.centroid
    x0, y0, x1, y1 = pad.bounds
    grid = [Point(x, y) for x in np.arange(x0 + 3, x1, 6) for y in np.arange(y0 + 3, y1, 6)]
    centres = [c0] + sorted((c for c in grid if pad.contains(c)), key=c0.distance)[:160]
    shapely.prepare(pad)
    clipped = Polygon()
    for ln in dict.fromkeys(round(v, 1) for v in (min(length * 0.66, fp / 16), math.sqrt(fp * 1.6), math.sqrt(fp))):
        w = fp / ln
        for c in centres:
            rect = rotate(box(c.x - ln / 2, c.y - w / 2, c.x + ln / 2, c.y + w / 2), angle, origin=c)
            if pad.covers(rect):
                return rect
            if c is c0 and clipped.is_empty:
                clipped = max(polys(rect.intersection(pad)), key=lambda g: g.area, default=Polygon())
    return clipped


def spread(cands, n, homes, scen):
    """Жигд тархалт. 20 минутын хотод сууцны талбайгаар жигнэсэн алхах хугацааг хамгийн их бууруулах байршлыг дараалан сонгоно."""
    if not len(cands) or n <= 0: return []
    pts = np.c_[cands.centroid.x, cands.centroid.y]
    if scen == "local20" and len(homes):
        q = SC["local20"]
        minutes = cdist(pts, np.c_[homes.centroid.x, homes.centroid.y]) * q["detour"] / q["walkMPerMin"]
        w = (homes.area * (homes.floors - homes.com)).values
        nearest = np.full(len(w), float(q["walkMin"]))
        chosen = []
        for _ in range(min(n, len(pts))):
            gain = np.maximum(0, nearest - minutes) @ w
            gain[chosen] = -1
            chosen.append(int(gain.argmax()))
            nearest = np.minimum(nearest, minutes[chosen[-1]])
        return [cands.iloc[k] for k in chosen]
    return [cands.iloc[k] for k in spread_index(pts, n)]


add, kill, cut = [], set(), {}
for scen in PLANS:
    for site in SITES:
        if ZONES: continue      # бүсчилсэн горимд тусдаа талбай аль хэдийн нөөцлөгдсөн (campuses)
        q = F[(F.scen == scen) & (F.site == site)]; r = q[q.kind == "bld"]
        flat = (q.slope < SC["slopeLowRise"]) & (q.suit >= P["suit"]["okMin"])
        def civic_sites(candidates, size):
            # Суудлын тоо тодорхой, хэт жижиг болсон суурийг сонгохгүй.
            return candidates.loc[np.array([fac_geom(g, size).area >= 0.85 * size for g in candidates.geometry], bool)]
        lots = civic_sites(q[(q.kind == "lot") & flat & (q.area >= SV["schoolLotM2"][scen]) & (q.area <= 3 * SV["schoolLotM2"][scen])], SV["schoolFp"][scen])
        seats, mine = SV["schoolSeats"][scen], []
        for lot in spread(lots, len(lots), r, scen):                                  # сургууль — том, тэгш блок
            if len(mine) * seats >= popf(r[~r.lot.isin(mine)]) / 1000 * SV["schoolPer1000"]: break
            mine.append(lot.lot); kill.add(lot.lot); g = fac_geom(lot.geometry, SV["schoolFp"][scen])
            base = dict(scen=scen, site=site, zid=lot.zid, lot=lot.lot, com=0)
            add += [dict(base, kind="lot", role="school", floors=0, geometry=lot.geometry), dict(base, kind="bld", role="school", floors=SV["schoolFloors"][scen], geometry=g),
                    dict(base, kind="green", role="yard", floors=0, geometry=lot.geometry.difference(g.buffer(6)).buffer(-3))]
        homes = r[~r.lot.isin(mine)]
        need = popf(homes) / 1000 * SV["schoolPer1000"]
        if len(mine) * seats < need: print(f"  ! {scen}/{site}: сургуулийн суудал дутав {need - len(mine) * seats:.0f}")
        nk = math.ceil(popf(homes) / 1000 * SV["kinderPer1000"] / SV["kinderSeats"])
        grn = q[(q.kind == "green") & flat & ~q.lot.isin(mine)]
        pick = spread(civic_sites(grn[(grn.role == "park") & (grn.area >= 1500)], SV["kinderFp"]), nk, homes, scen)
        if len(pick) < nk:
            pick += spread(civic_sites(grn[(grn.role == "court") & (grn.area >= 1500)], SV["kinderFp"]), nk - len(pick), homes, scen)
        small = civic_sites(q[(q.kind == "lot") & flat & ~q.lot.isin(mine) & (q.area >= 1500) & (q.area <= 3200)], SV["kinderFp"])
        left = nk - len(pick)
        for lot in (spread(small, left, homes, scen) if left > 0 else []):          # тэгээд ч дутвал жижиг блокийг цэцэрлэгийн талбай болгоно
            kill.add(lot.lot); g = fac_geom(lot.geometry, SV["kinderFp"]); base = dict(scen=scen, site=site, zid=lot.zid, lot=lot.lot, com=0); left -= 1
            add += [dict(base, kind="lot", role="kinder", floors=0, geometry=lot.geometry), dict(base, kind="bld", role="kinder", floors=2, geometry=g),
                    dict(base, kind="green", role="yard", floors=0, geometry=lot.geometry.difference(g.buffer(5)).buffer(-3))]
        if left > 0: print(f"  ! {scen}/{site}: цэцэрлэг дутав {left}")
        for lot in pick:
            g = fac_geom(lot.geometry, SV["kinderFp"]); cut.setdefault((scen, lot.lot), []).append((lot.name, g))
            add.append(dict(scen=scen, site=site, zid=lot.zid, lot=lot.lot, com=0, kind="bld", role="kinder", floors=2, geometry=g))
for (scen, lot), items in cut.items():
    for index, g in items:
        F.at[index, "geometry"] = F.at[index, "geometry"].difference(g.buffer(5))
if add:
    F = pd.concat([F[~F.lot.isin(kill) | (F.lot == 0)], gpd.GeoDataFrame(add, crs=CRS)], ignore_index=True)
F = tag_units(clean(F))
# Ногоон талбайд давхар тоолсон хэсэг, барилгын суурийг хасна.
for scen, site in [(a, b) for a in PLANS for b in SITES]:
    part = F[(F.scen == scen) & (F.site == site)]
    built = shapely.STRtree(part.loc[part.kind == "bld", "geometry"].values)
    green = part.loc[part.kind == "green", "geometry"]
    tree = shapely.STRtree(green.values)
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
F[["floors", "com", "lot", "blk", "zid"]] = F[["floors", "com", "lot", "blk", "zid"]].astype(int)
S["blk"] = [] if S.empty else gpd.sjoin_nearest(gpd.GeoDataFrame(geometry=S.interpolate(0.5, normalized=True), crs=CRS), u[["blk", "geometry"]], how="left").pipe(lambda d: d[~d.index.duplicated()]).blk.values
S["len"] = S.length.round(0)
Z = gpd.GeoDataFrame({"zid": range(1, len(BLOCKS) + 1), "site": SITE_OF, "area": [round(g.area) for g in BLOCKS]}, geometry=BLOCKS, crs=CRS)

# ── Шалгалт: шинэ суурь хадгалах объект, зам, үерийн зурвас, тохиромжгүй газартай давхцахгүй ──
barred = cells(BARRED)
REACH = {}
for site, land in LAND.items():
    mine = F[F.site == site]
    footprints = mine.loc[mine.kind == "bld", "geometry"]
    if ONLY and footprints.empty: continue      # ганц бүс зурах горим: барилгагүй бүс байж болно
    for name, obstacle in (("хадгалах объект", land["stay"]), ("үерийн зурвас", flood), ("одоогийн зам", CORRIDOR), ("хязгаарлалттай нүд", barred)):
        worst = footprints.intersection(obstacle).area.max()
        assert worst < 1e-4, (site, name, worst)
    assert footprints.difference(land["ground"].buffer(0.01)).area.max() < 1e-4, site
    assert mine.difference(land["area"].buffer(0.5)).area.max() < 1e-3, site
    homes = mine[(mine.kind == "bld") & (mine.role == "res")]
    assert homes.empty or homes.difference(usable.buffer(0.05)).area.max() < 1e-3, site
    assert set(mine.zid) <= {i + 1 for i, k in enumerate(SITE_OF) if k == site}, site
    for scen in PLANS:
        part = mine[(mine.scen == scen) & (mine.kind == "bld")]
        if ONLY and not len(part): continue
        assert len(part), (scen, site)
        assert part.area.sum() - part.union_all().area < 1e-3, (scen, site)
        st = S[(S.scen == scen) & (S.site == site)]
        carriage = unary_union([g.buffer(2.5) for g in st.geometry])
        assert part.intersection(carriage).area.max() < 1e-4, (scen, site)
        ends = Counter()
        for g in lines(unary_union(list(st.geometry))):      # уулзварт зангидсан сүлжээ
            for c in (g.coords[0], g.coords[-1]): ends[(round(c[0], 2), round(c[1], 2))] += 1
        # Сул үзүүр зөвхөн нэвтрэх (access) гудамжны төгсгөлд байж болно; тэр нь accessMaxM-ээс урт биш.
        access = st.geometry[st.cls == "access"]
        tips = {(round(c[0], 2), round(c[1], 2)) for g in access for c in (g.coords[0], g.coords[-1])}
        loose = [k for k, n in ends.items() if n == 1 and ROADS.distance(Point(k)) > 0.05 and k not in tips]
        assert not loose, (scen, site, loose[:3])
        assert not len(access) or access.length.max() <= LD["accessMaxM"] + 1, (scen, site, access.length.max())
        # Барилга бүр гудамжнаас (одоогийн зам эсвэл шинэ гудамж) farBuildM-ээс холгүй.
        away = part.distance(unary_union([ROADS] + list(st.geometry)))
        if ONLY and not (part.role == "res").any(): continue
        assert away[part.role == "res"].max() <= LD["farBuildM"] + 0.5, (scen, site, away.max())
        REACH[(scen, site)] = (away.max(), (away > 30).mean() * 100, away[part.role != "res"].max())
        assert not st[st.cls == "link"].intersects(floodway).any(), (scen, site)
        wet = st[st.cls == "access"].intersection(floodway).length
        assert not len(wet) or wet.max() <= LD["floodCrossM"] + 0.5, (scen, site)
assert F.loc[F.kind == "lot", "lot"].is_unique and (F.loc[F.kind == "lot", "lot"] > 0).all()
assert F.blk.isin(u.blk).all() and S.blk.isin(u.blk).all()

# Одоогийн гудамж (талбай дотор) — төлөвлөлтийн тулгуур; вэбд «Одоогийн гудамж» давхарга болж харагдана.
E = []
for site, land in LAND.items():
    for seg in lines(ROADS.intersection(land["area"].buffer(8)), 15):
        E += [dict(scen=scen, site=site, cls="existing", blk=0, len=round(seg.length), geometry=seg) for scen in PLANS]
SX = pd.concat([S, gpd.GeoDataFrame(E, crs=CRS)], ignore_index=True)
SX[["blk", "len"]] = SX[["blk", "len"]].astype(int)

# Ажлын давхарга: plan_* = хоёр талбай (шинэ гудамж, одоогийнхгүй); scen_* = A талбай. zone/phase — хуучин скриптүүдийн багана.
only_a = lambda g: g[g.site == "A"].reset_index(drop=True)
legacy = lambda g: g.assign(zone="ger", phase=1)
if VARIANT:
    if ZONES: F = F.drop(columns="work"); S["width"] = [reserve_of(rule_at(s, g), c) for s, g, c in zip(S.scen, S.geometry, S.cls)]; F["dz"] = [ZONE_OF[z - 1] for z in F.zid]
    if ONLY: S = S[S.intersects(shapes_[[z["id"] for z in ZONES].index(ONLY)])]
    for n, g in (("plan_features", F), ("plan_streets", S), ("plan_zones", Z)):
        legacy(g).to_file(VARIANT["out"], layer=n, driver="GPKG")
    sys.exit()
# хадгалах барилга (15_screening.py-ийн анхны шүүлтүүр): орон сууц, нийгмийн, ≥3 давхар, томоохон үйлчилгээ
keep = bld[bld.ug.isin(["apt", "mixedres", "edu", "health", "public"]) | (bld.floors >= 3) | ((bld.ug == "commercial") & (bld.gfa >= 600))]
KG = gpd.GeoDataFrame({"bid": keep.bid, "ug": keep.ug, "floors": keep.floors}, geometry=keep.geometry, crs=CRS)
for n, g in [("plan_features", legacy(F)), ("plan_streets", legacy(S)), ("plan_zones", legacy(Z)),
             ("scen_features", legacy(only_a(F))), ("scen_streets", legacy(only_a(S))), ("scen_zones", legacy(only_a(Z))), ("keep_buildings", KG)]:
    wr(g, n)


def export_plan(frame, fields, filename):
    g = frame[fields + ["geometry"]].copy()
    g.geometry = g.geometry.simplify(0.12)
    g = g.to_crs(4326)
    if filename != "plan_streets.geojson": g.geometry = g.buffer(0)
    # 1e-7° ≈ 1 см: залгаа (U хэлбэрийн) барилгын суурь бөөрөнхийлөлтөөс болж давхцахгүй.
    g.geometry = shapely.set_precision(g.geometry.values, 1e-8 if filename == "plan_streets.geojson" else 1e-7)
    assert not g.is_empty.any() and not g.has_z.any(), filename
    (WEB / filename).write_text(g.to_json(drop_id=True, na="null", separators=(",", ":")), encoding="utf8")


export_plan(F, ["scen", "site", "zid", "kind", "role", "floors", "com", "lot", "blk", "slope", "suit", "area"], "plans.geojson")
export_plan(SX, ["scen", "site", "cls", "blk", "len"], "plan_streets.geojson")
export_plan(Z, ["zid", "site", "area"], "scen_zones.geojson")

# ── Газрын тэнцэл ба чөлөөлөх объект, талбай тус бүрээр (веб: lib/planLand.ts) ──
# Нүүх өрх: 02_prepare.py-ийн dwellings дараалал — сууцтай барилга (мөрийн дарааллаар), дараа нь гэр.
dw = rd("dwellings")
occupied = (bld.hh > 0).values
homes = bld[occupied].reset_index(drop=True)
assert len(dw) == len(homes) + len(gers) and np.array_equal(dw.did, np.arange(len(dw)) + 1)
assert np.all(shapely.distance(homes.centroid.values, dw.geometry.values[:len(homes)]) < 0.01)
out = {"total": round(B.area / 1e4, 2), "sites": {}}
for site, land in LAND.items():
    ground, area = land["ground"], land["area"]
    buildable = ground.intersection(usable)
    by_unit = {}
    for r in u.itertuples():
        ha = ground.intersection(r.geometry).area / 1e4
        # хэсэг бүрийн [төлөвлөх талбай, үүнээс барилгажих (тохиромжтой) талбай], га
        if ha >= 0.001: by_unit[str(int(r.blk))] = [round(ha, 4), round(buildable.intersection(r.geometry).area / 1e4, 4)]
    ground_ha, road_ha = ground.area / 1e4, area.intersection(CORRIDOR).area / 1e4
    leaving = sorted(set(np.flatnonzero(land["gone_b"][occupied]) + 1) | set(len(homes) + 1 + np.flatnonzero(land["gone_g"])))
    row = {
        "cleared": round(area.area / 1e4, 2),
        # талбай = одоогийн зам, гудамж + хадгалах хорооллын хашаа, зай + төлөвлөх талбай
        "roads": round(road_ha, 2), "plan": round(ground_ha, 2), "other": round(area.area / 1e4 - road_ha - ground_ha, 2),
        # Барилгажих талбай (suitable): тохиромжийн оноо ≥ okMin, хязгаарлалтгүй хэсэг — FAR, BCR, нягтралын нормын суурь.
        "suitable": round(buildable.area / 1e4, 2), "flood": round(ground.intersection(flood).area / 1e4, 2),
        "byUnit": by_unit,
        "gone": {"b": sorted(int(v) for v in bld.bid[land["gone_b"]]), "g": sorted(int(v) for v in gers.gid[land["gone_g"]]),
                 "p": sorted(int(v) for v in parcels.pid[land["gone_p"]]), "d": [int(v) for v in leaving]},
    }
    row["protect"] = round(row["plan"] - row["suitable"] - row["flood"], 2)
    assert abs(sum(v[0] for v in by_unit.values()) - ground_ha) < 0.05 and abs(sum(v[1] for v in by_unit.values()) - row["suitable"]) < 0.05
    assert row["protect"] >= 0 and row["other"] >= 0
    out["sites"][site] = row
    print(f"{site}: талбай {row['cleared']} га = зам {row['roads']} + бусад {row['other']} + төлөвлөх {row['plan']} (тохиромжтой {row['suitable']}, үерийн зурвас {row['flood']}, хамгаалалт {row['protect']}) · {len(land['blocks'])} блок")
    print(f"   чөлөөлөх: барилга {land['gone_b'].sum()} (сууц {(land['gone_b'] & (bld.ug == 'house').values).sum()}), гэр {land['gone_g'].sum()}, нэгж талбар {land['gone_p'].sum()}, нүүх өрх {dw.hh[dw.did.isin(leaving)].sum():.0f}")
# B нь A-г агуулна: A-д чөлөөлөгдөх объект B-д мөн чөлөөлөгдөнө.
assert all(set(out["sites"]["A"]["gone"][k]) <= set(out["sites"]["B"]["gone"][k]) for k in "bgpd")
(ROOT / "web/src/config/planLand.json").write_text(json.dumps(out, separators=(",", ":")) + "\n", encoding="utf8")

for scen in PLANS:
    for site in SITES:
        base = out["sites"][site]["suitable"]
        q = F[(F.scen == scen) & (F.site == site)]; b = q[q.kind == "bld"]; r = b[b.role == "res"]; st = S[(S.scen == scen) & (S.site == site)]
        gfa = (b.area * b.floors).sum(); grn = q[q.kind == "green"].area.sum()
        hh = (r.area * (r.floors - r.com)).sum() * P["pop"]["aptNetRatio"] / SC["unitM2"]; pop = hh * P["pop"]["hhSize"]
        print(f"{scen:7} {site} барилга {len(b):4} fp {b.area.sum() / 1e4:4.1f} га BCR {b.area.sum() / base / 100:4.1f}% FAR {gfa / base / 1e4:4.2f} | өрх {hh:6.0f} нягт {pop / base:4.0f}/га | "
              f"ногоон {grn / 1e4:4.1f} га {grn / max(pop, 1):4.1f} м²/хүн | гудамж {st.len.sum() / 1000:4.1f} км {st.groupby('cls').len.sum().div(1000).round(1).to_dict()} | "
              f"цэцэрлэг {(b.role == 'kinder').sum()} сургууль {(b.role == 'school').sum()} | оноо {r.suit.mean():.1f} давхар {r.floors.min()}–{r.floors.max()} | "
              f"гудамж хүртэл ≤ {REACH[(scen, site)][0]:.0f} м (>30 м {REACH[(scen, site)][1]:.1f}%, сургууль/цэцэрлэг ≤ {REACH[(scen, site)][2]:.0f} м) | "
              f"үер огтлох нэвтрэх гудамж {int((st.intersection(floodway).length > 0)[st.cls == 'access'].sum())}")
