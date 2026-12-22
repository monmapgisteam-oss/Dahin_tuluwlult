"""Street and cadastral analysis units, EPSG:32648. No rectangular subdivision."""
from collections import defaultdict
import numpy as np
import geopandas as gpd
import shapely as sh
from common import P, CRS

TYPES = {"ger":"ger","amin":"ger","apt":"apt","public":"public","infra":"public",
         "commercial":"mixed","industrial":"mixed"}
USES = {"apt":"apt","mixedres":"apt","edu":"public","public":"public","health":"public",
        "house":"ger","industrial":"mixed","commercial":"mixed"}


def polygons(g):
    if g.is_empty:
        return
    if g.geom_type == 'Polygon':
        yield g
    elif hasattr(g, 'geoms'):
        for piece in g.geoms:
            yield from polygons(piece)


def streets(boundary, roads):
    """Keep the existing mapped street corridors. Do not subdivide by size."""
    widths = P["roadWidth"]
    paths = roads[roads.hw.isin(widths)]
    strip = sh.union_all([r.geometry.buffer(widths[r.hw]/2, cap_style="flat") for r in paths.itertuples()] +
                         [r.geometry.buffer(widths[r.hw]/2) for r in paths.itertuples()
                          if r.hw in ("trunk", "primary", "secondary", "tertiary")])
    parts = [k for p in polygons(boundary.difference(strip)) if p.area > 50
             for k in polygons(p.buffer(-1.5).buffer(1.5)) if k.area > 50]
    # Attach small islands to the neighbour sharing the longest road edge.
    near = widths["residential"] + 2
    main = [p for p in parts if p.area >= P["blockMinM2"]]
    for q in sorted(parts,key=lambda q:-q.area):
        if not 300 < q.area < P["blockMinM2"]: continue
        links = [(q.buffer(near).intersection(t.boundary).length,i)
                 for i,t in enumerate(main) if q.distance(t)<near]
        if not links: continue
        _,i = max(links)
        r = widths["residential"]/2+1.5
        joined = main[i].union(q).buffer(r).buffer(-r).intersection(boundary)
        if joined.geom_type=="Polygon": main[i]=joined
    return main


def clusters(parcels, buildings, gers):
    """Dissolve adjacent like uses. Only bridge narrow alleys inside a land-use group."""
    groups = defaultdict(list)
    for r in parcels.itertuples():
        groups[TYPES.get(r.grp, "mixed")].append(r.geometry)
    # If a use is not covered by cadastre use its actual building footprint.
    for r in buildings[buildings.pid.isna()].itertuples():
        if r.ug in USES:
            groups[USES[r.ug]].append(r.geometry)
    for pt in gers[gers.pid.isna()].geometry:
        groups["ger"].append(pt.buffer(2.8))
    result = []
    for typ in ("public","apt","mixed","ger"):
        shapes = groups[typ]
        if not shapes: continue
        base = sh.union_all(shapes, grid_size=.01)
        link = sh.buffer(sh.buffer(base, 4, join_style="mitre"), -4, join_style="mitre")
        # Fill narrow cadastral gaps without taking parcels of another use.
        other = sh.union_all([g for k, group in groups.items() if k != typ for g in group], grid_size=.01)
        land = sh.union_all([base, link.difference(other)], grid_size=.01)
        result.extend((typ, piece) for piece in polygons(land) if piece.area > 5)
    return result


