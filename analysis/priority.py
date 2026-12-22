"""Хэсэг тус бүрийн дахин төлөвлөх хэрэгцээний туршилтын үнэлгээ.

0–100 оноо. Өндөр утга нь цааш нарийвчлан судлах хэрэгцээг илтгэнэ.
Бүрэлдэхүүн бүрийн босгыг төслийн params.json-аас авч, хэмжиж болох
үзүүлэлтүүдийн жингээр дундажлана. Инженерийн шугам сүлжээний мэдээлэл
байхгүй тул уг жинг хасна. coverage нь хэмжсэн жингийн нийлбэр (%).
"""
import numpy as np
import pandas as pd

if __package__:
    from .common import CRS, P, rd
else:
    from common import CRS, P, rd


WEIGHTS = {
    "need_built": 20, "need_utilities": 20, "need_hazard": 20,
    "need_social": 15, "need_road": 10, "need_green": 10, "need_density": 5,
}


def _dwellings(bcuts, gmap):
    # 02_prepare.py assigns did to occupied buildings, then to gers. Verify
    # the sequence, including coincident dwellings, before reusing distances.
    dw = rd("dwellings").sort_values("did").reset_index(drop=True)
    homes = rd("buildings").query("hh > 0")
    gers = rd("gers")
    points = pd.concat([homes.centroid, gers.geometry], ignore_index=True)
    if len(dw) != len(points) or not (dw.geometry.distance(points) < .001).all():
        raise ValueError("Dwelling locations no longer match the 02_prepare source order")
    bids = bcuts.loc[bcuts["primary"]].set_index("bid", verify_integrity=True)["blk"]
    gids = gmap.set_index("gid", verify_integrity=True)["blk"]
    dw["blk"] = np.r_[bids.loc[homes.bid], gids.loc[gers.gid]]
    return dw


def priority(metrics, units, bcuts, gmap):
    """Return one row per blk with experimental need scores, NaN if unavailable.

    Built form uses FAR/BCR above the type limits, not structural condition.
    Hazard is the share under mapped runoff corridors or steep slopes.
    Social measures residents outside service radii, road uses arterial
    distance, green uses a 300 m neighbourhood, density uses the plan band.
    """
    if units.crs is None or units.crs.to_epsg() != CRS:
        raise ValueError(f"Expected analysis units in EPSG:{CRS}")
    m = metrics.set_index("blk", verify_integrity=True)
    geom = units.set_index("blk", verify_integrity=True).geometry.loc[m.index]
    dw = _dwellings(bcuts, gmap)
    local = dw.groupby("blk")["hh"].sum().reindex(m.index, fill_value=0)
    if not np.allclose(local, m.hh) or not dw.blk.isin(m.index).all():
        raise ValueError("Assigned household counts do not match metrics")
    indicators = {item["id"]: item for item in P["indicators"]}
    parts = pd.DataFrame(index=m.index, columns=list(WEIGHTS), dtype=float)

    # Overbuilding rises linearly from the local limit to twice that limit.
    norms = pd.DataFrame.from_dict(P["densityNorm"], orient="index")
    over = [(m[key] / m.utype.map(norms[key]) - 1).clip(0, 1) for key in ("far", "bcr")]
    parts["need_built"] = (over[0] + over[1]) * 50

    hazard = rd("hazard")
    if not hazard.empty:
        zone = hazard.loc[hazard.kind.isin(["flood", "steep"])].union_all()
        parts["need_hazard"] = geom.intersection(zone).area / geom.area * 100

    # Each occupied building and ger contributes once, even if the footprint
    # crosses unit boundaries. Distances are network estimates from step 04.
    services = ["school", "kinder", "health"]
    distances = dw[["d_" + k for k in services]]
    radii = [indicators[k]["radius"] for k in services]
    valid = (np.isfinite(distances) & (distances >= 0)).all(axis=1)
    outside = (distances > radii).mean(axis=1) * dw["pop"]
    pop = dw.groupby("blk")["pop"].sum()
    missing = (~valid).groupby(dw.blk).any()
    parts["need_social"] = 100 * outside.groupby(dw.blk).sum() / pop.mask(missing)

    roads = rd("roads")
    main = roads.loc[roads.cls == "arterial"]
    if not main.empty:
        distance = geom.representative_point().distance(main.union_all())
        a = indicators["arterial"]
        parts["need_road"] = 100 * ((distance - a["best"]) / (a["hardMax"] - a["best"]))

    # Apply exactly the same neighbourhood to green area and population.
    green = rd("green")
    if not green.empty:
        neighbourhood = geom.buffer(300)
        i, j = dw.sindex.query(neighbourhood, predicate="intersects")
        people = np.bincount(i, weights=dw["pop"].to_numpy()[j], minlength=len(geom))
        area = neighbourhood.intersection(green.union_all()).area
        per_capita = area / np.where(people > 0, people, np.nan)
        parts["need_green"] = 100 * (1 - per_capita / indicators["green"]["target"])

    d = indicators["density"]
    density = m["pop"] * 10000 / m.area_m2
    below = (d["optMin"] - density) / (d["optMin"] - d["hardMin"])
    above = (density - d["optMax"]) / (d["hardMax"] - d["optMax"])
    parts["need_density"] = 100 * np.maximum(below, above)
    parts.loc[m["pop"] <= 0, ["need_social", "need_green", "need_density"]] = np.nan

    parts = parts.clip(0, 100)
    weights = pd.Series(WEIGHTS)
    coverage = parts.notna().mul(weights).sum(axis=1)
    score = parts.mul(weights).sum(axis=1) / coverage.where(coverage > 0)
    minimum = weights.sum() * P["minMeasuredShare"]
    parts["need"] = score.where(coverage >= minimum)
    parts["coverage"] = coverage * 100 / weights.sum()
    return parts.round(2).reset_index()
