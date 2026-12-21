from pathlib import Path
"""03 · Газрын гадарга (ИБАХ): налуу, D8 урсацын хуримтлал → үерийн зам, эгц налуу.
Хэрэглээ:  python 03_terrain.py [DSM/DEM-ийн зам]
  • Зам өгөөгүй бол: Copernicus GLO-30 (нээлттэй, 30 м) — ТҮР өгөгдөл.
  • DSM өгвөл: талбайд DSM-ээс газрын гадаргыг ойролцоолж (барилгыг шүүж) ашиглана, гаднах ус хураах талбайд Copernicus.
ТААМАГЛАЛ: суваг үүсэх босго (params.hazard.floodAccumHa), үерийн замын зурвас (floodBufferM). Энэ нь үерийн гүн/магадлалын загвар БИШ."""
import sys, heapq, json
import numpy as np, geopandas as gpd, rasterio
from rasterio.warp import reproject, Resampling
from rasterio.transform import from_origin
from rasterio import features
from scipy import ndimage as ndi
from shapely.geometry import shape, LineString
from shapely.ops import unary_union, linemerge
from common import *

HZ = P["hazard"]
DSM = sys.argv[1] if len(sys.argv) > 1 else (str(DSM1) if DSM1.exists() else None)   # анхдагч: 00_dsm.py-ийн 1 м хуулбар
B = rd("boundary").union_all()
x0, y0, x1, y1 = B.bounds
PAD_N, PAD = 2500, 600          # хойд талын уулын ус хураах талбайг оруулна
RES = 5.0
W = int((x1 - x0 + 2 * PAD) / RES); H = int((y1 - y0 + PAD + PAD_N) / RES)
T = from_origin(x0 - PAD, y1 + PAD_N, RES, RES)

def warp(path, resampling=Resampling.bilinear):
    out = np.full((H, W), np.nan, np.float32)
    with rasterio.open(path) as s:
        reproject(rasterio.band(s, 1), out, dst_transform=T, dst_crs=f"EPSG:{CRS}", resampling=resampling, dst_nodata=np.nan)
    return out

cache = ROOT / "data/cop30.tif"
if not cache.exists():
    url = "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_N47_00_E106_00_DEM/Copernicus_DSM_COG_10_N47_00_E106_00_DEM.tif"
    with rasterio.open(url) as s:
        from rasterio.windows import from_bounds as wfb
        from rasterio.warp import transform_bounds
        bb = transform_bounds(CRS, s.crs, x0 - PAD - 200, y0 - PAD - 200, x1 + PAD + 200, y1 + PAD_N + 200)
        win = wfb(*bb, s.transform).round_offsets().round_lengths()
        a = s.read(1, window=win); prof = s.profile; prof.update(height=a.shape[0], width=a.shape[1], transform=s.window_transform(win), compress="deflate", driver="GTiff")
        prof.pop("blockxsize", None); prof.pop("blockysize", None); prof["tiled"] = False
        with rasterio.open(cache, "w", **prof) as d: d.write(a, 1)
