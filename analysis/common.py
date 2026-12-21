"""Нийтлэг зам, параметр, оноолтын функц. Координат: EPSG:32648 (метр)."""
import json, pathlib, warnings
import geopandas as gpd
warnings.filterwarnings("ignore")

ROOT = pathlib.Path(__file__).resolve().parents[1]
SRC = pathlib.Path("D:/Dahin tolovlolt project")
SHP = SRC / "Shine_suurishil/Shine_suurishil"
BOUND = SRC / "Shine_suurishil.shp"
ORTHO = SRC / "Ortho/Dahin_tuluwlult_ktms_shine.tif"
WORK = ROOT / "data/work.gpkg"
WEB = ROOT / "web/public/data"
GIS = ROOT / "outputs/gis"
P = json.loads((ROOT / "web/src/config/params.json").read_text(encoding="utf8"))
CRS = 32648


def rd(layer):
    return gpd.read_file(WORK, layer=layer)


def wr(gdf, layer):
    gdf.to_file(WORK, layer=layer, driver="GPKG")


# ── Оноолт (Сэлбэ порталын `score.ts`-тэй ижил логик) ──
def _lerp(v, a, b):
    return (1.0 if v >= a else 0.0) if b == a else (v - a) / (b - a)


def _clamp(v, lo, hi):
    return min(hi, max(lo, v))


def norm_for(ind, btype):
    """FAR/BCR-ийн дээд хязгаарыг хэсгийн төрлөөр солино; төрөлд норм байхгүй бол None."""
    if "byType" not in ind:
        return ind
    d = P["densityNorm"].get(btype)
    if not d:
        return None
    mx = d[ind["byType"]]
    return {**ind, "best": mx, "hardMax": mx * 2}


def score_ind(raw, ind):
    if raw is None or ind is None or raw != raw:
        return None
    v = round(raw, ind["decimals"])
    fail = P["normFailMax"] if P["strictNorm"] else 100
    m = ind["mode"]
    if m == "higher":
        t = ind.get("target", 100)
        return 100.0 if v >= t else _clamp(_lerp(v, ind.get("hardMin", 0), t), 0, 1) * fail
    if m == "lower":
        best = ind.get("best", 0); hm = ind.get("hardMax", best * 2)
        if v <= best: return 100.0
        if v >= hm: return 0.0
        return (1 - _lerp(v, best, hm)) * fail
    a, b, lo, hi = ind["optMin"], ind["optMax"], ind["hardMin"], ind["hardMax"]
    if a <= v <= b: return 100.0
    if v < a: return _clamp(_lerp(v, lo, a), 0, 1) * fail
    return _clamp(1 - _lerp(v, b, hi), 0, 1) * fail


def total_score(raw, btype, cats=None):
    """Жигнэсэн нийлбэр; хэмжсэн жин босгоос бага бол None."""
    s = w = tot = 0.0
    for ind in P["indicators"]:
        if ind.get("ref") or ind["weight"] <= 0 or (cats and ind["cat"] not in cats):
            continue
        tot += ind["weight"]
        sc = score_ind(raw.get(ind["id"]), norm_for(ind, btype))
        if sc is not None:
            s += sc * ind["weight"]; w += ind["weight"]
    if not w or w / tot + 1e-9 < P["minMeasuredShare"]:
        return None
    return s / w


# ── DSM (00_dsm.py-ийн 1 м хуулбар) ──
DSM1 = ROOT / "data/dsm_1m.tif"
DSM05 = ROOT / "data/dsm_05m.tif"      # 08_surface.py: төслийн хил + 320 м, 0.5 м (3D гадарга, барилгын загварт)
FLOOR_FIT = (1.0, 3.4)   # давхар ≈ (өндөр − 1.0) / 3.4 — бүртгэлийн давхартай 1,861 барилгаар тохируулсан (яг таарсан 79%, ±1 давхарт 96%)


def building_heights(bld, others=None):
    """Барилга бүрийн өндөр (м) = дээвэр (суурийн доторх 80-р перцентиль) − газар (суурийн гаднах 2–7 м цагирагийн 15-р перцентиль, бусад барилгыг хассан).
    DSM байхгүй бол None. ТААМАГЛАЛ: 1 м нүд → 25 м²-аас бага байгууламжид найдвар муу."""
    if not DSM1.exists():
        return None
    import numpy as np, rasterio
    from rasterio import features
    with rasterio.open(DSM1) as s:
        d1 = s.read(1); T1 = s.transform
    geoms = list(bld.geometry) + (list(others.geometry) if others is not None else [])
    allb = features.rasterize(((g.buffer(0.8), 1) for g in geoms), out_shape=d1.shape, transform=T1, fill=0, dtype="uint8").astype(bool)
    inv = ~T1; Hh, Ww = d1.shape; hs = []
    for geom in bld.geometry:
        bx0, by0, bx1, by1 = geom.buffer(8).bounds
        c0, r0 = inv * (bx0, by1); c1, r1 = inv * (bx1, by0)
        r0, r1, c0, c1 = max(0, int(r0)), min(Hh, int(r1) + 1), max(0, int(c0)), min(Ww, int(c1) + 1)
        if r1 - r0 < 2 or c1 - c0 < 2:
            hs.append(np.nan); continue
        wt = T1 * rasterio.Affine.translation(c0, r0); sub = d1[r0:r1, c0:c1]
        core = geom.buffer(-0.5)
        inside = features.geometry_mask([core if core.area > 4 else geom], sub.shape, wt, invert=True)
        ring = features.geometry_mask([geom.buffer(7).difference(geom.buffer(2))], sub.shape, wt, invert=True) & ~allb[r0:r1, c0:c1]
        top, gr = sub[inside], sub[ring]; top, gr = top[np.isfinite(top)], gr[np.isfinite(gr)]
        hs.append(float(np.percentile(top, 80) - np.percentile(gr, 15)) if len(top) >= 4 and len(gr) >= 8 else np.nan)
    return np.round(hs, 1)


def zonal_mean(geoms, path, pad=0.0):
    """Растерын дундаж утга полигон бүрд (нүдний төвөөр; жижиг полигонд all_touched)."""
    import numpy as np, rasterio
    from rasterio import features
    with rasterio.open(path) as s:
        a = s.read(1); T = s.transform
    inv = ~T; H, W = a.shape; out = []
    for g in geoms:
        if g is None or g.is_empty:
            out.append(np.nan); continue
        if pad: g = g.buffer(pad)
        x0, y0, x1, y1 = g.bounds
        c0, r0 = inv * (x0, y1); c1, r1 = inv * (x1, y0)
        r0, r1, c0, c1 = max(0, int(r0)), min(H, int(r1) + 1), max(0, int(c0)), min(W, int(c1) + 1)
        if r1 <= r0 or c1 <= c0:
            out.append(np.nan); continue
        m = features.geometry_mask([g], (r1 - r0, c1 - c0), T * rasterio.Affine.translation(c0, r0), invert=True, all_touched=True)
        v = a[r0:r1, c0:c1][m]; v = v[np.isfinite(v)]
        out.append(float(v.mean()) if len(v) else np.nan)
    return np.array(out)