def subdivide(zone, uses, lanes, built, protected):
    """Split only on internal roads and real use edges. Absorb narrow unassigned strips."""
    pieces = []
    remain = zone
    # Only keep substantial interiors away from mapped lots and structures.
    # A 12 m opening removes narrow gaps around buildings and along roads.
    interior = zone.difference(protected).buffer(-12).buffer(12)
    for p in polygons(interior):
        if p.area >= P["pieceMinM2"]:
            site = sh.intersection(remain,p,grid_size=.01)
            pieces.extend(("reserve",g) for g in polygons(site))
            remain = sh.difference(remain,p,grid_size=.01).buffer(0)
    for typ, shape in uses:
        if not shape.intersects(remain): continue
        cut = sh.intersection(remain, shape, grid_size=.01)
        pieces.extend((typ, p) for p in polygons(cut))
        remain = sh.difference(remain, shape, grid_size=.01).buffer(0)
    pieces.extend(("open", p) for p in polygons(remain))
    # Service roads are dividers only when they form complete boundaries.
    # The parts that run through buildings or registered lots are trimmed upstream.
    cells = []
    for typ, geom in pieces:
        if geom.area > P["pieceMinM2"] and lanes.intersects(geom):
            line = sh.union_all([geom.boundary, lanes.intersection(geom.buffer(.1))], grid_size=.01)
            faces = sh.get_parts(sh.polygonize(sh.get_parts(line)))
            split = [f for f in faces if geom.covers(f.representative_point())]
            if len(split)>1 and abs(sum(f.area for f in split) - geom.area) < 1:
                cells.extend((typ, f) for f in split)
                continue
        cells.append((typ, geom))

    # Each face gets one owner. Prefer merges across the longest common boundary.
    # A building straddling a candidate edge takes precedence over use differences.
    geoms = [p for _,p in cells]
    tree = sh.STRtree(geoms)
    adjacent = [defaultdict(float) for p in geoms]
    for i,j in zip(*tree.query(geoms, predicate="intersects")):
        if i >= j or "reserve" in (cells[i][0],cells[j][0]): continue
        common = sh.intersection(geoms[i].boundary, geoms[j].boundary, grid_size=.01)
        if common.length <= 0: continue
        adjacent[i][j] = adjacent[j][i] = common.length
    members = {i: [i] for i in range(len(cells))}
    parent = list(range(len(cells)))
    types = [t for t,_ in cells]
    sizes = [p.area for p in geoms]

    def merge(i,j):
        if i==j or j not in adjacent[i]: return
        for k, length in list(adjacent[i].items()):
            adjacent[k].pop(i,None)
            if k!=j:
                adjacent[j][k] += length
                adjacent[k][j] += length
        sizes[j] += sizes[i]
        for m in members[i]: parent[m] = j
        members[j].extend(members.pop(i))
        adjacent[i].clear()

    for building in built:
        ids = tree.query(building,predicate="intersects")
        if len(ids)<2: continue
        weights = defaultdict(float)
        for i in ids: weights[parent[i]] += geoms[i].intersection(building).area
        j=max(weights,key=weights.get)
        for i in weights:
            if weights[i]>1 and i!=j and min(sizes[i],sizes[j]) < P["pieceMinM2"]:
                if sizes[i] < sizes[j]: merge(i,j)
                else: merge(j,i); j=i

    # Keep sizeable open courtyards as one connected site. Long thin fragments
    # between adjoining lots belong to the neighbouring use, not a vacant site.
    def fragment(i):
        if types[i]=="open":
            if sizes[i] < P["pieceMinM2"]: return True
            return sh.union_all([geoms[j] for j in members[i]],grid_size=.01).buffer(-12).area < 500
        return sizes[i] < P["blockMinM2"]

    for i in sorted(list(members), key=lambda k:sizes[k]):
        if i not in members or not adjacent[i] or not fragment(i): continue
        def rank(j):
            weight = 2.5 if types[j]==types[i] and types[i]!="open" else 1.
            if types[j]=="open": weight *= .45
            return weight * adjacent[i][j]
        merge(i,max(adjacent[i],key=rank))
    # Route each internal boundary around linked footprints, keeping the street
    # corridor fixed. Assign a crossing building to its largest intersection.
    regions = {i:sh.union_all([geoms[j] for j in ids],grid_size=.01) for i,ids in members.items()}
    for building in polygons(sh.union_all(built.to_numpy(),grid_size=.01)):
        ids=[i for i,region in regions.items() if region.intersects(building)]
        if len(ids)<2: continue
        j=max(ids,key=lambda i:regions[i].intersection(building).area)
        for i in ids:
            if i==j: continue
            patch=sh.intersection(regions[i],building,grid_size=.01).buffer(0)
            if patch.area < .01: continue
            regions[i]=sh.difference(regions[i],patch,grid_size=.01)
            regions[j]=sh.union(regions[j],patch,grid_size=.01)
    for i,region in regions.items():
        for part in polygons(region):
            if part.area > 0: yield (types[i], part)


