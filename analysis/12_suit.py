"""12 · Тохиромжийн үнэлгээний торууд (DSM-ээс) + үерийн шийдэгчийн оролт.
Бөөрөлжүүт төслийн «тохиромжийн загвар» (шалгуур бүр raster, жинлэсэн нийлбэр)-ийн зарчмаар.
  А. web/public/flood/  — WebGL гүехэн усны шийдэгчийн оролт (EPSG:3857): газрын гадарга (DSM-ээс гаргасан DTM),
     барилга (DSM-ийн өндөртэй саад), газрын бүрхэвч. Үерийн гүнийг вэбапп (lib/flood) тооцно.
  Б. web/public/suit/   — шалгуурын түүхий тор (шийдэгчийн нүдтэй давхцах, төслийн хилийн хүрээнд):
     налуу %, газар шороо м, нарны тусгал %, салхины нөмөр °, харагдац %, өндөржилт м + хил, хэсгийн дугаар.
ТААМАГЛАЛ бүгд docstring/README-д. 03_terrain-ийн дараа ажиллуулна."""
import gzip, json, math, shutil
import numpy as np, rasterio, geopandas as gpd
from rasterio import features
from rasterio.transform import from_origin
from scipy import ndimage as ndi
from pyproj import Transformer
from common import ROOT, rd, CRS

FINE = 3.0            # шийдэгчийн нарийн нүд, Mercator м (≈ 2 м газар дээр)
F = 2                 # шийдэгчийн нүд = F × нарийн нүд (≈ 4 м) — тохиромжийн тор үүнтэй давхцана
FLOOD, SUIT = ROOT / "web/public/flood", ROOT / "web/public/suit"
FLOOD.mkdir(parents=True, exist_ok=True); SUIT.mkdir(parents=True, exist_ok=True)

with rasterio.open(ROOT / "data/dtm_5m.tif") as s: dtm = s.read(1).astype(np.float64); T5 = s.transform; b5 = s.bounds
with rasterio.open(ROOT / "data/slope_5m.tif") as s: slope = s.read(1).astype(np.float64)
H5, W5 = dtm.shape; RES = T5.a
B = rd("boundary"); bgeom = B.geometry.union_all()
to_m = Transformer.from_crs(CRS, 3857, always_xy=True); to_u = Transformer.from_crs(3857, CRS, always_xy=True)

def sample(a, mx, my, order=1):
    """Mercator цэгүүд → 5 м UTM торын утга (bilinear)"""
    ux, uy = to_u.transform(mx, my)
    return ndi.map_coordinates(a, [(T5.f - uy) / RES - 0.5, (ux - T5.c) / RES - 0.5], order=order, mode="nearest")

# ───────── шалгуурын тооцоо (5 м UTM тор) ─────────
zs = ndi.gaussian_filter(dtm, 2)                       # төлөвлөлтийн масштабын гадарга (03_terrain-ийн налуутай ижил тэгшитгэл)
rr, cc = np.mgrid[0:H5, 0:W5]
def horizon(az, reach, z=zs):
    """az зүгт (хойноос цагийн зүүний дагуу, °) reach м доторх тэнгэрийн хаяаны хамгийн их өнцөг, °"""
    sx, sy = math.sin(math.radians(az)), math.cos(math.radians(az)); out = np.full(z.shape, -90.0)
    d = RES
    while d <= reach:
        r2 = np.clip(np.rint(rr - sy * d / RES).astype(int), 0, H5 - 1); c2 = np.clip(np.rint(cc + sx * d / RES).astype(int), 0, W5 - 1)
        np.maximum(out, np.degrees(np.arctan2(z[r2, c2] - z, d)), out=out)
        d += RES if d < 100 else 2 * RES if d < 300 else 5 * RES
    return out

