"""Fit a 3D house symbol to each stove candidate exported by 24_stoves.py.

Run with python analysis/26_stove_house_sites.py. Only the displayed building
and flue move to the fitted roof centre. Dwelling and air-model inputs stay put.
"""
import json
import math
from pathlib import Path

import numpy as np
import shapely as sh
from pyproj import Transformer
from shapely import affinity
from shapely.geometry import shape

WEB = Path(__file__).resolve().parents[1] / "web/public/data"
TO_MAP = Transformer.from_crs(4326, 3857, always_xy=True)
TO_GEO = Transformer.from_crs(3857, 4326, always_xy=True)


def read(name):
    return json.loads((WEB / name).read_bytes())


def main_body(poly):
    """Largest rectangular core, ignoring short projecting porches and wings."""
    x0, y0, x1, y1 = poly.bounds
    if poly.area >= .97 * (x1 - x0) * (y1 - y0):
        return (x0, y0, x1, y1)
    # A 15 cm grid absorbs small digitisation errors. For every possible lower
    # edge, search maximal runs of columns occupied up to the same height.
    nx = math.ceil((x1 - x0) / .15)
    ny = math.ceil((y1 - y0) / .15)
    dx, dy = (x1 - x0) / nx, (y1 - y0) / ny
    x = x0 + (np.arange(nx) + .5) * dx
    y = y0 + (np.arange(ny) + .5) * dy
    inside = sh.contains_xy(poly.buffer(.09), x, y[:, None])
    heights = np.zeros(nx + 1, dtype=int)
    best, rect = 0, None
    for row, occupied in enumerate(inside, start=1):
        heights[:-1] = (heights[:-1] + 1) * occupied
        stack = []
        for right, h in enumerate(heights.tolist()):
            left = right
            while stack and stack[-1][1] > h:
                left, height = stack.pop()
                a, b = (right - left) * dx, height * dy
                # Prefer a usable core to an impossibly narrow outbuilding.
                score = a * b * min(1, 2.5 * min(a, b) / max(a, b))
                if score > best:
                    best = score
                    rect = x0 + left * dx, y0 + (row - height) * dy, x0 + right * dx, y0 + row * dy
            if h and (not stack or stack[-1][1] < h):
                stack.append((left, h))
    if rect is None:
        raise ValueError("Empty footprint")
    return rect


def fit(poly, overlaps):
    # Use the map axes, not a UTM grid bearing. The major edge is glTF +X.
    edges = np.diff(np.asarray(poly.minimum_rotated_rectangle.exterior.coords), axis=0)
    major = max(edges, key=lambda e: e @ e)
    angle = math.degrees(math.atan2(major[1], major[0]))
    # Three source pairs have intersecting walls. Split model space between
    # their centres, leaving the original footprint and records unchanged.
    for x, y in overlaps:
        bisector = sh.box(-100, -100, math.hypot(x, y) / 2 - .1, 100)
        poly = poly.intersection(affinity.rotate(bisector, math.atan2(y, x), origin=(0, 0), use_radians=True))
    local = affinity.rotate(poly, -angle, origin=(0, 0))
    x0, y0, x1, y1 = main_body(local)
    box = affinity.rotate(sh.box(x0, y0, x1, y1), angle, origin=(0, 0))
    width, depth = x1 - x0, y1 - y0
    if width < depth:
        width, depth, angle = depth, width, angle + 90
    # Heading is clockwise from east for the long axis. Face the door south.
    heading = round(90 - (angle + 90) % 180, 2) % 360
    # A long narrow wing must not stretch the facade indefinitely. Leave a
    # 13 cm eave allowance on all sides to avoid clipping adjacent models.
    return box.centroid, round(min(width, depth * 3) - .26, 2), round(depth - .26, 2), heading


def main():
    buildings = read("buildings.geojson")["features"]
    occupied = sorted(f["properties"]["bid"] for f in buildings if f["properties"]["hh"])
    by_id = {f["properties"]["bid"]: f for f in buildings}
    dw, stoves = read("dwellings.json"), read("stoves.json")
    ids, indices = stoves["bid"], stoves["dw"]
    if not (len(ids) == len(set(ids)) == len(indices) == len(set(indices)) == stoves["stoves"]):
        raise ValueError("Duplicate or missing stove associations")
    footprints = [sh.transform(shape(by_id[bid]["geometry"]), TO_MAP.transform, interleaved=False)
                  for bid in ids]
    tree = sh.STRtree(footprints)
    result, coverage, spill, roofs = [], [], [], []
    for n, (bid, index) in enumerate(zip(ids, indices, strict=True)):
        f = by_id[bid]
        p = f["properties"]
        d = dict(zip(dw["cols"], dw["rows"][index], strict=True))
        if not (occupied[index] == bid and p["ug"] == d["kind"] == "house"
                and p["blk"] == d["blk"] and p["floors"] in (1, 2)):
            raise ValueError(f"Stale stove record for bid {bid}")
        footprint = footprints[n]
        cx, cy = TO_MAP.transform(d["lon"], d["lat"])
        scale = math.cos(math.radians(d["lat"]))
        if footprint.centroid.distance(sh.Point(cx, cy)) * scale > .25:
            raise ValueError(f"Misaligned dwelling for bid {bid}")
        local = affinity.scale(affinity.translate(footprint, -cx, -cy), scale, scale, origin=(0, 0))
        overlaps = []
        for j in tree.query(footprint):
            if j != n and footprint.intersection(footprints[j]).area * scale**2 > 1:
                other = footprints[j].centroid
                overlaps.append(((other.x-cx) * scale, (other.y-cy) * scale))
        centre, width, depth, heading = fit(local, overlaps)
        lon, lat = TO_GEO.transform(cx + centre.x / scale, cy + centre.y / scale)
        xy = [round(lon, 8), round(lat, 8)]
        if not footprint.contains(sh.Point(*TO_MAP.transform(*xy))):
            raise ValueError(f"Roof centre outside bid {bid}")
        if not width >= depth > 0:
            raise ValueError(f"Invalid dimensions for bid {bid}")
        roof = affinity.rotate(sh.box(-width/2, -depth/2, width/2, depth/2), -heading)
        roofs.append(affinity.translate(affinity.scale(roof, 1/scale, 1/scale, origin=(0, 0)),
                                       *TO_MAP.transform(*xy)))
        roof = affinity.translate(roof, centre.x, centre.y)
        overlap = local.intersection(roof).area
        coverage.append(overlap / local.area)
        spill.append(1 - overlap / roof.area)
        floors = int(p["floors"])
        variant = "abc"[(bid * 2654435761 % 2**32) % 3]
        result.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": xy},
                       "properties": {"bid": bid, "blk": p["blk"], "did": index + 1,
                                      "floors": floors, "width": width, "depth": depth,
                                      "heading": heading, "model": f"{floors}-{variant}"}})
    for i, j in sh.STRtree(roofs).query(roofs, predicate="intersects").T:
        if i < j:
            raise ValueError(f"Overlapping house models {ids[i]} and {ids[j]}")
    print(f"{len(result)} houses, median core coverage {np.median(coverage):.1%}, "
          f"maximum footprint spill {max(spill):.1%}")
    payload = {"type": "FeatureCollection", "features": result}
    (WEB / "stove_houses.geojson").write_text(
        json.dumps(payload, separators=(",", ":"), allow_nan=False), encoding="utf8")


if __name__ == "__main__":
    main()
