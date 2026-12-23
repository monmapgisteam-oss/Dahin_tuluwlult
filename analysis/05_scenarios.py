"""05 · Төлөвлөлтийн таван загвар — схем геометр (концепц; ажлын зураг БИШ).

Газар: «Бэлтгэл → Талбай сонгох» (20_cleared.py → cleared.geojson). A = «Сул ба чөлөөлж болох газар» (үндсэн),
  B = нягтлах боломжтой талбарыг нэмсэн хувилбар. Хоёуланд нь ижил дүрмээр тус тусад нь төлөвлөнө.
  • гэр хороолол, сул хэсэг бүхэлдээ, бусад хэсэгт зөвхөн чөлөөлөх боломжтой нэгж талбар төлөвлөлтөд орно;
    орон сууц, үйлчилгээний хорооллын дундах талбаргүй хашаа, дотоод зам хэвээр үлдэнэ.
  • дараагийн шатны давхарга (3D, замын хөдөлгөөн, үр өгөөж) мөн талбай тус бүрээр бодогдоно.
Тохиромж: «Тохиромж»-ийн эцсийн оноо (үндсэн жин, T100 бороо). ≥ okMin оноотой, хязгаарлалтгүй нүдэнд л барилга,
  оноо < suitFull бол нам давхар, тохиромж бага хэсэг хамгаалалтын ногоон болно. Сургууль, цэцэрлэг хамгийн тохиромжтой тэгш блокт.
Зам: одоогийн бүх авто зам (гол, туслах, орон нутгийн, орц) хэвээр. Шинэ гудамж нь одоогийн замын тэнхлэгээс салаалж,
  хоёр үзүүр нь замтай эсвэл өөр шинэ гудамжтай холбогдоно (мухар салаа үлдээхгүй).
Загвар:
  soft    — Soft City: жижиг блок, 5–6 давхар хүрээлсэн барилга, дотоод хашаа
  super   — Superblock: одоогийн зам гадна хүрээ, дотор нь тайван гудамж, өндөр шугаман барилга, том ногоон
  local20 — 20 минутын хот: холимог ашиглалттай жижиг блок, сургууль, цэцэрлэгийг 20 минутын алхалтаар хуваарилна
  terrain — налуу дагасан: хаялбарын дагуух эгнээ барилга, гудамж
  hybrid  — холимог: гол замын дагуу өндөр, тэгш газарт дунд, налууд нам
ТААМАГЛАЛ: web/src/config/params.json → scenario."""
import json, math
from collections import Counter
from functools import lru_cache

import numpy as np, pandas as pd, geopandas as gpd, rasterio, shapely
from pyproj import Transformer
from rasterio import features
from rasterio.transform import from_origin
from scipy.spatial.distance import cdist
from shapely.affinity import rotate
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import linemerge, unary_union

from common import *

SC, SV = P["scenario"], P["service"]
LD = SC["land"]
PLANS = tuple(SC["lowRiseFloors"])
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
    return g.buffer(-r, join_style=2).buffer(r, join_style=2).intersection(g)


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

usable = cells(OK)
usable = usable.buffer(3).buffer(-6).buffer(3).difference(cells(BARRED)).difference(floodway)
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
    FRAMES[i] = {"org": z.centroid, "grid": base, "contour": contour_angle(z, base)}


def angle_of(scen, i):
    return FRAMES[i]["contour" if scen == "terrain" else "grid"]


# ── Шинэ гудамж: блок доторх тор → одоогийн замтай холбох → мухар салааг хасах ──
def reserve_of(scen, cls):
    p = SC[scen]
    return p["street"] if "street" in p else p["streetOut" if cls == "perimeter" else "streetIn"]


def lattice(scen, i, block):
    p = SC[scen]; compact = "street" in p
    ang, org = angle_of(scen, i), FRAMES[i]["org"]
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
                cls = "perimeter" if k % (2 if scen == "hybrid" else 3) == 0 else "inner"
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