# 1) газар шороо: 40 м талбайг хэвтээ тэгшлэх дундаж гүн ≈ 0.8 × стандарт хазайлт
k = int(round(40 / RES)); m1 = ndi.uniform_filter(dtm, k); earth = 0.8 * np.sqrt(np.maximum(ndi.uniform_filter(dtm * dtm, k) - m1 * m1, 0))
# 2) нарны тусгал: өвлийн туйлын өдөр (12-р сарын 21) налуу гадаргад тусах шууд цацраг / хэвтээ сүүдэргүй гадаргынх, %
lat = math.radians(47.93); dec = math.radians(-23.44)
zy, zx = np.gradient(zs, RES); zy = -zy                 # мөр урагш өснө → хойд зүгийн уламжлал
nrm = np.sqrt(zx * zx + zy * zy + 1); num = np.zeros_like(zs); den = 0.0
for hh in np.arange(-4.0, 4.01, 0.5):                   # нарны жинхэнэ цаг (үд = 0)
    ha = math.radians(15 * hh); sel = math.asin(math.sin(lat) * math.sin(dec) + math.cos(lat) * math.cos(dec) * math.cos(ha))
    if sel <= math.radians(2): continue
    az = math.degrees(math.atan2(-math.sin(ha) * math.cos(dec), math.cos(lat) * math.sin(dec) - math.sin(lat) * math.cos(dec) * math.cos(ha))) % 360
    sv = (math.sin(math.radians(az)) * math.cos(sel), math.cos(math.radians(az)) * math.cos(sel), math.sin(sel))
    lit = horizon(az, 600) < math.degrees(sel)          # уулын сүүдэр
    num += np.clip((-zx * sv[0] - zy * sv[1] + sv[2]) / nrm, 0, None) * lit; den += math.sin(sel)
sun = 100 * num / den
# 3) салхины нөмөр: өвлийн зонхилох салхи баруун хойноос (ТААМАГЛАЛ: 292.5°, 315°, 337.5°) — 500 м доторх хаяаны өнцгийн дундаж
shelter = np.mean([horizon(a, 500) for a in (292.5, 315, 337.5)], axis=0)
# 4) харагдац: 16 зүгээс 600 м дотор хаяаны өнцөг ≤ 2° байх зүгийн хувь
view = 100 * np.mean([horizon(a, 600) <= 2.0 for a in np.arange(0, 360, 22.5)], axis=0)
# 5) өндөржилт: талбайн хамгийн нам цэгээс дээш, м (усан хангамжийн даралт, зам, шугамын өртөг)
inb = features.rasterize([(bgeom, 1)], out_shape=dtm.shape, transform=T5, fill=0, dtype="uint8").astype(bool)
elev = dtm - float(dtm[inb].min())

# ───────── шийдэгчийн тор (EPSG:3857) ─────────
xs, ys = to_m.transform([b5.left, b5.right, b5.left, b5.right], [b5.bottom, b5.bottom, b5.top, b5.top])
C = FINE * F
x0 = math.ceil(max(xs[0], xs[2]) / C) * C; x1 = math.floor(min(xs[1], xs[3]) / C) * C      # UTM хүрээнд бүрэн багтах тэгш өнцөгт
y0 = math.ceil(max(ys[0], ys[1]) / C) * C; y1 = math.floor(min(ys[2], ys[3]) / C) * C
W, H = int(round((x1 - x0) / FINE)), int(round((y1 - y0) / FINE)); dW, dH = W // F, H // F
mxc = x0 + (np.arange(dW) + .5) * C; myc = y1 - (np.arange(dH) + .5) * C
MX, MY = np.meshgrid(mxc, myc)
dem = sample(dtm, MX.ravel(), MY.ravel()).reshape(dH, dW).astype("<f4")
Tf = from_origin(x0, y1, FINE, FINE)
bld = rd("buildings"); ctx = rd("ctx_buildings")
hb = np.where(bld.h_dsm.fillna(0) > 2, bld.h_dsm.fillna(0), bld.floors.fillna(1) * 3.2)
shapes = [(g, int(min(255, max(3, round(h))))) for g, h in zip(bld.to_crs(3857).geometry, hb)] + [(g, int(min(255, max(3, round(h))))) for g, h in zip(ctx.to_crs(3857).geometry, ctx.h.fillna(3))]
bldr = features.rasterize(shapes, out_shape=(H, W), transform=Tf, fill=0, dtype="uint8")
# газрын бүрхэвч (ESA WorldCover код): ТААМАГЛАЛ — зам, барилга = 50 «барилгажсан»; бусад = 60 «ил хөрс» (гэр хорооллын нягтарсан хөрс)
roads = rd("roads").to_crs(3857); wid = roads.cls.map({"arterial": 9, "collector": 6}).fillna(3.5) / math.cos(lat)
lc = features.rasterize([(g, 50) for g in roads.geometry.buffer(wid)], out_shape=(H, W), transform=Tf, fill=60, dtype="uint8"); lc[bldr > 0] = 50
gz = lambda a: gzip.compress(a.tobytes(), 6)
(FLOOD / "dem.f32").write_bytes(dem.tobytes()); (FLOOD / "lc.u8.gz").write_bytes(gz(lc)); (FLOOD / "bld.u8.gz").write_bytes(gz(bldr)); (FLOOD / "riv.u8.gz").write_bytes(gz(np.zeros((H, W), "uint8")))
gscale = math.cos(lat)
json.dump({"crs": "EPSG:3857", "x0": x0, "y1": y1, "res": FINE, "W": W, "H": H, "demF": F, "demW": dW, "demH": dH, "groundScale": gscale, "factor": F,
           "sources": {"dem": "DSM UB2026_0423 → газрын гадарга 5 м (PMF) + гадна талд Copernicus GLO-30", "buildings": f"бүртгэлтэй {len(bld)} + DSM-ээс илрүүлсэн {len(ctx)} барилга, өндөр DSM-ээс",
                       "landcover": "ТААМАГЛАЛ: зам, барилга = барилгажсан; бусад = ил хөрс", "rivers": "none"}}, open(FLOOD / "meta.json", "w", encoding="utf8"), ensure_ascii=False, indent=1)