dem = warp(cache, Resampling.cubic)
dem = ndi.gaussian_filter(dem, 2)
source = "Copernicus GLO-30 (30 м) — түр"
if DSM:
    with rasterio.open(DSM) as s:
        res = abs(s.transform.a); tg = s.tags(); fine = res <= 2.0
        if fine: d1 = s.read(1).astype(np.float32); T1 = s.transform; d1[(d1 == s.nodata) | ~np.isfinite(d1)] = np.nan
    if fine:
        # Газрын гадарга (DTM) — Progressive Morphological Filter (Zhang 2003): цонхыг томруулан «нээх» үйлдлээр барилга, гэр, хашаа, машин, модыг хасна.
        # Бүртгэлтэй барилга, гэрийн суурийг урьдчилан хасаж, хамгийн ойрын газраар нөхнө. ТААМАГЛАЛ: цонх ≤ 35 м, өндрийн босго ≤ 2.5 м.
        fp = list(rd("buildings").geometry.buffer(1.5)) + list(rd("gers").geometry.buffer(3.5))   # гэр ≈ 6 м голчтой, давхаргад төв цэгээр
        bm = features.rasterize(((g, 1) for g in fp), out_shape=d1.shape, transform=T1, fill=0, dtype="uint8").astype(bool)
        bad = bm | ~np.isfinite(d1)
        idx = ndi.distance_transform_edt(bad, return_distances=False, return_indices=True)
        surf = d1[tuple(idx)]; non = bad.copy(); prev = 1
        for wk in (3, 5, 9, 15, 23, 35):
            op = ndi.grey_opening(surf, size=(wk, wk))
            non |= (surf - op) > min(0.3 * (wk - prev) * res + 0.3, 2.5)
            surf = op; prev = wk
        nodata1 = ~np.isfinite(d1)
        gnd = np.where(non, np.nan, d1)
        def to5(src, rs):
            out = np.full((H, W), np.nan, np.float32)
            reproject(src, out, src_transform=T1, src_crs=f"EPSG:{CRS}", src_nodata=np.nan, dst_transform=T, dst_crs=f"EPSG:{CRS}", dst_nodata=np.nan, resampling=rs)
            return out
        g = to5(gnd, Resampling.average)                      # 5 м нүд бүрд зөвхөн газрын цэгүүдийн дундаж
        ok = np.isfinite(to5(np.where(nodata1, np.nan, 1.0).astype(np.float32), Resampling.average))
        idx = ndi.distance_transform_edt(~np.isfinite(g), return_distances=False, return_indices=True)
        g = np.where(ok, g[tuple(idx)], np.nan)               # барилган доорх нүдийг хамгийн ойрын газраар
        print(f"газрын цэг {100 - non[~nodata1].mean() * 100:.0f}% (1 м нүдээр)")
        name = tg.get("src", Path(DSM).stem); r0 = tg.get("src_res")
        source = f"DSM {name} ({float(r0):.2f} м)" if r0 else f"DSM {name} ({res:.2f} м)"
        source += " → газрын гадарга 5 м (PMF шүүлтүүр) талбайд + Copernicus GLO-30 гадна"
    else:
        g = warp(DSM, Resampling.bilinear); ok = np.isfinite(g)
        source = f"DEM {Path(DSM).stem} ({res:.1f} м) талбайд + Copernicus GLO-30 гадна"
    sm = lambda a, s_: ndi.gaussian_filter(np.where(ok, a, 0), s_) / np.maximum(ndi.gaussian_filter(ok.astype(np.float32), s_), 1e-6)
    g = sm(g, 1.2)
    off = np.nanmedian((g - dem)[ok])                     # өндрийн суурийн зөрүү (EGM2008 ↔ Copernicus)
    wgt = np.clip(ndi.distance_transform_edt(ok) * RES / 60, 0, 1)   # захаас дотогш 60 м жигд шилжилт
    dem = np.where(ok, wgt * (g - off) + (1 - wgt) * dem, dem)
    print(f"DSM − Copernicus суурийн зөрүү {off:+.1f} м · DSM хамрах нүд {ok.mean() * 100:.0f}%")

with rasterio.open(ROOT / "data/dtm_5m.tif", "w", driver="GTiff", height=H, width=W, count=1, dtype="float32", crs=f"EPSG:{CRS}", transform=T, compress="deflate") as d:
    d.write(dem.astype(np.float32), 1)      # шинжилгээнд ашигласан газрын гадарга (шалгах, GIS-д ашиглахад)

