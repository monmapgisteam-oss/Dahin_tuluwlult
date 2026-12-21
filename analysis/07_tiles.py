"""07 · Ортофото → вэб tile (XYZ, WebP). web/public/tiles/{z}/{x}/{y}.webp
Эх зураг 3 см; вэбэд z0–z19 (z19 ≈ 0.2 м/пиксел) хангалттай.  Хэрэглээ: python 07_tiles.py [ZMAX=19] [ZMIN=0]"""
import math, pathlib, sys, numpy as np, rasterio
from rasterio.enums import Resampling
from rasterio.warp import reproject, transform_bounds
from rasterio.transform import from_bounds, Affine
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[1]
SRC = "D:/Dahin tolovlolt project/Ortho/Dahin_tuluwlult_ktms_shine.tif"
OUT = ROOT / "web/public/tiles"
ZMAX = int(sys.argv[1]) if len(sys.argv) > 1 else 19
ZMIN = int(sys.argv[2]) if len(sys.argv) > 2 else 0      # z0–13: тус бүр 1–2 жижиг хавтан — үүнгүй бол SceneView дээд түвшний хавтанг хайж 404 алдаа гаргана
R = 6378137.0; ORIGIN = math.pi * R

def tile_bounds(z, x, y):
    n = 2 ** z; s = 2 * ORIGIN / n
    return (-ORIGIN + x * s, ORIGIN - (y + 1) * s, -ORIGIN + (x + 1) * s, ORIGIN - y * s)

with rasterio.open(SRC) as src:
    wb = transform_bounds("EPSG:32648", "EPSG:3857", *src.bounds, densify_pts=21)
    lat = 47.927; cache = {}
    def source(dec):
        if dec not in cache:
            cache.clear()
            h, w = src.height // dec, src.width // dec
            arr = src.read(out_shape=(3, h, w), resampling=Resampling.average)
            tr = src.transform * Affine.scale(src.width / w, src.height / h)
            cache[dec] = (arr, tr)
        return cache[dec]
    total = 0
    for z in range(ZMAX, ZMIN - 1, -1):
        res = 156543.03392804097 * math.cos(math.radians(lat)) / 2 ** z
        dec = max(d for d in (2, 4, 8, 16, 32, 64) if 0.03 * d <= res * 1.05) if res >= 0.06 else 2
        arr, tr = source(dec)
        n = 2 ** z; s = 2 * ORIGIN / n
        x0, x1 = int((wb[0] + ORIGIN) / s), int((wb[2] + ORIGIN) / s)
        y0, y1 = int((ORIGIN - wb[3]) / s), int((ORIGIN - wb[1]) / s)
        cnt = 0
        for x in range(x0, x1 + 1):
            for y in range(y0, y1 + 1):
                b = tile_bounds(z, x, y)
                dst = np.zeros((3, 256, 256), np.uint8)
                reproject(arr, dst, src_transform=tr, src_crs="EPSG:32648", dst_transform=from_bounds(*b, 256, 256),
                          dst_crs="EPSG:3857", resampling=Resampling.bilinear if z >= 14 else Resampling.average, src_nodata=0, dst_nodata=0)
                mask = dst.max(0) > 0
                if not mask.any(): continue
                img = np.dstack([dst[0], dst[1], dst[2], (mask * 255).astype(np.uint8)])
                d = OUT / str(z) / str(x); d.mkdir(parents=True, exist_ok=True)
                im = Image.fromarray(img, "RGBA")
                if mask.all(): im = im.convert("RGB")
                im.save(d / f"{y}.webp", quality=78, method=4)
                cnt += 1
        total += cnt
        print(f"z{z}: dec {dec} res {res:.2f} м, {cnt} tile", flush=True)
    print("нийт", total)

# z0–6: талбай 1 пикселээс бага тул дээрх давталт хавтан үүсгэхгүй → тунгалаг хавтан тавина (SceneView эх хавтанг заавал асуудаг; байхгүй бол 404 алдаа)
blank = Image.new("RGBA", (256, 256), (0, 0, 0, 0)); cx, cy = (wb[0] + wb[2]) / 2, (wb[1] + wb[3]) / 2
for z in range(0, 7):
    s = 2 * ORIGIN / 2 ** z; d = OUT / str(z) / str(int((cx + ORIGIN) / s))
    if ZMIN <= z and not (d / f"{int((ORIGIN - cy) / s)}.webp").exists(): d.mkdir(parents=True, exist_ok=True); blank.save(d / f"{int((ORIGIN - cy) / s)}.webp", lossless=True)

# z7+: хүрээн доторх өгөгдөлгүй (хилийн захын) хавтанд тунгалаг хавтан тавина — эс бөгөөс газрын зураг 404 алдаа гаргана
import math
fill = 0
for z in range(max(7, ZMIN), ZMAX + 1):
    s = 2 * ORIGIN / 2 ** z
    for x in range(int((wb[0] + ORIGIN) / s), int((wb[2] + ORIGIN) / s) + 1):
        for y in range(int((ORIGIN - wb[3]) / s), int((ORIGIN - wb[1]) / s) + 1):
            f = OUT / str(z) / str(x) / f"{y}.webp"
            if not f.exists(): f.parent.mkdir(parents=True, exist_ok=True); blank.save(f, lossless=True); fill += 1
print("тунгалаг хавтан нэмсэн:", fill)
