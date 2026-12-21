"""08 · 3D гадарга (вэб).  Хэрэглээ:  python 08_surface.py [DSM-ийн эх зам]
SceneView-ийн газрыг DSM-ээр орлуулах өгөгдөл — Web Mercator торонд, вэб шууд (проекц тооцоолохгүй) уншина:
  web/public/surface/meta.json   торны тодорхойлолт
  base.bin   Float32  газрын гадарга (DTM, ~4 м)      — дэлхийн өндрийн загвартай захаар нь уусгана
  w.bin      Uint8    DSM-ийн жин 0–255 (хамрах хүрээний захаас дотогш 60 м-т 0→1)
  zone.bin   Uint8    хувилбарын бүс (доод 7 бит): 0 үгүй · 1–3 гэр хорооллын ээлж · 4 сул талбай (хувилбарт эндэх хуучин барилгыг «тэгшилнэ»); 128 = барилгын суурь
  n{L}/{cx}_{cy}.bin  Uint16  объектын өндөр nDSM = DSM − DTM, см; L = пирамидын түвшин (0 = 0.5 м нүд), 512×512 хэсгээр — хэрэгтэй үед татна
Эх зам өгвөл 0.5 м-ээр (overview) уншина; өгөөгүй бол data/dsm_1m.tif (1 м)."""
import sys, json, shutil
import numpy as np, pandas as pd, rasterio
from rasterio.warp import reproject, Resampling, transform_bounds
from rasterio.windows import from_bounds
from rasterio.transform import from_origin
from rasterio import features
from scipy import ndimage as ndi
from common import *

OUT = ROOT / "web/public/surface"; PADM = 320; HI = 0.75; LO = 6.0; MID = 1.5; CH = 512   # Web Mercator метр (47.9°-д газрын 0.5 / 4 / 1 м)
src = sys.argv[1] if len(sys.argv) > 1 else None
B = rd("boundary").union_all(); x0, y0, x1, y1 = B.buffer(PADM).bounds