def street_network(scen, site, served=None):
    """served өгвөл түүнд (барилгын ойр орчим) хүрэхгүй хэсгийг хасна — барилгагүй газрыг тойрсон гудамж үлдээхгүй."""
    raw = []
    for i, block in enumerate(BLOCKS):
        if SITE_OF[i] != site:
            continue
        serve = [g for g in polys(tidy(block.intersection(usable), 6)) if g.area >= SC[scen]["minBlock"]]
        if not serve:      # барилга барих газаргүй блокт шинэ гудамж татахгүй
            continue
        serve = unary_union(serve).buffer(LD["serveM"])
        allowed = shapely.prepared.prep(unary_union([block, CORRIDOR.intersection(block.buffer(LD["reachM"] + 5))]).buffer(0.6))
        for cls, seg in lattice(scen, i, block):
            for part in lines(seg.difference(steep).intersection(serve)):
                if part.length >= LD["minStreetM"]:
                    raw.append((cls, connect(part, allowed)))
    if not raw:
        return []
    tree = shapely.STRtree([g for _, g in raw])
    parts = lines(unary_union([g for _, g in raw]))
    kinds = [raw[tree.nearest(g.interpolate(0.5, normalized=True))][0] for g in parts]
    key = lambda c: (round(c[0], 2), round(c[1], 2))
    ends = [(key(g.coords[0]), key(g.coords[-1])) for g in parts]
    nodes = {k for e in ends for k in e}
    anchor = {k for k in nodes if ROADS.distance(Point(k)) < 0.05}
    alive = {i for i, g in enumerate(parts) if served is None or g.intersects(served)}
    while True:      # мухар салаа: замд хүрээгүй сул үзүүртэй хэсгийг давтан хасна
        degree = Counter(k for i in alive for k in ends[i])
        dead = {i for i in alive if any(degree[k] == 1 and k not in anchor for k in ends[i])}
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
    # Ижил ангиллын залгаа хэсгийг нэг шугам болгоно (уулзварт тасална).
    out = []
    for cls in sorted({kinds[i] for i in keep}):
        merged = linemerge(unary_union([parts[i] for i in keep if kinds[i] == cls]))
        out += [(cls, g) for g in lines(merged)]
    return out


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
    got, alt = ring(C, d, 6, "NSEW", shortest), rows(C, d, 16, shortest)
    return got if got and footprint(got) >= 0.8 * footprint(alt) else alt


def build(scen, lot, base, org, kind, order):
    """Нэг блокийн барилга: [(тал, геометр)]. Барилга бүр тэгш өнцөгт, блокийн хилээс setback зайтай.
    Том талбайг блокийн тэнхлэгээр хэсэглээд, хэсэг бүрд блокийн болон өөрийн тэнхлэгийг туршиж илүү багтсаныг авна."""
    p, out = SC[scen], []
    inner = rotate(lot.buffer(-p["setback"], join_style=2), -base, origin=org)
    pieces = [rotate(c, base, origin=org) for part in polys(inner) for c in subcells(part, p["blockW"], p["blockH"])]
    for n, piece in enumerate(pieces):
        own = contour_angle(piece, frame(piece)) if scen == "terrain" else frame(piece)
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
    if scen == "hybrid":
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


def arrange(scen, site, streets):
    p = SC[scen]
    reserve = unary_union([g.buffer(reserve_of(scen, cls) / 2) for cls, g in streets]) if streets else Polygon()
    main = unary_union([MAIN] + [g for cls, g in streets if cls in ("collector", "perimeter") or scen == "local20"])
    feats, lots = [], []
    add = lambda kind, role, geom, zid, **more: feats.append({"scen": scen, "site": site, "zid": zid + 1, "kind": kind, "role": role, "floors": 0, "com": 0, "lot": 0, **more, "geometry": geom})
    for i, block in enumerate(BLOCKS):
        if SITE_OF[i] != site:
            continue
        for q in polys(flood.intersection(block)):
            if q.area >= LD["minGreenM2"]: add("green", "corridor", q, i)
        free = block.difference(reserve).difference(floodway)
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
                if g.area >= LD["minGreenM2"]: add("green", "slope", g, i)
            lots += [(g, i) for g in good]
    if not lots:
        return feats
    shapes = [g for g, _ in lots]
    slopes = zonal_mean(shapes, SLOPE_TIF)
    near = np.array([g.centroid.distance(ARTERIAL) <= SC["hybrid"]["arterialM"] for g in shapes])
    # Цэцэрлэгт хүрээлэн: дунд зэргийн хэмжээтэй блокуудаас жигд тараан сонгоно.
    areas = np.array([g.area for g in shapes])
    cand = np.flatnonzero((areas >= 1200) & (areas <= 9000))
    parks = set(cand[k] for k in spread_index(np.array([[shapes[c].centroid.x, shapes[c].centroid.y] for c in cand]), round(SC["parkShare"][scen] * len(lots))))
    for n, (lot, i) in enumerate(lots):
        LOT[0] += 1
        if n in parks:
            add("green", "park", lot, i, lot=LOT[0]); continue
        kind = typology(scen, near[n], slopes[n])
        placed = build(scen, lot, angle_of(scen, i), FRAMES[i]["org"], kind, n)
        if not placed:
            add("green", "pocket", lot, i); continue
        add("lot", "res", lot, i, lot=LOT[0])
        for side, g in placed:
            add("bld", "res", g, i, lot=LOT[0], floors=floors_of(scen, kind, side, near[n], slopes[n]),
                com=int(g.distance(main) <= p["setback"] + reserve_of(scen, "collector") / 2 + 6 and (scen != "hybrid" or bool(near[n]))))
        court = tidy(lot.buffer(-p["setback"]).difference(unary_union([g for _, g in placed]).buffer(4)), 2)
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
F = gpd.GeoDataFrame(F, crs=CRS); S = gpd.GeoDataFrame(S, crs=CRS)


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
res = (F.kind == "bld") & (F.role == "res")
low = res & (F.suit < SC["suitFull"])
F.loc[low, "floors"] = np.minimum(F.loc[low, "floors"], F.loc[low, "scen"].map(lambda s: SC[s]["floorsLow"]))
mid = res & (F.slope >= SC["slopeLowRise"])
F.loc[mid, "floors"] = np.minimum(F.loc[mid, "floors"], F.loc[mid, "scen"].map(SC["lowRiseFloors"]))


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