# ── налуу (Horn) ──
# төлөвлөлтийн масштабын налуу: ~20 м цонхоор тэгшитгэсэн гадаргаас (хашааны дэнж, замын хажуугийн шороон далан зэрэг жижиг хэлбэрийг тооцохгүй)
gy, gx = np.gradient(ndi.gaussian_filter(dem, 2) if DSM else dem, RES)
slope = np.hypot(gx, gy) * 100
with rasterio.open(ROOT / "data/slope_5m.tif", "w", driver="GTiff", height=H, width=W, count=1, dtype="float32", crs=f"EPSG:{CRS}", transform=T, compress="deflate") as d:
    d.write(slope.astype(np.float32), 1)    # 05_scenarios: блок/барилга бүрийн налуу

# ── хонхор дүүргэлт (Priority-Flood) + D8 ──
filled = dem.copy(); seen = np.zeros(dem.shape, bool); hq = []
for i in range(H):
    for j in (0, W - 1): heapq.heappush(hq, (float(filled[i, j]), i, j)); seen[i, j] = True
for j in range(W):
    for i in (0, H - 1):
        if not seen[i, j]: heapq.heappush(hq, (float(filled[i, j]), i, j)); seen[i, j] = True
NB = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
while hq:
    z, i, j = heapq.heappop(hq)
    for di, dj in NB:
        a, b = i + di, j + dj
        if 0 <= a < H and 0 <= b < W and not seen[a, b]:
            seen[a, b] = True
            if filled[a, b] <= z: filled[a, b] = z + 1e-3
            heapq.heappush(hq, (float(filled[a, b]), a, b))
order = np.argsort(filled, axis=None)[::-1]
acc = np.ones(H * W, np.float64); rcv = np.full(H * W, -1, np.int64)
ff = filled.ravel(); dist = [1.414, 1, 1.414, 1, 1, 1.414, 1, 1.414]
for idx in order:
    i, j = divmod(int(idx), W); best, bd = -1, 0.0
    for (di, dj), dd in zip(NB, dist):
        a, b = i + di, j + dj
        if 0 <= a < H and 0 <= b < W:
            d = (ff[idx] - ff[a * W + b]) / dd
            if d > bd: bd, best = d, a * W + b
    rcv[idx] = best
    if best >= 0: acc[best] += acc[idx]
acc_ha = (acc * RES * RES / 1e4).reshape(H, W)

# ── суваг (үерийн зам) → шугам ──
ch = acc_ha >= HZ["floodAccumHa"]
lines = []
r2 = rcv.reshape(H, W)
for i, j in zip(*np.where(ch)):
    t = r2[i, j]
    if t >= 0:
        a, b = divmod(int(t), W)
        if ch[a, b]:
            p1 = T * (j + 0.5, i + 0.5); p2 = T * (b + 0.5, a + 0.5)
            lines.append((LineString([p1, p2]), float(acc_ha[i, j])))
gl = gpd.GeoDataFrame({"acc_ha": [l[1] for l in lines]}, geometry=[l[0] for l in lines], crs=CRS)
gl["cls"] = np.where(gl.acc_ha >= 50, 3, np.where(gl.acc_ha >= 10, 2, 1))
flow = gl.dissolve("cls", aggfunc={"acc_ha": "max"}).reset_index()
flow["geometry"] = flow.geometry.map(lambda g: linemerge(g) if g.geom_type == "MultiLineString" else g).simplify(RES * 0.7)
flow = flow[flow.intersects(B.buffer(150))].clip(B.buffer(150))
wr(flow, "flow")
# үерийн замын зурвас: хуримтлал их байх тусам өргөн
zone = unary_union([r.geometry.buffer(HZ["floodBufferM"] * (1 if r.cls == 1 else 1.5 if r.cls == 2 else 2.2)) for r in gl.itertuples() if r.geometry.intersects(B.buffer(60))])
fz = gpd.GeoDataFrame({"kind": ["flood"]}, geometry=[zone.simplify(2).intersection(B)], crs=CRS)
# эгц налуу полигон
steep = ndi.binary_opening(slope >= HZ["steepPct"], iterations=1)
lab, n = ndi.label(steep)
if n: steep = np.isin(lab, 1 + np.flatnonzero(ndi.sum(steep, lab, range(1, n + 1)) * RES * RES >= 1000))   # 0.1 га-аас жижиг толбыг хасна
sp = [shape(g) for g, v in features.shapes(steep.astype(np.uint8), mask=steep, transform=T) if v == 1]
sz = unary_union(sp).buffer(RES).buffer(-RES).simplify(3).intersection(B) if sp else None
hz = gpd.GeoDataFrame({"kind": ["flood", "steep"]}, geometry=[fz.geometry.iloc[0], sz], crs=CRS)
hz = hz[~hz.geometry.isna() & ~hz.is_empty]
wr(hz, "hazard")