# 1) DSM (UTM) — хүрээгээр
if src:
    with rasterio.open(src) as s:
        win = from_bounds(x0, y0, x1, y1, s.transform).round_offsets().round_lengths()
        wb = rasterio.windows.bounds(win, s.transform); f = max(1, int(round(0.5 / abs(s.transform.a))))
        hh, ww = int(win.height // f), int(win.width // f)
        d = s.read(1, window=win, out_shape=(hh, ww), resampling=Resampling.average, boundless=True, fill_value=0).astype(np.float32)
        d[(d == s.nodata) | (d <= 0) | ~np.isfinite(d)] = np.nan
        Tu = from_origin(wb[0], wb[3], (wb[2] - wb[0]) / ww, (wb[3] - wb[1]) / hh)
    print(f"DSM {abs(Tu.a):.2f} м {ww}×{hh}")
    with rasterio.open(DSM05, "w", driver="GTiff", height=hh, width=ww, count=1, dtype="float32", crs=f"EPSG:{CRS}", transform=Tu, nodata=np.nan, compress="deflate", tiled=True) as o: o.write(d, 1)
else:
    with rasterio.open(DSM05 if DSM05.exists() else DSM1) as s:
        win = from_bounds(x0, y0, x1, y1, s.transform).round_offsets().round_lengths()
        d = s.read(1, window=win, boundless=True, fill_value=np.nan); Tu = s.window_transform(win)

# 1б) Барилгын давхаргад байхгүй байгууламж (шинэ барилга, хилийн гаднах орчин) — DSM-ээс илрүүлнэ. ЗӨВХӨН 3D харагдацад; шинжилгээний тоонд орохгүй.
with rasterio.open(ROOT / "data/dtm_5m.tif") as s: dtm = s.read(1); Td = s.transform
dt = np.full(d.shape, np.nan, np.float32)
reproject(dtm, dt, src_transform=Td, src_crs=f"EPSG:{CRS}", dst_transform=Tu, dst_crs=f"EPSG:{CRS}", resampling=Resampling.bilinear, dst_nodata=np.nan)
nd = d - dt; pxu = abs(Tu.a)
bl = rd("buildings"); gr = rd("gers")
reg = features.rasterize([(g, 1) for g in bl.geometry.buffer(1.5)] + [(g, 1) for g in gr.geometry.buffer(4)], out_shape=d.shape, transform=Tu, fill=0, dtype="uint8").astype(bool)
mk = np.isfinite(nd) & (nd > 2.8) & ~reg
mk = ndi.binary_opening(mk, structure=np.ones((3, 3), bool), iterations=2)       # ≤ 1.5 м өргөн зүйл (хашаа, шон) арилна
lab, nl = ndi.label(mk); ar = ndi.sum(mk, lab, np.arange(1, nl + 1)) * pxu * pxu
ok_id = np.flatnonzero(ar >= 40) + 1; hmed = dict(zip(ok_id, ndi.median(nd, lab, ok_id)))
lab2 = np.where(np.isin(lab, ok_id), lab, 0).astype(np.int32)
from shapely.geometry import shape as _shape, Polygon
from shapely.ops import unary_union as _uu
parts = {}; raw = []
for gj_, v in features.shapes(lab2, mask=lab2 > 0, transform=Tu, connectivity=4): parts.setdefault(int(v), []).append(_shape(gj_))
ctx = []
for v, pp in parts.items():
    g = _uu(pp).buffer(0.25).simplify(0.8)
    if g.geom_type != "Polygon": g = max(getattr(g, "geoms", [g]), key=lambda q: q.area)
    rc = g.minimum_rotated_rectangle; rr = g.area / max(rc.area, 1e-6)
    if g.area < 40 or (rr < 0.5 and not (g.area >= 150 and hmed[v] >= 6)): continue   # жижиг, жигд бус хэлбэр (мод, овоолго) → DSM гадаргад хэвээр; том, өндөр цогцолборыг авна
    raw.append(_uu(pp))
    ctx.append(dict(h=round(float(hmed[v]), 1), fp=round(g.area, 1), rect=round(rr, 2), geometry=rc if rr >= 0.84 else Polygon(g.exterior)))
ctx = gpd.GeoDataFrame(ctx, crs=CRS); ctx["cid"] = np.arange(1, len(ctx) + 1); ctx["inside"] = ctx.representative_point().within(B)
wr(ctx, "ctx_buildings")
if (GIS / "dahin_tuluwlult.gpkg").exists(): ctx.to_file(GIS / "dahin_tuluwlult.gpkg", layer="buildings_detected", driver="GPKG")   # ШАЛГАХ: барилгын давхаргад байхгүй байгууламж
print(f"давхаргад байхгүй байгууламж {len(ctx)} (хил дотор {int(ctx.inside.sum())}, {ctx[ctx.inside].fp.sum() / 1e4:.2f} га)")

# 2) Web Mercator тор
mb = transform_bounds(CRS, 3857, x0, y0, x1, y1)
mx0, my1 = np.floor(mb[0] / LO) * LO, np.ceil(mb[3] / LO) * LO
nx, ny = int(np.ceil((mb[2] - mx0) / LO)), int(np.ceil((my1 - mb[1]) / LO))
def grid(px): k = int(round(LO / px)); return nx * k, ny * k, from_origin(mx0, my1, px, px)
def warp(a, T_src, px, rs):
    w, h, T = grid(px); o = np.full((h, w), np.nan, np.float32)
    reproject(a, o, src_transform=T_src, src_crs=f"EPSG:{CRS}", src_nodata=np.nan, dst_transform=T, dst_crs="EPSG:3857", dst_nodata=np.nan, resampling=rs)
    return o
base = warp(dtm, Td, LO, Resampling.cubic)
hi = warp(d, Tu, HI, Resampling.bilinear)
whi, hhi, Thi = grid(HI)
# DTM-ийг өндөр нягтралын торонд (bilinear) — вэб дээрх тооцоотой ижил байхаар энд мөн адил интерполяц
k = int(round(LO / HI))
yy = (np.arange(hhi) + 0.5) / k - 0.5; xx = (np.arange(whi) + 0.5) / k - 0.5
bfill = np.where(np.isfinite(base), base, np.nanmedian(base))
b_hi = ndi.map_coordinates(bfill, np.meshgrid(yy, xx, indexing="ij"), order=1, mode="nearest").astype(np.float32)
valid = np.isfinite(hi)
n = np.where(valid, hi - b_hi, 0)
n = np.clip(n, -3, 250)                       # сөрөг (ухсан нүх, суваг) бага зэрэг үлдээнэ
q = np.round((n + 3) * 100).astype(np.uint16)  # см, +3 м шилжүүлэлттэй
# 3) жин: хүчинтэй хэсгийн захаас дотогш 60 м
vlo = ndi.zoom(valid.astype(np.float32), 1 / k, order=1) > 0.999
vlo &= np.isfinite(base)
dist = ndi.distance_transform_edt(np.pad(vlo, 1))[1:-1, 1:-1] * LO * np.cos(np.radians(47.93))
w = np.clip((dist - 8) / 60, 0, 1)
# 4) хувилбарын бүс
wm, hm, Tm = grid(MID)
Z = rd("scen_zones").to_crs(3857); u = rd("units")[["blk", "phase", "geometry"]]
zj = gpd.sjoin(gpd.GeoDataFrame({"i": range(len(Z))}, geometry=rd("scen_zones").representative_point(), crs=CRS), u, how="left"); zj = zj[~zj.index.duplicated()]
F = rd("scen_features"); F = F[F.kind.isin(["lot", "bld", "green"])]
# ээлжийг нэгж (хэсэг)-ээр: бүсийг хэсгүүдээр огтолж тус бүрд ээлжийн код өгнө
uz = gpd.overlay(rd("scen_zones")[["zone", "geometry"]], u[u.phase > 0] if (u.phase > 0).any() else u, how="intersection", keep_geom_type=True)
shp = [(g, int(p) if z == "ger" else 4) for g, p, z in zip(uz.to_crs(3857).geometry, uz.phase.fillna(1).clip(1, 3), uz.zone)]
shp = [(g, 4) for g in Z[Z.zone == "vacant"].geometry] + [s for s in shp if s[1] != 4]
zone = features.rasterize(shp, out_shape=(hm, wm), transform=Tm, fill=0, dtype="uint8")
# 128-р бит: 3D загвартай барилгын суурь (+1.2 м) — загвар харагдах үед DSM-ийн «овгор»-ыг тэгшилнэ
# өндөр барилгын DSM-ийн захын «хормой» өргөн тул илүү зайтай; илрүүлсэн байгууламжид түүхий хэлбэрийг нь мөн хамруулна
_fp = pd.concat([bl.geometry.buffer(np.where(bl.h_dsm.fillna(0) >= 9, 2.4, 1.3)), ctx.geometry.buffer(np.where(ctx.h >= 9, 2.4, 1.3)), gpd.GeoSeries(raw, crs=CRS).buffer(1.6)])
fpm = features.rasterize(((g, 1) for g in gpd.GeoSeries(_fp, crs=CRS).to_crs(3857)), out_shape=(hm, wm), transform=Tm, fill=0, dtype="uint8")
# өндөр барилгын (≥ 9 м) орчмын 6 м доторх DSM-ийн үлдэгдэл «хормой» (суурь ба DSM-ийн зөрүүнээс) — мөн тэгшилнэ
_tall = [g.buffer(6) for g in pd.concat([bl.geometry[bl.h_dsm.fillna(0) >= 9], ctx.geometry[ctx.h >= 9]])]
if _tall:
    sk = (features.rasterize(((g, 1) for g in _tall), out_shape=d.shape, transform=Tu, fill=0, dtype="uint8") > 0) & np.isfinite(nd) & (nd > 5)
    fpm = np.maximum(fpm, (np.nan_to_num(warp(sk.astype(np.float32), Tu, MID, Resampling.max)) > 0.5).astype(np.uint8))
zone = (zone | (fpm * 128)).astype(np.uint8)

if OUT.exists(): shutil.rmtree(OUT)
OUT.mkdir(parents=True)
base32 = np.where(np.isfinite(base), base, -9999).astype("<f4"); base32.tofile(OUT / "base.bin")
(w * 255).round().astype(np.uint8).tofile(OUT / "w.bin"); zone.tofile(OUT / "zone.bin")
# пирамид: түвшин L-ийн нүд = HI·2^L (дундажлан багасгана) — алсаас харахад нягт тор шаардлагагүй, мөн гялбаа (aliasing) үүсэхгүй
levels = []; nf = np.where(valid, n, 0).astype(np.float32); L = 0
while True:
    hL, wL = nf.shape; (OUT / f"n{L}").mkdir(); keys = []
    qL = np.round((nf + 3) * 100).astype(np.uint16)
    for cy in range(0, hL, CH):
        for cx in range(0, wL, CH):
            blk = qL[cy:cy + CH, cx:cx + CH]
            if blk.shape != (CH, CH): blk = np.pad(blk, ((0, CH - blk.shape[0]), (0, CH - blk.shape[1])), constant_values=300)
            if (blk == 300).all(): continue
            blk.astype("<u2").tofile(OUT / f"n{L}/{cx // CH}_{cy // CH}.bin"); keys.append(f"{cx // CH}_{cy // CH}")
    levels.append({"w": wL, "h": hL, "px": HI * 2 ** L, "chunks": keys})
    if max(hL, wL) <= CH: break
    nf = nf[:hL // 2 * 2, :wL // 2 * 2].reshape(hL // 2, 2, wL // 2, 2).mean(axis=(1, 3)); L += 1
meta = {"x0": float(mx0), "y1": float(my1), "lo": LO, "nx": nx, "ny": ny, "mid": MID, "chunk": CH, "nOffset": 3, "nScale": 0.01, "levels": levels,
        "ext": [float(mx0), float(my1 - ny * LO), float(mx0 + nx * LO), float(my1)], "src": json.loads((ROOT / "data/terrain_meta.json").read_text(encoding="utf8"))["source"]}
(OUT / "meta.json").write_text(json.dumps(meta), encoding="utf8")
cnt = sum(len(l["chunks"]) for l in levels)
sz = sum(p.stat().st_size for p in OUT.rglob("*")) / 1e6
print(f"суурь {nx}×{ny} · өндөр нягтрал {whi}×{hhi} ({len(levels)} түвшин, {cnt} хэсэг) · бүсийн нүд {int(((zone & 127) > 0).sum())} · {sz:.0f} МБ · nDSM 99% {np.percentile(n[valid], 99):.1f} м, max {n.max():.0f} м")