def popf(r):
    return (r.area * (r.floors - r.com)).sum() * P["pop"]["aptNetRatio"] / SC["unitM2"] * P["pop"]["hhSize"]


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
        q = F[(F.scen == scen) & (F.site == site)]; r = q[q.kind == "bld"]
        flat = (q.slope < SC["slopeLowRise"]) & (q.suit >= P["suit"]["okMin"])
        def civic_sites(candidates, size):
            # Суудлын тоо тодорхой, хэт жижиг болсон суурийг сонгохгүй.
            return candidates.loc[[fac_geom(g, size).area >= 0.85 * size for g in candidates.geometry]]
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
S["blk"] = gpd.sjoin_nearest(gpd.GeoDataFrame(geometry=S.interpolate(0.5, normalized=True), crs=CRS), u[["blk", "geometry"]], how="left").pipe(lambda d: d[~d.index.duplicated()]).blk.values
S["len"] = S.length.round(0)
Z = gpd.GeoDataFrame({"zid": range(1, len(BLOCKS) + 1), "site": SITE_OF, "area": [round(g.area) for g in BLOCKS]}, geometry=BLOCKS, crs=CRS)

# ── Шалгалт: шинэ суурь хадгалах объект, зам, үерийн зурвас, тохиромжгүй газартай давхцахгүй ──
barred = cells(BARRED)
for site, land in LAND.items():
    mine = F[F.site == site]
    footprints = mine.loc[mine.kind == "bld", "geometry"]
    for name, obstacle in (("хадгалах объект", land["stay"]), ("үерийн зурвас", flood), ("одоогийн зам", CORRIDOR), ("хязгаарлалттай нүд", barred)):
        worst = footprints.intersection(obstacle).area.max()
        assert worst < 1e-4, (site, name, worst)
    assert footprints.difference(land["ground"].buffer(0.01)).area.max() < 1e-4, site
    assert mine.difference(land["area"].buffer(0.5)).area.max() < 1e-3, site
    homes = mine[(mine.kind == "bld") & (mine.role == "res")]
    assert homes.difference(usable.buffer(0.05)).area.max() < 1e-3, site
    assert set(mine.zid) <= {i + 1 for i, k in enumerate(SITE_OF) if k == site}, site
    for scen in PLANS:
        part = mine[(mine.scen == scen) & (mine.kind == "bld")]
        assert len(part), (scen, site)
        assert part.area.sum() - part.union_all().area < 1e-3, (scen, site)
        st = S[(S.scen == scen) & (S.site == site)]
        carriage = unary_union([g.buffer(2.5) for g in st.geometry])
        assert part.intersection(carriage).area.max() < 1e-4, (scen, site)
        ends = Counter()
        for g in lines(unary_union(list(st.geometry))):      # уулзварт зангидсан сүлжээ
            for c in (g.coords[0], g.coords[-1]): ends[(round(c[0], 2), round(c[1], 2))] += 1
        loose = [k for k, n in ends.items() if n == 1 and ROADS.distance(Point(k)) > 0.05]
        assert not loose, (scen, site, loose[:3])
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
              f"цэцэрлэг {(b.role == 'kinder').sum()} сургууль {(b.role == 'school').sum()} | оноо {r.suit.mean():.1f} давхар {r.floors.min()}–{r.floors.max()}")
