"""Build only the current UBHub traffic network, leaving every planned case intact.

Run python analysis/ubhub_traffic.py. Pass --cache <directory> to reuse raw
ArcGIS pages. Distances in the graph are local ground metres until export.
Adapted from Selbe tools/het2-centerline.mjs (Voronoi medial axis).
"""
import argparse
from collections import Counter
import json
import math
from pathlib import Path

import numpy as np
from pyproj import Transformer
import requests
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import Voronoi
import shapely as sh
from shapely.ops import substring

WEB = Path(__file__).resolve().parents[1] / "web"
CONFIG = json.loads((WEB / "src/config/ubhub.json").read_text(encoding="utf8"))
PARAMS = json.loads((WEB / "src/config/params.json").read_text(encoding="utf8"))
BBOX = [CONFIG["frame"][k] for k in ("xmin", "ymin", "xmax", "ymax")]
ORIGIN = np.array(BBOX[:2])
UPM = math.cosh((BBOX[1] + BBOX[3]) / (2 * 6378137))
FRAME = sh.box(0, 0, *((BBOX[2:] - ORIGIN) / UPM))
# Road_all_VT: asphalt and service surfaces. Exclude sidewalks, markings and islands.
PAVEMENT = {25, 47, 55, 74, 99}


def features(index, cache):
    path = cache / f"{index}.json" if cache else None
    if path and path.exists():
        return json.loads(path.read_text(encoding="utf8"))
    result = []
    while True:
        response = requests.get(f"{CONFIG['service']}/{index}/query", params={
            "f": "json", "geometry": ",".join(map(str, BBOX)), "inSR": 3857, "outSR": 3857,
            "geometryType": "esriGeometryEnvelope", "spatialRel": "esriSpatialRelIntersects",
            "outFields": "objectid,layercode" if index == 1 else "objectid",
            "returnGeometry": "true", "resultOffset": len(result), "orderByFields": "objectid",
        }, timeout=60)
        response.raise_for_status()
        page = response.json()
        if "error" in page or not page.get("features"):
            raise ValueError(f"UBHub layer {index}: {page.get('error', 'empty response')}")
        result.extend(page["features"])
        if not page.get("exceededTransferLimit"):
            break
    if path:
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(json.dumps(result), encoding="utf8")
    return result


def pavement(cache):
    polygons = []
    access = []
    # Keep a margin during skeletonization so the crop creates true entry points.
    margin = FRAME.buffer(40)
    for index in (1, 2):
        for f in features(index, cache):
            if index == 1 and f["attributes"]["layercode"] not in PAVEMENT:
                continue
            rings = [(np.asarray(r)[:, :2] - ORIGIN) / UPM for r in f["geometry"]["rings"]]
            shape = sh.build_area(sh.MultiLineString(rings))
            clipped = shape.intersection(margin)
            polygons.append(clipped)
            if index == 1 and f["attributes"]["layercode"] == 55:
                access.append(clipped)
    # Adjacent UBHub tiles leave sub-metre seams across the main carriageway.
    # Close these before checking clearance as well as before skeletonizing.
    surface = sh.union_all(polygons, grid_size=.01).buffer(.32).buffer(-.32)
    return surface, sh.union_all(access, grid_size=.01)


def lines(segments):
    return list(sh.get_parts(sh.line_merge(sh.multilinestrings(segments))))


def centre_lines(surface):
    # Sample the full perimeter including holes. Discard ridges created by
    # neighbouring samples on the same curb, rather than on opposite sides.
    s = surface.simplify(.18)
    rings = sh.get_rings(sh.get_parts(s))
    rings = rings[sh.length(rings) > 5]
    perimeter = sh.length(rings)
    counts = np.ceil(perimeter / 1.5).astype(int)
    ring = np.repeat(np.arange(len(rings)), counts)
    along = (np.arange(len(ring)) - (np.cumsum(counts) - counts)[ring]) * (perimeter / counts)[ring]
    samples = sh.get_coordinates(sh.line_interpolate_point(rings[ring], along))
    v = Voronoi(samples)
    i, j = v.ridge_points.T
    diff = np.abs(along[i] - along[j])
    gap = np.minimum(diff, perimeter[ring[i]] - diff)
    ab = np.asarray(v.ridge_vertices)
    keep = (np.min(ab, axis=1) >= 0) & ((ring[i] != ring[j]) | (gap >= 28))
    ends = v.vertices[ab[keep]]
    mid = ends.mean(axis=1)
    sh.prepare(s)
    use = sh.contains_xy(s, mid[:, 0], mid[:, 1])
    use &= (np.linalg.norm(mid - samples[i[keep]], axis=1) >= 1.5)
    segments = sh.linestrings(ends[use])
    segments = sh.intersection(segments, FRAME)
    segments = sh.set_precision(segments, .01)
    return lines(segments[sh.length(segments) > 0])


