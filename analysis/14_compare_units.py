"""Build a non-destructive 162-unit planning alternative from data/work.gpkg.

Run python analysis/14_compare_units.py after stages 02–04. Baseline layers,
scenarios, costs and the production map's block IDs are never overwritten.
"""
from pathlib import Path
import json

import numpy as np
import pandas as pd
import shapely as sh

from common import P, ROOT, WEB, rd
from priority import priority, WEIGHTS
from unit_boundaries import refine
from unit_metrics import compute_metrics

OUTPUT = ROOT / "outputs/analysis-units"
THRESHOLD = .10


def require(condition, message):
    if not condition:
        raise ValueError(message)


def crossing(units, frame, key):
    """An object counts once if ≥10% of its full area is in each of ≥2 units."""
    i, j = units.sindex.query(frame.geometry, predicate="intersects")
    parts = sh.area(sh.intersection(frame.geometry.array.take(i), units.geometry.array.take(j)))
    obj = i[parts >= THRESHOLD * frame.area.to_numpy()[i]]
    return frame.loc[np.bincount(obj, minlength=len(frame)) >= 2, key].tolist()


def measure(units, parcels, buildings):
    parcels_cut = crossing(units, parcels, "pid")
    buildings_cut = crossing(units, buildings, "bid")
    overlap = float(units.area.sum() - units.union_all().area)
    return dict(p=len(parcels_cut), b=len(buildings_cut), overlap=round(overlap, 5),
                parcel_ids=parcels_cut, building_ids=buildings_cut)


def review_list(new, pc, bc, gm):
    """Keep exceptional assignments available for inspection without personal data."""
    rows = []
    names = new.set_index("blk").name
    for links, key, kind in [(pc, "pid", "Талбар"), (bc, "bid", "Барилга"), (gm, "gid", "Гэр")]:
        for _, obj in links[links.fallback].iterrows():
            rows.append([kind, int(obj[key]), "Ойрын хэсэгт тоолсон", names.at[obj.blk], "", round(obj.gap_m, 2)])
        if "share" not in links:
            continue
        for oid, parts in links[links.share >= THRESHOLD].groupby(key):
            if len(parts) >= 2:
                rows.append([kind, oid, "Хил дамнасан", " / ".join(parts.blk.map(names)),
                             " / ".join(f"{100*v:.1f}%" for v in parts.share), ""])
    for obj in new.itertuples():
        if obj.review_vacant:
            rows.append(["Хэсэг", obj.blk, "Сул талбайд өрх бүртгэгдсэн", obj.name, "", ""])
        if sum(part.area > 10 for part in sh.get_parts(obj.geometry.buffer(-1))) > 1:
            rows.append(["Хэсэг", obj.blk, "Нарийн холбоос шалгах", obj.name, "", ""])
    return pd.DataFrame(rows, columns=["Объект", "ID", "Шалтгаан", "Хэсэг", "Эзлэх хувь", "Зай (м)"])