src_rain = ROOT.parent / "Booroljuut/web/public/flood/data/design_rain.json"
if src_rain.exists(): shutil.copyfile(src_rain, FLOOD / "design_rain.json")

# ───────── тохиромжийн тор: шийдэгчийн нүдтэй давхцах, хилийн хүрээ ─────────
bm = B.to_crs(3857).geometry.union_all(); bx0, by0, bx1, by1 = bm.bounds
i0 = max(0, int((bx0 - x0) / C) - 2); j0 = max(0, int((y1 - by1) / C) - 2); i1 = min(dW, int((bx1 - x0) / C) + 3); j1 = min(dH, int((y1 - by0) / C) + 3)
nx, ny = i1 - i0, j1 - j0; Ts = from_origin(x0 + i0 * C, y1 - j0 * C, C, C)
mask = features.rasterize([(bm, 1)], out_shape=(ny, nx), transform=Ts, fill=0, dtype="uint8")
units = rd("blocks").to_crs(3857)      # хэсгийн хил (blk) — 04_indicators-оос өмнө ажиллана; ur = features.rasterize([(g, int(b)) for g, b in zip(units.geometry, units.blk)], out_shape=(ny, nx), transform=Ts, fill=0, dtype="uint16")
sx, sy = MX[j0:j1, i0:i1].ravel(), MY[j0:j1, i0:i1].ravel()
raw = {"slope": slope, "earth": earth, "sun": sun, "shelter": shelter, "view": view, "elev": elev}
stats = {}
for kname, a in raw.items():
    v = sample(a, sx, sy).reshape(ny, nx).astype("<f4"); v[mask == 0] = np.nan
    (SUIT / f"{kname}.f32").write_bytes(v.tobytes())
    q = np.nanpercentile(v, [2, 25, 50, 75, 98]); stats[kname] = [round(float(x), 2) for x in q]
(SUIT / "mask.u8").write_bytes(mask.tobytes()); (SUIT / "units.u16").write_bytes(ur.astype("<u2").tobytes())
json.dump({"crs": "EPSG:3857", "x0": x0 + i0 * C, "y1": y1 - j0 * C, "cell": C, "cellGround": round(C * gscale, 3), "nx": nx, "ny": ny, "i0": i0, "j0": j0,
           "areaHa": round(float(mask.sum()) * (C * gscale) ** 2 / 1e4, 1), "stats": stats, "rasters": list(raw)}, open(SUIT / "meta.json", "w", encoding="utf8"), ensure_ascii=False, indent=1)
print(f"шийдэгч: {W}×{H} нарийн нүд ({FINE} м Merc), шийдэгчийн нүд {dW}×{dH} = {dW * dH / 1e6:.2f} сая, {C * gscale:.2f} м; барилгатай нүд {(bldr > 0).mean() * 100:.1f}%")
print(f"тохиромжийн тор: {nx}×{ny}, хил дотор {mask.sum()} нүд = {mask.sum() * (C * gscale) ** 2 / 1e4:.1f} га")
for kname, q in stats.items(): print(f"  {kname:8s} P2/25/50/75/98 = {q}")
