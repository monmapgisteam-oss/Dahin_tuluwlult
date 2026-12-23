"""Хувилбар, ээлж бүрийн алхах зай ба ногоон талбай. 05, 06, хувилбаруудын экспортын дараа ажиллуулна.

Сууцны дарааллыг вебийн эх файлаас авна. Веб нь үлдэх өрх, хүн ам, үйлчилгээний
радиусыг өөрөө сонгоно. Гаралт нь зай, талбайн нэгтгэл бөгөөд хувийн бүртгэл агуулахгүй.
"""
import argparse
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import shapely as sh
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
from shapely.ops import nearest_points


ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / "web/public/data"
OUT = ROOT / "web/public/benefits"
CRS = 32648


def layer(name):
    return gpd.read_file(ROOT / "data/work.gpkg", layer=name).to_crs(CRS)


def lines(g):
    return [p for p in sh.get_parts(g) if p.geom_type == "LineString" and p.length > 0.2]


def row_order(points, features):
    """Веб өөр дараалалтай файлыг андуурахгүй байхад зориулсан дарааллын хяналт."""
    check = 0
    for x, y in points:
        check = (31 * check + round(x * 1e6)) & 0xffffffff
        check = (31 * check + round(y * 1e6)) & 0xffffffff
    for f in features.itertuples():
        check = (31 * check + int(f.blk)) & 0xffffffff
        check = (31 * check + int(f.area)) & 0xffffffff
    return check


def plan_layer(name, source, columns):
    """Замын уулзвар, барилгын суурийг GeoJSON-д тоймлохоос өмнөх геометрээр бодно."""
    raw = layer(name)
    web = gpd.read_file(WEB / (source + ".geojson"), ignore_geometry=True)
    if "site" in web:   # вэбд A, B хоёр талбай; шинжилгээний давхарга A талбай, одоогийн гудамжгүй
        web = web[(web.site == "A") & (web.get("cls", "") != "existing")].reset_index(drop=True)
    if len(web) != len(raw) or any(not np.array_equal(raw[k], web[k]) for k in columns):
        raise ValueError(f"{name} and {source}.geojson differ. Run the plan export again.")
    return raw


def network(roads, core=None, streets=None, avoid=None):
    """Одоогийн сүлжээ эсвэл шинэ гудамжаар туслах замыг сольсон сүлжээг үүсгэнэ."""
    kept = roads.geometry.to_numpy().copy()
    if core is not None:
        remove = (roads.cls != "arterial").to_numpy() & sh.intersects(kept, core)
        kept[remove] = sh.difference(kept[remove], core)
    old = sh.union_all(kept)
    new = sh.union_all(streets.geometry.to_numpy()) if streets is not None else sh.MultiLineString()
    links = []
    # Шинэ гудамжны сул үзүүрийг 13_traffic.py шиг хамгийн ойр 30 м дотор холбоно.
    # Зөвхөн мухар төгсгөлийг авч уулзваруудаас хиймэл товчлол нэмэхгүй.
    edges = sh.get_parts(new)
    if len(edges):
        ends = np.concatenate([sh.get_point(edges, 0), sh.get_point(edges, -1)])
        _, first, counts = np.unique(sh.get_coordinates(ends).round(1), axis=0,
                                     return_index=True, return_counts=True)
        dead_ends = ends[first[counts == 1]]
    else:
        dead_ends = []
    for pt in dead_ends:
        if pt.geom_type == "Point" and 0 < pt.distance(old) <= 30:
            link = sh.LineString(nearest_points(pt, old))
            if avoid is None or not len(avoid.query(link, predicate="intersects")):
                links.append(link)
    graph = sh.union_all([old, new, *links])
    coords, chain = sh.get_coordinates(sh.segmentize(lines(graph), 8), return_index=True)
    xy, node = np.unique(coords.round(1), axis=0, return_inverse=True)
    node = node.ravel()
    ok = (chain[1:] == chain[:-1]) & (node[1:] != node[:-1])
    i, j = node[1:][ok], node[:-1][ok]
    length = np.linalg.norm(np.diff(coords, axis=0)[ok], axis=1)
    # Давхацсан ирмэгийн зайг давхар нэмж болохгүй.
    order = np.argsort(length)
    _, pos = np.unique((np.minimum(i, j) * len(xy) + np.maximum(i, j))[order], return_index=True)
    idx = order[pos]
    return cKDTree(xy), i[idx], j[idx], length[idx]


