"""05_scenarios-ийн дараа. Нэг блокийг нэг түвшинд тэгшлэхэд ухах, дүүргэх хэмжээ."""
import json

import numpy as np
import rasterio
import shapely

from common import ROOT, CRS, rd


def balance(lot, heights, transform):
    """Нүдний төвийн өндөр, талбарт орсон жинхэнэ м²-аар жигнэсэн тэнцвэрийн түвшин."""
    x0, y0, x1, y1 = lot.bounds
    c0, r0 = ~transform * (x0, y1)
    c1, r1 = ~transform * (x1, y0)
    cols = np.arange(max(0, int(c0)), min(heights.shape[1], int(c1) + 1))
    rows = np.arange(max(0, int(r0)), min(heights.shape[0], int(r1) + 1))
    x, y = np.meshgrid(cols, rows)
    z = heights[y, x].ravel().astype(float)
    left, top = transform * (x.ravel(), y.ravel())
    cell = shapely.box(left, top + transform.e, left + transform.a, top)
    area = shapely.area(shapely.intersection(cell, lot))
    valid = np.isfinite(z) & (area > 0)
    z, area = z[valid], area[valid]
    if area.sum() < 0.999 * lot.area:
        return None
    pad = np.average(z, weights=area)
    diff = (z - pad) * area
    return dict(level=round(pad, 2), cut=round(float(diff.clip(min=0).sum()), 2),
                fill=round(float(-diff.clip(max=0).sum()), 2))


def main():
    features = rd("plan_features")   # A, B хоёр талбайн бүх блок
    lots = features[features.kind == "lot"]
    assert lots.lot.is_unique
    with rasterio.open(ROOT / "data/dtm_5m.tif") as src:
        assert src.crs.to_epsg() == CRS and src.transform.is_rectilinear
        heights = src.read(1, masked=True).filled(np.nan)
        output = {int(l.lot): balance(l.geometry, heights, src.transform) for l in lots.itertuples()}
    filename = ROOT / "web/src/config/planGrading.json"
    filename.write_text(json.dumps(output, separators=(",", ":"), allow_nan=False), encoding="utf8")
    print(f"DTM {sum(r is not None for r in output.values())}/{len(output)} блок")


if __name__ == "__main__":
    main()
