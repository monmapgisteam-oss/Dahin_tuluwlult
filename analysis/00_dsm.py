"""00 · DSM-ийн дотоод хуулбар (нэг удаа).  Хэрэглээ:  python 00_dsm.py <DSM-ийн зам>
Өндөр нарийвчлалтай DSM (3 см, ~13 ГБ, сүлжээний хавтас)-ийг overview-оос нь 1 м болгон уншиж data/dsm_1m.tif-д хадгална.
Дараагийн алхмууд (02 барилгын өндөр/давхар, 03 газрын гадарга) зөвхөн энэ хуулбарыг ашиглана — эх файлыг өөрчлөхгүй."""
import sys
from pathlib import Path
import numpy as np, rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from common import *

src = sys.argv[1]; R1 = 1.0
with rasterio.open(src) as s:
    assert s.crs and s.crs.to_epsg() in (CRS, None) or "UTM zone 48N" in s.crs.to_wkt(), f"CRS таарахгүй: {s.crs}"
    res = abs(s.transform.a); bb = s.bounds; nd = s.nodata
    w1, h1 = int(round((bb.right - bb.left) / R1)), int(round((bb.top - bb.bottom) / R1))
    a = s.read(1, out_shape=(h1, w1), resampling=Resampling.average).astype(np.float32)
a[(a == nd) | (a <= 0) | ~np.isfinite(a)] = np.nan
B = rd("boundary").union_all().bounds if WORK.exists() else None
with rasterio.open(DSM1, "w", driver="GTiff", height=h1, width=w1, count=1, dtype="float32", crs=f"EPSG:{CRS}", transform=from_origin(bb.left, bb.top, R1, R1),
                   nodata=np.nan, compress="deflate", tiled=True) as d:
    d.write(a, 1); d.update_tags(src=Path(src).stem, src_res=f"{res:.3f}")
print(f"{Path(src).name}: {res:.2f} м → {DSM1.name} {w1}×{h1}, өндөр {np.nanmin(a):.0f}–{np.nanmax(a):.0f} м, хоосон {np.isnan(a).mean() * 100:.1f}%")
if B: print("төслийн хилийг бүрэн хамарсан:", bb.left <= B[0] and bb.bottom <= B[1] and bb.right >= B[2] and bb.top >= B[3])