def endpoints(line):
    return line.coords[0], line.coords[-1]


def prune(edges):
    # Remove short terminal branches in parking bays and at flared corners.
    # Never move a cropped road end off the frame to make an entrance.
    for _ in range(16):
        degree = Counter(p for edge in edges for p in endpoints(edge))
        keep = []
        for edge in edges:
            a, b = endpoints(edge)
            if a == b and edge.length < 30:
                continue
            if edge.length < 18 and any(degree[p] == 1 and sh.Point(p).distance(FRAME.boundary) > .03 for p in (a, b)):
                continue
            keep.append(edge)
        if len(keep) == len(edges):
            break
        edges = lines(keep)
    return edges


def connected(edges):
    keys = {}
    ends = np.array([[keys.setdefault(p, len(keys)) for p in endpoints(e)] for e in edges])
    graph = csr_matrix((np.ones(len(ends)), tuple(ends.T)), shape=(len(keys), len(keys)))
    _, labels = connected_components(graph, directed=False)
    comps = labels[ends[:, 0]]
    main = np.bincount(comps, weights=sh.length(edges)).argmax()
    return [e for e, k in zip(edges, comps) if k == main]


def merge_junctions(edges, surface):
    # Merge nearby forks only when their links stay on the road surface.
    # An unconstrained snap can cut across medians and corner lots.
    for _ in range(5):
        degree = Counter(p for e in edges for p in endpoints(e))
        moved = {}
        for e in sorted(edges, key=lambda l: l.length):
            if e.length > 11:
                break
            a, b = endpoints(e)
            if a == b or a in moved or b in moved or min(degree[a], degree[b]) < 3:
                continue
            moved[a] = moved[b] = e.interpolate(.5, normalized=True).coords[0]
        if not moved:
            break
        result = []
        for e in edges:
            a, b = endpoints(e)
            if a not in moved and b not in moved:
                result.append(e)
                continue
            aa, bb = moved.get(a, a), moved.get(b, b)
            if aa == bb and e.length < 22:
                continue
            coords = list(e.coords)
            # Preserve the approach where a straight shortcut leaves the surface.
            for head, end in [(True, aa), (False, bb)]:
                if not head:
                    coords.reverse()
                if end != coords[0]:
                    keep = 0
                    for n, pt in enumerate(coords[1:], 1):
                        if math.dist(end, pt) > 12 or not surface.covers(sh.LineString([end, pt])):
                            break
                        keep = n
                    coords = [end, *coords[keep:]]
                if not head:
                    coords.reverse()
            result.append(sh.LineString(coords))
        edges = prune(lines(result))
    return edges


def orient_junction(records):
    # Pavement has no travel directions. Model counter-clockwise circulation
    # at Sansar from the project road lines. Use map anchors, not edge IDs.
    for path in CONFIG["sansarOneWayPaths"]:
        for a, b in zip(path, path[1:]):
            matches = []
            for e in records:
                for reverse in (False, True):
                    first, last = (-1, 0) if reverse else (0, -1)
                    if max(math.dist(e["p"][first], a), math.dist(e["p"][last], b)) <= 5 * UPM:
                        matches.append((e, reverse))
            if len(matches) != 1:
                raise ValueError(f"Check the UBHub alignment at Sansar: {a} to {b}")
            link, reverse = matches[0]
            if reverse:
                link["p"].reverse()
                link["clearanceDm"].reverse()
            link["oneway"] = True


