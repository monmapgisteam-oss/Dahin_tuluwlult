"""05_scenarios-ийн дараа (08_surface, 09_bmesh-ийг дахин ажиллуулсан бол тэдгээрийн дараа). DSM шаардахгүй.
3D харагдацын хоёр файлыг шинэ төлөвлөх талбайд тааруулна:
  web/public/surface/zone.bin  доод 7 бит: 1-ийн бит = A талбайн төлөвлөх газар, 2-ын бит = B талбайн төлөвлөх газар
                               (хувилбарт газрыг тэгшилж, хуучин барилгын өндрийг хасна), 0 = бусад. 128-ын бит (барилгын суурь) хэвээр.
  web/public/bmesh/{idx.bin, meta.json}  одоогийн барилгын 3D загварын гурвалжнуудыг гурван бүлэгт хуваана:
                               "0" = үлдэх барилга, "1" = A талбайд чөлөөлөх барилга, "2" = зөвхөн B талбайд нэмж чөлөөлөх барилга
                               (planLand.json → sites.<талбай>.gone.b; хувилбарт нуугдана).
Давтан ажиллуулахад үр дүн өөрчлөгдөхгүй."""
import json, math

import numpy as np, pyogrio, shapely
from pyproj import Transformer
from rasterio import features
from rasterio.transform import from_origin

from common import *

PUB = ROOT / "web/public"
TO_MERC = Transformer.from_crs(CRS, 3857, always_xy=True).transform
merc = lambda g: shapely.transform(g, TO_MERC, interleaved=False)


def zone_grid():
    m = json.loads((PUB / "surface/meta.json").read_text(encoding="utf8"))
    k = round(m["lo"] / m["mid"]); w, h = m["nx"] * k, m["ny"] * k
    path = PUB / "surface/zone.bin"
    zone = np.fromfile(path, "u1")
    assert zone.size == w * h, (zone.size, w, h)
    zones = rd("plan_zones")
    out = zone.reshape(h, w) & 128
    cell = m["mid"] ** 2 * math.cos(math.radians(47.93)) ** 2
    for bit, site in ((1, "A"), (2, "B")):
        ground = zones[zones.site == site]
        plan = features.rasterize([(merc(ground.union_all()), 1)], out_shape=(h, w), transform=from_origin(m["x0"], m["y1"], m["mid"], m["mid"]), fill=0, dtype="uint8")
        out = out | (plan * bit)
        print(f"zone.bin: {site} төлөвлөх талбайн нүд {int(plan.sum())} ≈ {plan.sum() * cell / 1e4:.1f} га (plan_zones {ground.area.sum() / 1e4:.1f} га)")
    out.astype("u1").tofile(path)


def building_groups():
    src = PUB / "bmesh"
    meta = json.loads((src / "meta.json").read_text(encoding="utf8"))
    pos = np.fromfile(src / "pos.bin", "<f4").reshape(-1, 3)
    idx = np.fromfile(src / "idx.bin", "<u4")
    assert len(pos) == meta["verts"] and len(idx) % 3 == 0
    comps = [(c["mat"], c["start"], c["count"]) for group in meta["groups"].values() for c in group]
    assert sum(c for _, _, c in comps) == len(idx)
    sites = json.loads((ROOT / "web/src/config/planLand.json").read_text(encoding="utf8"))["sites"]
    first, wider = set(sites["A"]["gone"]["b"]), set(sites["B"]["gone"]["b"])
    assert first <= wider
    bld = rd("buildings")
    ctx = rd("ctx_buildings").geometry.values if "ctx_buildings" in pyogrio.list_layers(WORK)[:, 0] else np.array([], dtype=object)
    shapes = np.concatenate([merc(bld.geometry.values), merc(np.asarray(ctx, dtype=object))])
    # 0 = үлдэх, 1 = A-д чөлөөлөх, 2 = зөвхөн B-д чөлөөлөх
    gone = np.concatenate([np.where(bld.bid.isin(first), 1, np.where(bld.bid.isin(wider), 2, 0)), np.zeros(len(ctx), int)])
    tree = shapely.STRtree(shapes)
    near_gone = shapely.union_all(shapes[gone > 0]).buffer(1.5)
    shapely.prepare(near_gone)
    ox, oy = meta["origin"]
    order, groups, moved = {0: [], 1: [], 2: []}, {"0": [], "1": [], "2": []}, 0
    for mat, start, count in comps:
        tri = idx[start:start + count].reshape(-1, 3)
        centre = pos[tri][:, :, :2].mean(axis=1) + (ox, oy)
        pts = shapely.points(centre)
        # Чөлөөлөх барилгын ойролцоох гурвалжныг хамгийн ойр суурьт онооно (хана суурийн хил дээр байдаг).
        cand = np.flatnonzero(shapely.contains_xy(near_gone, centre[:, 0], centre[:, 1])) if len(tri) else np.array([], int)
        leave = np.zeros(len(tri), int)
        if len(cand):
            leave[cand] = gone[tree.nearest(pts[cand])]
        moved += int((leave > 0).sum())
        for g in order:
            mask = leave == g
            if mask.any(): order[g].append((mat, tri[mask].ravel()))
    out, off = [], 0
    for g in order:
        merged = {}
        for mat, part in order[g]: merged.setdefault(mat, []).append(part)
        for mat in sorted(merged):
            a = np.concatenate(merged[mat]); out.append(a)
            groups[str(g)].append({"mat": mat, "start": off, "count": int(len(a))}); off += len(a)
    out = np.concatenate(out).astype("<u4")
    assert len(out) == len(idx) and np.array_equal(np.sort(out.reshape(-1, 3), axis=None), np.sort(idx.reshape(-1, 3), axis=None))
    out.tofile(src / "idx.bin")
    meta["groups"] = groups
    meta["byGroup"] = {"0": int(len(bld) - len(wider) + len(ctx)), "1": len(first), "2": len(wider - first)}
    (src / "meta.json").write_text(json.dumps(meta), encoding="utf8")
    print(f"bmesh: гурвалжин {len(idx) // 3:,} · чөлөөлөх барилгынх {moved:,} (A {len(first)}, B нэмэлт {len(wider - first)} барилга)")


if __name__ == "__main__":
    zone_grid()
    building_groups()