def validate(old, new, boundary, parcels, buildings, gers, pc, bc, gm):
    require(new.blk.tolist() == old.blk.tolist() and new.name.tolist() == old.name.tolist(),
            "Unit identifiers changed")
    require(new.is_valid.all() and (new.geom_type == "Polygon").all(), "Invalid or disconnected unit")
    domain = new.union_all()
    expected = old.union_all().intersection(boundary)
    require(abs(new.area.sum() - domain.area) < .001, "Overlapping units")
    require(domain.symmetric_difference(expected).area < .001, "Street footprint changed")
    for frame, links, key in [(parcels, pc, "pid"), (buildings, bc, "bid")]:
        assigned = links.loc[links.primary, key]
        require(assigned.is_unique and set(assigned) == set(frame[key]), f"Assignment error in {key}")
        area = links.groupby(key).part_m2.sum().reindex(frame[key])
        expected_area = frame.geometry.intersection(domain).area
        require(np.allclose(area, expected_area, atol=.001, rtol=0), f"Area mismatch in {key}")
    require(gm.gid.is_unique and set(gm.gid) == set(gers.gid), "Ger assignments")
    for table, key in [(pc, "pid"), (bc, "bid"), (gm, "gid")]:
        require(table.gap_m.max() <= 40, f"{key} beyond 40 m requires manual assignment")
    for col, total in [("n_bld", len(buildings)), ("n_parcel", len(parcels)), ("n_ger", len(gers)),
                       ("hh", old.hh.sum()), ("pop", old.hh.sum() * P["pop"]["hhSize"])]:
        require(abs(new[col].sum() - total) < 1e-6, f"Incorrect total {col}")
    require(new.land_pct.between(0, 100 + 1e-7).all(), "Invalid land percentage")
    require((new.loc[new.gfa <= 0, "utype"] == "vacant").all(), "Zero-area classification")
    require(new.need.dropna().between(0, 100).all() and new.need_utilities.isna().all(),
            "Review priority data availability")
    require(new.need.notna().equals(new.coverage >= 100 * P["minMeasuredShare"]), "Missing score flag")


def report(old, new, boundary, parcels, buildings, stats):
    # Use one projected coordinate system and scale for both SVGs. Rounding is
    # solely for display. Analysis and GIS exports retain full double precision.
    x0, y0, x1, y1 = boundary.bounds
    scale = min(1180 / (x1 - x0), 534 / (y1 - y0))

    def path(geometry):
        def ring(coords):
            return "M" + " ".join(f"{610+(x-(x0+x1)/2)*scale:.2f},{287-(y-(y0+y1)/2)*scale:.2f}"
                                   for x, y in sh.get_coordinates(coords)[:-1]) + "Z"
        return "".join(ring(r) for r in sh.get_rings(sh.get_parts(geometry)))

    def rows(frame):
        cols = ["blk", "name", "utype", "area_m2", "land_pct", "n_bld", "n_parcel", "n_ger",
                "hh", "bcr", "far", "utype8", "need", "coverage", *WEIGHTS]
        result = json.loads(frame[[k for k in cols if k in frame]].to_json(orient="records"))
        for row, geom in zip(result, frame.geometry):
            row["d"] = path(geom)
        return result

    split = {}
    for side in ["before", "after"]:
        split[side] = dict(
            p="".join(map(path, parcels.loc[parcels.pid.isin(stats[side]["parcel_ids"])].geometry)),
            b="".join(map(path, buildings.loc[buildings.bid.isin(stats[side]["building_ids"])].geometry)),
        )
    payload = dict(before=rows(old), after=rows(new), boundary=path(boundary), stats=stats, split=split,
                   parcels="".join(map(path, parcels.geometry)),
                   buildings="".join(map(path, buildings.geometry)),
                   note="Оноо өндөр байх тусам нарийвчлан судлах хэрэгцээ их. Инженерийн шугам сүлжээний өгөгдөл дутуу. "
                        "Барилгын төлөвийг FAR, BCR-ийн хэтрэлтээр төлөөлүүлэв. Жингийн 50%-д хүрээгүй бол оноо гаргаагүй.",
                   reviewVacant="Өрх бүртгэгдсэн тул сул талбайн ангиллыг газар дээр шалгана.",
                   eightNote="Туршилтын ангилалд амины сууц нийт давхрын талбайн 50%-аас багагүй, "
                             "байшин нь гэр, байшингийн нийлбэрийн ⅔-оос багагүйг эзэлнэ. "
                             "Гэр хороолол болон холимог хэсэгт үйлчилгээ эсвэл үйлдвэр 50%-иас илүү бол тусад нь ангилав.")
    template = Path(__file__).with_name("units_report.html").read_text(encoding="utf-8")
    require(template.count("__DATA__") == 1, "Missing report data slot")
    content = template.replace("__DATA__", json.dumps(payload, ensure_ascii=False, allow_nan=False,
                                                       separators=(",", ":")).replace("<", "\\u003c"))
    (WEB.parent / "unit-comparison.html").write_text(content, encoding="utf-8")