def export(edges, surface, access):
    data = json.loads((WEB / "public/data/dwellings.json").read_text(encoding="utf8"))
    dw = np.array([[r[data["cols"].index(k)] for k in ("lon", "lat", "pop")] for r in data["rows"]])
    x, y = Transformer.from_crs(4326, 3857, always_xy=True).transform(*dw[:, :2].T)
    homes = sh.points((np.column_stack([x, y]) - ORIGIN) / UPM)
    nearby = sh.STRtree(edges).nearest(homes)
    demand = np.bincount(nearby, weights=dw[:, 2] / PARAMS["pop"]["hhSize"], minlength=len(edges))
    degree = Counter(p for e in edges for p in endpoints(e))
    portals = []
    records = []
    # Sample cross-section away from the mouth of each junction. A low
    # percentile keeps the outer lanes within the narrow parts of the link.
    sizes = np.maximum(3, np.ceil(sh.length(edges) / 1.5).astype(int) + 1)
    indices = np.repeat(np.arange(len(edges)), sizes)
    dist = (np.arange(len(indices)) - (np.cumsum(sizes) - sizes)[indices]) / (sizes[indices] - 1)
    pts = sh.line_interpolate_point(np.array(edges)[indices], dist, normalized=True)
    coords, part = sh.get_coordinates(sh.get_parts(surface.boundary), return_index=True)
    pieces = sh.linestrings(np.stack([coords[:-1], coords[1:]], axis=1)[np.diff(part) == 0])
    curbs = sh.STRtree(pieces)
    radii = sh.distance(pts, pieces[curbs.nearest(pts)])
    # Treat the lighter UBHub surfaces (including parking forecourts) as
    # local access. Their width alone can look like a multi-lane arterial.
    sh.prepare(access)
    local = np.bincount(indices, weights=sh.covers(access, pts)) > sizes / 2
    classes = PARAMS["traffic"]["cls"]
    for e, h, is_local, widths in zip(edges, demand, local, np.split(radii * 2, np.cumsum(sizes)[:-1])):
        width = np.percentile(widths, 20)
        cls = 1 if width >= 17 else 2 if width >= 13 else 3 if width >= 7 else 4 if width >= 5 else 5
        if is_local:
            cls = max(cls, 4)
        lane = min(3.5, max(1.2, (width - .45) / (2 * classes[cls]["lanes"])))
        coords = np.round(sh.get_coordinates(e) * UPM + ORIGIN, 2).tolist()
        # Long two-lane links also carry through traffic at the north and
        # east crop edges. Avoid treating narrow parking stubs as entrances.
        through = (e.length >= 12 and width >= 7) or (e.length >= 100 and width >= 6)
        for pt, xy in zip(endpoints(e), (coords[0], coords[-1])):
            # At the eastern cut a slip road meets the arterial within the
            # final metre. Its sub-metre stub is removed by the graph cleanup.
            gap = sh.Point(pt).distance(FRAME.boundary)
            if through and ((degree[pt] == 1 and gap <= .03) or (width >= 17 and gap < 1)) and xy not in portals:
                portals.append(xy)
        records.append({"p": coords, "c": cls, "laneWidthM": round(lane, 2), "h": round(float(h), 2),
                        "clearanceDm": np.floor(widths * 5).astype(int).tolist()})
    if len(portals) < 2:
        raise ValueError("No connected through route across the UBHub frame")
    orient_junction(records)
    result = {"name": "now-ubhub", "upm": round(UPM, 6), "hh": round(float(demand.sum()), 1),
              "portals": portals, "edges": records}
    target = WEB / "public/traffic/plans/now-ubhub.json"
    target.write_text(json.dumps(result, separators=(",", ":")), encoding="utf8")
    print(f"{len(edges)} edges, {sum(sh.length(edges))/1000:.2f} km, {len(portals)} portals, {result['hh']} households")
    print("Road classes", Counter(r["c"] for r in records))


def build(cache):
    surface, access = pavement(cache)
    # A centreline must fit a typical car even along its narrowest segment.
    safe = surface.buffer(-.95)
    sh.prepare(safe)
    edges = prune(centre_lines(surface))
    edges = merge_junctions(edges, safe)
    edges = [e.simplify(.5) if safe.covers(e.simplify(.5)) else e for e in edges]
    edges = connected([e for e in edges if e.length >= 2 and safe.covers(e)])
    # Split loops here, before sampling the clearance profile. Otherwise
    # buildNetwork splits them and the vehicle position uses the wrong half.
    paths = []
    for e in edges:
        if math.dist(*endpoints(e)) <= 1:
            paths.extend([substring(e, 0, .5, normalized=True), substring(e, .5, 1, normalized=True)])
        else:
            paths.append(e)
    export(paths, surface, access)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path)
    build(parser.parse_args().cache)