def distances(graph, facilities, destinations):
    """04_indicators.py-ийн олон эх үүсвэртэй Дейкстра. Тасарсан замын ойролцооллыг тэмдэглэнэ."""
    tree, i, j, length = graph
    dd, dn = tree.query(destinations)
    n = tree.n
    result = []
    flags = np.zeros(len(destinations), dtype=int)
    for k, src in enumerate(facilities):
        if not len(src):
            result.append(np.full(len(destinations), -1))
            continue
        sd, sn = tree.query(src)
        order = np.argsort(sd)
        _, first = np.unique(sn[order], return_index=True)
        nodes = order[first]
        matrix = csr_matrix((np.r_[length, length, sd[nodes] + .1],
                             (np.r_[i, j, np.full(len(nodes), n)], np.r_[j, i, sn[nodes]])),
                            shape=(n + 1, n + 1))
        d = dijkstra(matrix, indices=n)[dn] + dd
        direct = cKDTree(src).query(destinations)[0]
        approx = ~np.isfinite(d) | (d > direct * 3 + 50)
        flags[approx] |= 1 << k
        distance = np.where(np.isfinite(d), d, direct * 1.4)
        result.append(np.clip(distance, direct, direct * 3 + 50).round().astype(int))
    return np.column_stack([*result, flags]).tolist()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan", nargs="+", help="Зөвхөн сонгосон хувилбарууд")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    units, boundary = layer("units"), layer("boundary").union_all()
    zones = layer("scen_zones")
    roads, fac = layer("roads"), layer("facilities")
    green = layer("green").union_all().intersection(boundary)
    source = ("plans", "plan_streets") if (WEB / "plans.geojson").exists() else ("scen", "scen_streets")
    feats = plan_layer("scen_features", source[0], ["scen", "zone", "kind", "role", "lot", "blk", "phase", "area"])
    streets = plan_layer("scen_streets", source[1], ["scen", "zone", "cls", "blk", "phase"])
    # Хүн ам, давхрын нягтшил веб дээр өөрчлөгдөх тул зөвхөн зайг бичнэ.
    dw = json.loads((WEB / "dwellings.json").read_text(encoding="utf8"))
    points = np.array([r[:2] for r in dw["rows"]])
    dwellings = layer("dwellings")
    labels = [r[dw["cols"].index("blk")] for r in dw["rows"]]
    if (not np.array_equal(labels, dwellings.blk) or not np.array_equal(dwellings.did, np.arange(len(labels)) + 1)
            or not np.allclose(points, sh.get_coordinates(dwellings.to_crs(4326).geometry), atol=5.1e-7, rtol=0)):
        raise ValueError("Dwellings changed. Refresh dwellings.json before building the walking network.")
    if (not units.blk.is_unique or not dwellings.blk.isin(units.blk).all()
            or not feats.blk.isin(units.blk).all() or not streets.blk.isin(units.blk).all()):
        raise ValueError("Unmatched or duplicate analysis units in the access calculation.")
    old_homes = sh.get_coordinates(dwellings.geometry)
    buildings = layer("buildings")
    held = buildings.bid.isin(layer("keep_buildings").bid) | ~buildings.ug.isin(["house", "aux"])
    gers = layer("gers")
    phase_limits = {}
    for phase in (1, 2, 3):
        blocks = units[(units.redev == 1) & (units.phase <= phase)]
        limit = zones[zones.zone == "ger"].union_all().intersection(blocks.union_all().buffer(14))
        retained = buildings[held | ~buildings.blk.isin(blocks.blk)].geometry.buffer(2)
        ger_sites = gers[~gers.blk.isin(blocks.blk)].geometry.buffer(4)
        phase_limits[phase] = limit, np.concatenate([retained.to_numpy(), ger_sites.to_numpy()])
    by_type = {
        "bus": fac.ftype == "bus", "kinder": fac.ftype == "kinder",
        "school": fac.ftype == "school", "health": fac.ftype == "health",
        "schoolpub": (fac.ftype == "school") & (fac["sub"] == "төрийн"),
        "healthfam": (fac.ftype == "health") & (fac["sub"] == "өрхийн"),
    }
    sources = {k: sh.get_coordinates(fac[cond].geometry) for k, cond in by_type.items()}
    for plan in args.plan or feats.scen.unique():
        if plan not in feats.scen.values:
            raise ValueError(plan)
        for phase in (1, 2, 3):
            for vacant in (0, 1):
                def select(rows):
                    active = ((rows.zone == "ger") & (rows.phase <= phase)) | ((rows.zone == "vacant") & bool(vacant))
                    return rows[(rows.scen == plan) & active]

                f, st = select(feats), select(streets)
                bld = f[f.kind == "bld"]
                new_homes = sh.get_coordinates(bld[bld.role == "res"].geometry.centroid)
                pts = np.vstack((old_homes, new_homes))
                proposed = dict(sources)
                for kind in ("school", "kinder"):
                    new_fac = sh.get_coordinates(bld[bld.role == kind].geometry.centroid)
                    proposed[kind] = np.vstack((sources[kind], new_fac))
                    if kind == "school":
                        proposed["schoolpub"] = np.vstack((sources["schoolpub"], new_fac))
                active, protected = phase_limits[phase]
                if vacant:
                    active = active.union(zones[zones.zone == "vacant"].union_all())
                footprint = bld.geometry.make_valid().union_all()
                avoid = sh.STRtree(np.concatenate([protected, bld.geometry.buffer(2).to_numpy()]))
                graph = network(roads, active.buffer(-5), st, avoid)
                walks = distances(graph, proposed.values(), pts)
                # Ногоон талбайн давхцал, хадгалах гадарга, шинээр барилга суух газрыг нэг удаа тоолно.
                planned = f[f.kind == "green"].geometry.make_valid().union_all()
                after = green.difference(active).union(planned).difference(footprint).intersection(boundary)
                by_blk = {str(int(r.blk)): [round(r.geometry.intersection(g).area, 1) for g in (green, after)]
                          for r in units.itertuples()}
                result = dict(cols=list(proposed), dwellings=len(old_homes), order=row_order(points, f),
                              walks=walks, green=by_blk,
                              greenB=round(green.area, 1), greenA=round(after.area, 1))
                key = f"{plan}.{phase}.{vacant}"
                (OUT / f"{key}.json").write_text(json.dumps(result, separators=(",", ":")), encoding="utf8")
                print(key, len(walks), "green", result["greenA"], flush=True)


if __name__ == "__main__":
    main()
