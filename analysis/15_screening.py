"""Build the object index from work.gpkg. Run after 06_export and 12_suit.
No owner fields, external parcel numbers, or addresses leave the processing step.
"""
import json
import numpy as np
import shapely as s
from common import ROOT, WEB, rd
from retention import retained_parcels


def contact(left, right, same=False):
    i, j = s.STRtree(right).query(left, predicate="intersects")
    if same:
        i, j = i[i != j], j[i != j]
    mask = s.area(s.intersection(left[i], right[j])) > 1
    return i[mask], j[mask]


def write(data, dest):
    dest.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf8")


def main():
    p, b, g, k, dw = map(rd, ("parcels", "buildings", "gers", "keep_buildings", "dwellings"))
    boundary = rd("boundary").geometry.union_all()
    pg, bg = p.geometry.to_numpy(), b.geometry.to_numpy()
    overlap = set(contact(pg, pg, True)[0])
    i, j = contact(pg, bg)
    crossed = p.pid.to_numpy()[i] != b.pid.to_numpy()[j]
    conflict, misplaced = set(i[crossed]), set(j[crossed])
    retain = b.bid.isin(k.bid)
    red_pids = set(retained_parcels(p, b, g, k).pid)
    occupied = b[b.hh > 0].reset_index(drop=True)
    # 02_prepare assigns did sequentially to occupied buildings, then ger points.
    assert np.array_equal(dw.did, np.arange(len(dw)) + 1)
    assert np.array_equal(dw.kind, np.r_[occupied.ug.values, g.gid.map(lambda _: "ger").values])
    assert np.allclose(dw.geometry.x, np.r_[occupied.centroid.x, g.geometry.x])
    assert np.allclose(dw.geometry.y, np.r_[occupied.centroid.y, g.geometry.y])
    assert len(json.loads((WEB / "dwellings.json").read_bytes())["rows"]) == len(dw)
    protected = p[p.pid.isin(b[retain].pid.dropna()) & ~p.grp.isin(["ger", "amin"])]
    setback = s.union_all([*k.buffer(8), *protected.buffer(2)])
    kept_area = s.union_all([*k.geometry, *protected.geometry])
    bd = b.geometry.duplicated(keep=False)
    gd = g.geometry.duplicated(keep=False)
    buildings = b.groupby("pid").indices
    gers = g.groupby("pid").indices
    assets, lookup = [], {}

    # Cell/footprint intersections let the browser re-score structures with live weights.
    path = WEB.parent / "suit"
    meta = json.loads((path / "meta.json").read_bytes())
    mask = np.fromfile(path / "mask.u8", "u1")
    valid = np.flatnonzero(mask)
    cell = meta["cell"]
    y, x = np.divmod(valid, meta["nx"])
    left, top = meta["x0"] + x * cell, meta["y1"] - y * cell
    grid = s.box(left, top-cell, left+cell, top)
    tree = s.STRtree(grid)

    def fractions(geom):
        idx = tree.query(geom, predicate="intersects")
        area = s.area(s.intersection(grid[idx], geom))
        return [val for q, a in zip(idx, area) if a > 1e-6 for val in (int(valid[q]), round(float(a), 6))]

    from pyproj import Transformer
    proj = Transformer.from_crs(b.crs, 3857, always_xy=True)

    def transform(geom):
        return s.transform(geom, proj.transform, interleaved=False)

    # 0 candidate, 1 review, 2 retain. Dedupe overlapping candidate geometry by pid.
    used = s.Polygon()
    for n, r in p.iterrows():
        pid = int(r.pid)
        bb, gg = buildings.get(pid, []), gers.get(pid, [])
        reasons = []
        if r.grp not in ("ger", "amin"):
            reasons.append("Бусад зориулалт")
        if r.status != "Хүчинтэй" or r.right not in ("өмчлөх", "эзэмших"):
            reasons.append("Эрхийн төлөв")
        if n in overlap or n in conflict or any(z in misplaced for z in bb):
            reasons.append("Хилийн давхцал")
        if not len(bb) and not len(gg):
            reasons.append("Холбогдсон объектгүй")
        if any(gd.iloc[z] for z in gg) or any(bd.iloc[z] for z in bb):
            reasons.append("Давхардсан бүртгэл")
        if any(retain.iloc[z] for z in bb):
            reasons.append("Чөлөөлөх боломжгүй барилгатай")
        if any(b.ug.iloc[z] not in ("house", "aux") or b.fl_src.iloc[z] != "бүртгэл" for z in bb):
            reasons.append("Зориулалт, давхрыг нягтлах")
        tall = any(b.floors.iloc[z] > 1 for z in bb)
        red = pid in red_pids
        c2 = 2 if red else int(bool(reasons))
        c1 = 1 if c2 == 0 and tall else c2
        part = r.geometry.intersection(boundary)
        a = dict(k="p", id=pid, blk=int(r.blk), kind=r.grp, c1=c1, c2=c2, why=" · ".join(reasons),
                 area=round(part.area, 3), right=r.right, status=r.status,
                 charge=0 if red or r.grp not in ("ger", "amin") else round(part.difference(kept_area).area, 3))
        if c2 == 0:
            free = part.difference(used)
            used = used.union(free)
            # Projected cell area is in Web Mercator here, rescale to local m².
            geo = free.difference(setback)
            merc = transform(geo)
            a["net"] = fractions(merc)
            a["scale"] = geo.area / merc.area if merc.area else 0
        lookup[pid] = a
        assets.append(a)

    for layer, rows in (("b", b), ("g", g)):
        for n, r in rows.iterrows():
            pid = int(r.pid) if np.isfinite(r.pid) else None
            par = lookup.get(pid, {})
            kept = layer == "b" and bool(retain.iloc[n])
            a = dict(k=layer, id=int(r.bid if layer == "b" else r.gid), blk=int(r.blk),
                     pid=pid, kind=r.ug if layer == "b" else "ger",
                     c1=2 if kept else par.get("c1", 1), c2=2 if kept else par.get("c2", 1))
            geom = transform(r.geometry)
            if layer == "b":
                a.update(area=round(r.gfa, 3), floors=int(r.floors), src=r.fl_src, cells=fractions(geom))
            else:
                idx = int((meta["y1"] - geom.y) // cell) * meta["nx"] + int((geom.x - meta["x0"]) // cell)
                a.update(cells=[idx, 1] if 0 <= idx < len(mask) and mask[idx] else [])
            assets.append(a)
    # Нүүлгэлтийн өнгө (fl): 0 ногоон = гэр, 1–2 давхар сууц, туслах барилга (чөлөөлнө; 2 давхрынх газрын нэмэгдэлтэй);
    # 1 шар = чөлөөлөх боломжтой үйлчилгээ, үйлдвэр, ангилалгүй нам барилга (бизнесийн олговрыг зардлын загвар тооцоогүй — тусад нь нягтлах);
    # 2 улаан = чөлөөлөх боломжгүй барилга (≥3 давхар, орон сууц, сургууль, эмнэлэг, төрийн, том үйлчилгээ).
    # Талбар: дээр нь чөлөөлөх боломжгүй барилга байвал улаан, шар барилгатай бол шар, бусад нь ногоон.
    # c1/c2 (газрын нөөцийн ангилал, 17/19-р алхам) өөрчлөгдөхгүй.
    by_pid = {}
    for a in assets:
        if a["k"] == "p":
            continue
        a["fl"] = 0 if a["k"] == "g" else 2 if a["c2"] == 2 else 1 if a["kind"] in ("commercial", "industrial", "other") else 0
        if a["pid"] is not None:
            by_pid[a["pid"]] = max(by_pid.get(a["pid"], 0), a["fl"])
    # Нэг барилга — нэг төлөв: хоорондоо наалдсан (≤0.3 м) хэсгүүд нэг талбар дээр (эсвэл талбаргүй) бол
    # нэг барилга гэж үзэж, хамгийн хатуу төлвийг (улаан > шар > ногоон) бүгдэд нь өгнө.
    bl = [a for a in assets if a["k"] == "b"]
    assert [a["id"] for a in bl] == b.bid.astype(int).tolist()
    ii, jj = s.STRtree(bg).query(s.buffer(bg, 0.3), predicate="intersects")
    pid_of = b.pid.to_numpy()
    root = list(range(len(bl)))
    def find(x):
        while root[x] != x:
            root[x] = root[root[x]]; x = root[x]
        return x
    for x, y in zip(ii, jj):
        if x != y and (not np.isfinite(pid_of[x]) or not np.isfinite(pid_of[y]) or pid_of[x] == pid_of[y]):
            root[find(x)] = find(y)
    worst = {}
    for n, a in enumerate(bl):
        worst[find(n)] = max(worst.get(find(n), 0), a["fl"])
    merged = 0
    for n, a in enumerate(bl):
        if a["fl"] != worst[find(n)]:
            a["fl"] = worst[find(n)]; merged += 1
    print("нэг барилгын хэсгүүд — төлөв нэгтгэсэн:", merged)
    by_pid = {}
    for a in bl:
        if a["pid"] is not None:
            by_pid[a["pid"]] = max(by_pid.get(a["pid"], 0), a["fl"])
    for a in assets:
        if a["k"] == "p":
            a["fl"] = 2 if a["c2"] == 2 else by_pid.get(a["id"], 0)

    # Match withRelocation after adjoining building parts inherit the strictest status.
    kept = {(a["k"], a["id"]) for a in assets if a["k"] != "p" and (a["c2"] == 2 or a["fl"] == 2)}
    homes = [("b", bid) for bid in occupied.bid] + [("g", gid) for gid in g.gid]
    keep_did = [did for did, home in enumerate(homes, start=1) if home in kept]

    # Refresh the provisional 05_scenarios totals and 06_export flags together.
    units = rd("units")
    in_plan = b.blk.isin(units.loc[units.redev, "blk"])
    held = b.bid.isin({i for layer, i in kept if layer == "b"})
    removed = in_plan & ~held & b.ug.isin(["house", "aux"])
    retained = b[in_plan & ~removed].groupby("blk")[["fp", "gfa", "hh"]].sum().round(2)
    retained.index = retained.index.astype(int)
    flags = {bid: {"keep": int(keep), "redev": int(move)} for bid, keep, move in zip(b.bid, held, removed)}

    # Match both service-joined and offline ArcGIS layers to the same classifications.
    svcfile = WEB / "svc_join.json"
    service = json.loads(svcfile.read_bytes())
    for key, name in (("p", "parcels"), ("g", "gers"), ("b", "buildings")):
        attr = {a["id"]: {"scan1": a["c1"], "scan2": a["c2"], "clr": a["fl"]} for a in assets if a["k"] == key}
        if key == "b":
            for bid, values in flags.items():
                attr[bid].update(values)
        layer = WEB / (name+".geojson")
        data = json.loads(layer.read_bytes())
        assert len(attr) == len(data["features"])
        # Reuse the verified service FID → asset ID link. Refresh blk, phase
        # and redevelopment properties from the new local inventory as well.
        current = {f["properties"][key+"id"]:f["properties"] for f in data["features"]}
        assert set(current)==set(attr)=={x[key+"id"] for x in service[key].values()}
        for i,x in current.items(): x.update(attr[i])
        for fid,old in service[key].items():
            service[key][fid] = current[old[key+"id"]]
        write(data, layer)
        print(name, "1F", np.bincount([a["scan1"] for a in attr.values()]), "2F", np.bincount([a["scan2"] for a in attr.values()]),
              "давхраар", np.bincount([a["clr"] for a in attr.values()], minlength=3))
    write(service, svcfile)
    write(dict(assets=assets, keepDid=keep_did, cells=len(mask)), WEB / "screening.json")
    (ROOT / "web/src/config/planRetained.json").write_text(retained.to_json(orient="index"), encoding="utf8")


if __name__ == "__main__":
    main()