def make_blocks(boundary, roads, parcels, buildings, gers):
    land = clusters(parcels,buildings,gers)
    lanes = roads[roads.hw=="service"].clip(boundary).union_all()
    protect = sh.union_all([*parcels.geometry,*buildings.geometry], grid_size=.01)
    lanes = lanes.difference(protect.buffer(-.2))
    excluded = protect.buffer(.05).union(buildings.geometry.buffer(4).union_all()).union(gers.geometry.buffer(4).union_all())
    pieces = []
    for i, base in enumerate(streets(boundary, roads)):
        zone = sh.set_precision(base,.01)
        cover = [(t,g) for t,g in land if g.intersects(zone)]
        built = buildings[buildings.intersects(zone)].geometry
        parts = list(subdivide(zone,cover,lanes,built,excluded))
        major = [(t,p) for t,p in parts if p.area>=P["blockMinM2"]]
        rest = [(t,p) for t,p in parts if p.area<P["blockMinM2"]]
        if not major: major=[("open",zone)]; rest=[]
        # Small isolated buildings in open grounds remain part of a built unit
        # within this street block, even if a separated polygon is needed.
        for t,p in sorted(rest,key=lambda v:-v[1].area):
            occupied = built.intersects(p).any() or gers.within(p).any()
            choices=[k for k,(label,_) in enumerate(major) if not occupied or label!="reserve"]
            if not choices: choices=list(range(len(major)))
            def proximity(k):
                other = major[k][1]
                return (p.distance(other),-p.boundary.intersection(other.boundary).length)
            k=min(choices,key=proximity)
            label, other=major[k]
            major[k]=(label,sh.union(other,p,grid_size=.01))
        pieces.extend((i,typ,piece) for typ,piece in major)
    blocks = gpd.GeoDataFrame(pieces, columns=["street_id","land_hint","geometry"],crs=CRS)
    # Centroid columns are for short display names only. They never cut a polygon.
    blocks["col"] = ((blocks.centroid.x-boundary.bounds[0])//300).astype(int)
    blocks["north"] = blocks.centroid.y
    blocks = blocks.sort_values(["col","north"], ascending=[True,False]).reset_index(drop=True)
    blocks["name"] = [f"{chr(65+c)}-{n+1:02d}" for c,n in zip(blocks.col,blocks.groupby("col").cumcount())]
    # Resolve centimetre snapping residuals in full precision. Never count
    # an overlap twice or include fragments beyond the project boundary.
    shapes = sh.set_precision(blocks.geometry.to_numpy(),0)
    index = sh.STRtree(shapes)
    clean = []
    for i,g in enumerate(shapes):
        geom = g.intersection(boundary)
        for j in sorted(index.query(g, predicate="intersects")):
            if j>=i: break
            if geom.intersection(clean[j]).area > 1e-8:
                geom = geom.difference(clean[j])
        clean.append(sh.union_all(list(polygons(geom))))
    blocks.geometry = clean
    blocks["blk"] = np.arange(1,len(blocks)+1)
    blocks["area"] = blocks.area
    assert blocks.is_valid.all() and abs(blocks.area.sum()-blocks.union_all().area) < .0001
    assert blocks.union_all().difference(boundary).area < .0001
    return blocks[["blk","name","street_id","land_hint","area","geometry"]]


def assign(frame,blocks,point=False):
    """Count each asset once, by largest overlap or point. Handle road-edge objects."""
    idx=sh.STRtree(blocks.geometry)
    result=[]
    for geom in frame.geometry:
        hits=idx.query(geom,predicate="intersects")
        if len(hits)==0:
            k=idx.nearest(geom)
            if geom.distance(blocks.geometry.iloc[k])>40:
                raise ValueError("Object more than 40 m outside analysis area")
        elif point: k=min(hits)
        else: k=max(hits,key=lambda j:(geom.intersection(blocks.geometry.iloc[j]).area,-j))
        result.append(int(blocks.blk.iloc[k]))
    return np.array(result)
