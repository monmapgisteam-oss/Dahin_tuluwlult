"""05_scenarios-ийн дараа. Блокийг дэнжлэн тэгшлэхэд ухах, дүүргэх хэмжээ.

Блок бүрийг тухайн загварын блокийн хэмжээтэй (params.json → scenario.<загвар>.blockW × blockH) дэнжид хувааж,
дэнж бүрийг ухалт = дүүргэлт байх өөрийн түвшинд тэгшилнэ (05_scenarios.py барилгыг мөн энэ хэмжээгээр хэсэглэж байрлуулдаг).
Бүхэл блокийг нэг түвшинд тэгшилбэл налуу газарт бодит бус их хэмжээ гарна."""
import json
import math

import numpy as np
import rasterio
import shapely

from shapely.affinity import rotate

from common import ROOT, CRS, P, rd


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
    return pad, float(area.sum()), float(diff.clip(min=0).sum()), float(-diff.clip(max=0).sum())


def terraces(lot, width, depth):
    """Блокийн урт тэнхлэгийн дагуу width × depth орчим хэмжээтэй дэнжүүд."""
    r = list(lot.minimum_rotated_rectangle.exterior.coords)
    a, b = max(((r[i], r[i + 1]) for i in range(4)), key=lambda e: math.dist(*e))
    angle, origin = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0])), lot.centroid
    flat = rotate(lot, -angle, origin=origin)
    x0, y0, x1, y1 = flat.bounds
    nx, ny = max(1, round((x1 - x0) / width)), max(1, round((y1 - y0) / depth))
    if nx * ny == 1:
        return [lot]
    cells = [shapely.box(x0 + i * (x1 - x0) / nx, y0 + j * (y1 - y0) / ny, x0 + (i + 1) * (x1 - x0) / nx, y0 + (j + 1) * (y1 - y0) / ny)
             for i in range(nx) for j in range(ny)]
    parts = [rotate(c.intersection(flat), angle, origin=origin) for c in cells]
    return [p for p in parts if p.area > 0.5]


def grade(lot, scen, heights, transform):
    size = P["scenario"][scen]
    pads = [balance(part, heights, transform) for part in terraces(lot, size["blockW"], size["blockH"])]
    if any(p is None for p in pads):
        return None
    area = sum(p[1] for p in pads)
    return dict(level=round(sum(p[0] * p[1] for p in pads) / area, 2), cut=round(sum(p[2] for p in pads), 2),
                fill=round(sum(p[3] for p in pads), 2), pads=len(pads))


def main():
    features = rd("plan_features")   # A, B хоёр талбайн бүх блок
    lots = features[features.kind == "lot"]
    assert lots.lot.is_unique
    with rasterio.open(ROOT / "data/dtm_5m.tif") as src:
        assert src.crs.to_epsg() == CRS and src.transform.is_rectilinear
        heights = src.read(1, masked=True).filled(np.nan)
        output = {int(l.lot): grade(l.geometry, l.scen, heights, src.transform) for l in lots.itertuples()}
    filename = ROOT / "web/src/config/planGrading.json"
    filename.write_text(json.dumps(output, separators=(",", ":"), allow_nan=False), encoding="utf8")
    done = [r for r in output.values() if r is not None]
    print(f"DTM {len(done)}/{len(output)} блок · дэнж {sum(r['pads'] for r in done)} · ухалт {sum(r['cut'] for r in done) / lots.area.sum():.2f} м³/м²")


if __name__ == "__main__":
    main()