# ── хэсэг бүрийн дундаж ──
blocks = rd("blocks")
sl, fl, st, el = [], [], [], []
for g in blocks.geometry:
    m = features.geometry_mask([g], (H, W), T, invert=True, all_touched=True)
    sl.append(float(np.nanmean(slope[m]))); st.append(float((slope[m] >= HZ["steepPct"]).mean() * 100)); el.append(float(np.nanmean(dem[m])))
    fl.append(g.intersection(zone).area / g.area * 100)
tb = blocks[["blk"]].copy(); tb["slope"] = np.round(sl, 2); tb["steep_pct"] = np.round(st, 1); tb["flood"] = np.round(fl, 1); tb["elev"] = np.round(el, 1)
tb.to_csv(ROOT / "data/terrain_blocks.csv", index=False)

# ── DSM байвал барилгын өндөр → давхар ──
# ── вэбийн растер давхарга (налуу) + тойм ──
from PIL import Image
r0, c0 = ~T * (x0, y1); r1, c1 = ~T * (x1, y0)
j0, i0, j1, i1 = int(r0), int(c0), int(np.ceil(r1)), int(np.ceil(c1))
s = slope[i0:i1, j0:j1]
m = features.geometry_mask([B], (H, W), T, invert=True)[i0:i1, j0:j1]
BR = [0, 3, 8, 15, 25, 1e9]; COL = [(46, 125, 50), (139, 195, 74), (253, 216, 53), (245, 124, 0), (183, 28, 28)]
rgba = np.zeros(s.shape + (4,), np.uint8)
for k in range(5):
    q = (s >= BR[k]) & (s < BR[k + 1]) & m
    rgba[q] = (*COL[k], 200)
WEB.mkdir(parents=True, exist_ok=True)
Image.fromarray(rgba, "RGBA").resize((rgba.shape[1] * 4, rgba.shape[0] * 4), Image.NEAREST).save(WEB / "slope.png")
ext = gpd.GeoSeries([__import__("shapely").geometry.box(*(T * (j0, i1)), *(T * (j1, i0)))], crs=CRS).to_crs(4326).total_bounds
inb = features.geometry_mask([B], (H, W), T, invert=True)
meta = {"source": source, "res": RES, "slopeExtent": [float(v) for v in ext], "slopeBreaks": BR[:5],
        "slopeShare": [round(float(((slope >= BR[k]) & (slope < BR[k + 1]) & inb).sum() / inb.sum() * 100), 1) for k in range(5)],
        "elevMin": round(float(np.nanmin(dem[inb])), 1), "elevMax": round(float(np.nanmax(dem[inb])), 1),
        "slopeMean": round(float(np.nanmean(slope[inb])), 1), "floodAreaHa": round(zone.intersection(B).area / 1e4, 2),
        "steepAreaHa": round((sz.area if sz is not None else 0) / 1e4, 2), "maxAccHa": round(float(gl[gl.intersects(B)].acc_ha.max()), 1), "hasDsm": bool(DSM)}
(ROOT / "data/terrain_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf8")
print(json.dumps(meta, ensure_ascii=False))