def main():
    old = rd("units").sort_values("blk").reset_index(drop=True)
    boundary = sh.force_2d(rd("boundary").union_all())
    parcels, buildings, gers = rd("parcels"), rd("buildings"), rd("gers")
    for layer in (old, parcels, buildings, gers):
        layer.geometry = layer.geometry.force_2d()
    old["area_m2"] = old.area
    # The stored n_parcel is relocation-only. Compare all registered parcels
    # on both sides, just as the project overview does.
    old["n_parcel"] = old.blk.map(parcels.blk.value_counts()).fillna(0).astype(int)
    land = parcels.loc[parcels.grp.isin(["ger", "amin"])]
    old["land_pct"] = old.blk.map(land.groupby("blk").area.sum()).fillna(0) * 100 / old.area
    candidate = refine(old, parcels, buildings, boundary, rd("hazard"), rd("roads"),
                       P["pieceMinM2"], P["blockSplitM2"])
    metrics, pc, bc, gm = compute_metrics(candidate, parcels, buildings, gers)
    need = priority(metrics, candidate, bc, gm)
    new = candidate.merge(metrics, on=["blk", "name"], validate="one_to_one").merge(
        need, on="blk", validate="one_to_one")
    validate(old, new, boundary, parcels, buildings, gers, pc, bc, gm)
    stats = dict(before=measure(old, parcels, buildings), after=measure(new, parcels, buildings))
    for key in ["p", "b"]:
        require(stats["after"][key] <= stats["before"][key], "More split objects than baseline")
    stats.update(weights=WEIGHTS, split_share=THRESHOLD, units=len(new),
                 changed=int((old.utype != new.utype).sum()), scored=int(new.need.notna().sum()),
                 net_m2=new.area.sum(), removed_outside_m2=old.union_all().difference(boundary).area,
                 fallback={key: int(cuts.fallback.sum()) for cuts, key in [(pc, "pid"), (bc, "bid"), (gm, "gid")]},
                 by_type=new.utype8.value_counts().to_dict(), totals={key: float(new[key].sum())
                 for key in ("n_parcel", "n_bld", "n_ger", "hh", "pop")})

    OUTPUT.mkdir(parents=True, exist_ok=True)
    # Write into a dedicated package. No source attributes about owners are copied.
    gpkg = OUTPUT / "unit_comparison.gpkg"
    cols = ["blk", "name", "utype", "area_m2", "land_pct", "n_parcel", "n_bld",
            "n_ger", "hh", "bcr", "far"]
    old[cols + ["geometry"]].to_file(gpkg, layer="before", driver="GPKG", index=False)
    for key, frame in [("after", new), ("parcel_parts", pc), ("building_parts", bc),
                       ("ger_points", gers[["gid", "geometry"]].merge(gm, on="gid"))]:
        frame.to_file(gpkg, layer=key, driver="GPKG", index=False)
    summary = old[cols].merge(new.drop(columns="geometry"), on=["blk", "name"], suffixes=("_before", "_after"))
    summary.to_csv(OUTPUT / "units.csv", encoding="utf-8-sig", index=False, float_format="%.5f")
    review_list(new, pc, bc, gm).to_csv(OUTPUT / "review.csv", encoding="utf-8-sig", index=False)
    (OUTPUT / "checks.json").write_text(json.dumps(stats, indent=2, ensure_ascii=False, allow_nan=False), encoding="utf-8")
    report(old, new, boundary, parcels, buildings, stats)
    print("Хил дамнасан талбар, барилга, давхардал (м²)")
    for k in ["before", "after"]:
        print(k, *(stats[k][v] for v in ("p", "b", "overlap")))
    print("Ангилал өөрчлөгдсөн", stats["changed"], "оноотой", stats["scored"], stats["totals"])


if __name__ == "__main__":
    main()
