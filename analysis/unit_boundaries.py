"""Adjust internal analysis boundaries inside the existing road-delimited footprint.

Work in projected metres. Polygonize once so neighbours always exchange whole
faces and cannot leave gaps. This is a local search, not a cadastral survey.
"""
from collections import defaultdict

import numpy as np
import shapely as sh


def _components(nodes, adjacent):
    remaining = set(nodes)
    while remaining:
        root = remaining.pop()
        found, stack = {root}, [root]
        while stack:
            for v in adjacent[stack.pop()]:
                if v in remaining:
                    remaining.remove(v)
                    stack.append(v)
                    found.add(v)
        yield found


def _members(objects, points):
    """Return face memberships and the reverse lookup (overlaps allowed)."""
    groups = defaultdict(set)
    tags = [set() for _ in points]
    for i, obj in zip(*sh.STRtree(objects).query(points, predicate="within")):
        groups[int(obj)].add(int(i))
        tags[i].add(int(obj))
    return groups, tags


def refine(units, parcels, buildings, boundary, hazard, roads, min_size=3500, max_size=20000):
    units = units.sort_values("blk").reset_index(drop=True)
    source = units.geometry.to_numpy()
    domain = sh.union_all(source).intersection(boundary)
    # Preserve the 33 existing road-separated blocks, including the internal
    # street cutouts. The finer network can guide, but never enlarge, the domain.
    inner_roads = roads.loc[roads.hw.isin(["service", "residential", "living_street", "unclassified"])]
    lanes = inner_roads.geometry.intersection(domain).to_numpy()
    land = parcels.geometry.to_numpy()
    footprints = buildings.geometry.to_numpy()
    limits = hazard.geometry.to_numpy()
    lines = np.concatenate([sh.boundary(g) for g in (source, land, footprints, limits)] +
                           [np.array([boundary.boundary]), lanes])
    network = sh.union_all(lines)
    faces = sh.get_parts(sh.polygonize(sh.get_parts(network)))
    inside = sh.contains(domain, sh.point_on_surface(faces))
    faces = faces[inside]
    points = sh.point_on_surface(faces)
    areas = sh.area(faces)
    parcels_by_id, p = _members(land, points)
    buildings_by_id, b = _members(footprints, points)
    _, hz = _members(limits, points)
    _, owners = _members(source, points)
    tree = sh.STRtree(source)
    # For overlap patches choose a single owner deterministically.
    orig = [min(t) if t else int(tree.nearest(points[i])) for i, t in enumerate(owners)]
    owner = orig.copy()
    regions = [set() for _ in source]
    for i, k in enumerate(owner):
        regions[k].add(i)

    # Cost per metre of internal boundary. Cutting through a building is more
    # expensive than splitting a parcel. Prefer streets and land-use breaks.
    graph = [dict() for _ in faces]
    landuse = parcels.grp.to_numpy()
    pairs = sh.STRtree(faces).query(faces, predicate="intersects")
    left, right = pairs[:, pairs[0] < pairs[1]]
    edges = sh.intersection(faces[left], faces[right])
    lengths = sh.length(edges)
    lane_tree = sh.STRtree(lanes)
    for pos in np.flatnonzero(lengths > 0):
        i, j = int(left[pos]), int(right[pos])
        rate = 1.
        if p[i] != p[j]:
            rate = .6 if {landuse[v] for v in p[i]} != {landuse[v] for v in p[j]} else .85
        if hz[i] != hz[j]:
            rate *= .8
        if len(lane_tree.query(edges[pos].centroid, predicate="dwithin", distance=.5)):
            rate *= .5
        if p[i] & p[j]:
            rate += 5
        if b[i] & b[j]:
            rate += 40
        graph[i][j] = graph[j][i] = rate * lengths[pos]

    def area(ids):
        return sum(areas[v] for v in ids)

    # Reattach any isolated slivers left after dissolving the old overlaps.
    for k, nodes in enumerate(regions):
        pieces = sorted(_components(nodes, graph), key=area, reverse=True)
        for part in pieces[1:]:
            neighbours = defaultdict(float)
            for v in part:
                for w, weight in graph[v].items():
                    neighbours[owner[w]] += weight
            if not neighbours:
                raise ValueError("Disconnected analysis footprint")
            to = max(neighbours, key=neighbours.get)
            nodes.difference_update(part)
            regions[to].update(part)
            for v in part:
                owner[v] = to
    base = [area(r) for r in regions]
    # Reject long narrow detours. Keep P²/A below 50, or within 10% of the
    # initial ratio if the street network already forces a slender block.
    limits_pa = np.maximum(50., 1.1 * sh.length(source) ** 2 / sh.area(source))

    def lobes(polygon):
        # Two sizeable pieces after a one-metre inset indicate a pinch point.
        return sum(part.area > 10 for part in sh.get_parts(polygon.buffer(-1)))

    original_lobes = [lobes(poly) for poly in source]

    def elongated(k, ids):
        polygon = sh.coverage_union_all(faces[sorted(ids)])
        return (polygon.length ** 2 > limits_pa[k] * polygon.area
                or lobes(polygon) > max(1, original_lobes[k]))

    def attempt(patch, dest):
        moved = {i for i in patch if owner[i] != dest}
        donors = {owner[i] for i in moved}
        for donor in donors:
            parts = list(_components(regions[donor] - moved, graph))
            if not parts:
                return None
            keep = max(parts, key=area)
            if area(keep) < min(min_size, base[donor]) or area(v for v in keep if orig[v] == donor) < .6 * base[donor]:
                return None
            moved.update(regions[donor] - keep)
        if area(regions[dest]) + area(moved) > min(max_size, 1.45 * base[dest]):
            return None
        # The patch is edge-connected and intersects dest. Any islands
        # orphaned in donor regions meet the patch along a shared edge.
        diff = 0.
        for i in moved:
            diff += .025 * areas[i] * (int(dest != orig[i]) - int(owner[i] != orig[i]))
            for j, cost in graph[i].items():
                if j in moved:
                    if i < j and owner[i] != owner[j]:
                        diff -= cost
                else:
                    diff += cost * (int(dest != owner[j]) - int(owner[i] != owner[j]))
        if diff >= -.001 or elongated(dest, regions[dest] | moved):
            return None
        if any(elongated(k, regions[k] - moved) for k in donors):
            return None
        return diff, moved, dest

    # Whole cadastral lots first, then buildings, with a local cleanup pass.
    patches = []
    for groups in (parcels_by_id, buildings_by_id):
        chunks = [part for key in sorted(groups) for part in _components(groups[key], graph) if len(part) > 1]
        patches.extend(sorted(chunks, key=area, reverse=True))
    # Release the narrow gaps between lots to a neighbour if that shortens
    # the boundary. No single-face move may introduce a new parcel cut.
    free = [i for i in range(len(faces)) if not p[i] and not b[i]]
    for _ in range(5):
        changes = 0
        fringe = [{i} for i in free if any(owner[j] != owner[i] for j in graph[i])]
        for patch in patches + fringe:
            if len(patch) == 1:
                node = next(iter(patch))
                destinations = sorted({owner[j] for j in graph[node]} - {owner[node]})
            else:
                destinations = sorted({owner[i] for i in patch})
                if len(destinations) < 2:
                    continue
            best = None
            for dest in destinations:
                result = attempt(patch, dest)
                if result and result[0] < (best[0] if best else -.001):
                    best = result
            if best:
                _, moved, dest = best
                for i in moved:
                    regions[owner[i]].remove(i)
                    owner[i] = dest
                regions[dest].update(moved)
                changes += 1
        if not changes:
            break
    out = units[["blk", "name", "geometry"]].copy()
    out.geometry = [sh.coverage_union_all(faces[sorted(r)]) for r in regions]
    return out
