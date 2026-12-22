"""Хэсэгтэй огтлолцсон талбай ба нэг объектод нэг удаа оноох тоон үзүүлэлт."""
import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

if __package__:
    from .common import CRS, P
else:
    from common import CRS, P


def _nearest(units, frame, key):
    """Зай тэнцвэл бага дугаартай хэсгийг сонгоно. Цэг дотор байвал зай 0."""
    (i, j), distance = units.sindex.nearest(frame.geometry, return_distance=True)
    links = pd.DataFrame({
        key: frame[key].to_numpy()[i], "blk": units.blk.to_numpy()[j], "gap_m": distance,
    })
    return links.sort_values(["gap_m", "blk"]).drop_duplicates(key).reset_index(drop=True)


def _cuts(units, frame, key):
    """Геометрийн эзлэх хувь. Хэсэгт багтаагүй талбайг хөрш рүү шилжүүлэхгүй."""
    i, j = units.sindex.query(frame.geometry, predicate="intersects")
    pieces = shapely.intersection(frame.geometry.array.take(i), units.geometry.array.take(j))
    area = shapely.area(pieces)
    # Дан шүргэлцэл, тоон нарийвчлалын 1 мм²-аас бага үлдэгдлийг тооцохгүй.
    keep = area > 1e-6
    i, j, pieces, area = i[keep], j[keep], pieces[keep], area[keep]
    # Нэг талбар хэд хэдэн олон өнцөгттэй үед огтлолцолд дан шугам үлдэж болно.
    mixed = shapely.get_type_id(pieces) == shapely.GeometryType.GEOMETRYCOLLECTION
    if mixed.any():
        pieces[mixed] = shapely.buffer(pieces[mixed], 0)
    cuts = gpd.GeoDataFrame({
        key: frame[key].to_numpy()[i], "blk": units.blk.to_numpy()[j],
        "part_m2": area, "share": np.minimum(area / frame.area.to_numpy()[i], 1.0),
        "gap_m": 0.0, "fallback": False,
    }, geometry=pieces, crs=units.crs)

    missing = frame.loc[~frame[key].isin(cuts[key])]
    if len(missing):
        extra = _nearest(units, missing, key)
        extra = extra.assign(part_m2=0.0, share=0.0, fallback=True)
        extra = gpd.GeoDataFrame(extra, geometry=gpd.GeoSeries(index=extra.index, crs=units.crs))
        cuts = pd.concat([cuts, extra], ignore_index=True)

    # Хамгийн их огтлолцсон хэсэгт объект, өрхийг бүтнээр тоолно.
    cuts.sort_values([key, "part_m2", "blk"], ascending=[True, False, True], inplace=True)
    cuts["primary"] = ~cuts.duplicated(key)
    return cuts.reset_index(drop=True)


def _union_area(cuts):
    """Хоорондоо давхцсан бүртгэлийн дүрсийг нэгтгэж талбайг нэг л удаа авна."""
    return cuts.loc[~cuts.fallback].dissolve(by="blk").area


def _classify(df):
    """Одоогийн таван төрлийн дүрмийг дарааллаар шалгана. Хувийг тоймлоогүй."""
    total = df.gfa
    low_count = df.n_house + df.n_ger
    vacant = (total <= 0) | ((df.bcr < 4) & (df.land_pct < 15))
    ger = ((df.land_pct >= 30) | (df.low_gfa >= .5 * total)) & (df.apt_gfa < .5 * total) & (low_count >= 4)
    df["utype"] = np.select(
        [vacant, ger, df.apt_gfa >= .4 * total, df.public_gfa >= .5 * total],
        ["vacant", "ger", "apt", "public"], default="mixed",
    )
    df["redev"] = df.utype == "ger"
    # «Сул талбай» нь босгоор тооцсон ангилал. Өрх байвал заавал нягтална.
    df["review_vacant"] = vacant & (df.hh > 0)

    # 8 ангиллын туршилтын босго нь дахин төлөвлөлтийн шийдвэрт нөлөөлөхгүй.
    # Амины сууц нийт давхрын талбайн ≥50%, гэр ба байшингийн тооны ≥2/3.
    # Гэр хороолол, холимог хэсэгт үйлчилгээ эсвэл үйлдвэр нийт талбайн >50%.
    extended = df.utype.copy()
    extended.loc[df.redev & (df.house_gfa >= .5 * total) & (3 * df.n_house >= 2 * low_count)] = "house"
    eligible = df.utype.isin(["ger", "mixed"])
    for key in ["commercial", "industrial"]:
        extended.loc[eligible & (df[key + "_gfa"] > .5 * total)] = key
    df["utype8"] = extended


def compute_metrics(units, parcels, buildings, gers):
    """Return (metrics, parcel intersections, building intersections, ger links).

    Inputs use the work.gpkg schema in EPSG:32648. For additive area totals,
    supply non-overlapping units. Areas are in m², bcr and land_pct in percent,
    share in [0, 1]. Outside objects have one fallback link with no clipped area.
    Counts and households follow primary links, ignoring the old blk columns.
    """
    if units.empty:
        raise ValueError("Хэсэг хоосон байна")
    for frame, key in [(units, "blk"), (parcels, "pid"), (buildings, "bid"), (gers, "gid")]:
        if frame.crs != CRS or not frame[key].is_unique or frame[key].isna().any():
            raise ValueError(f"{key} · EPSG:{CRS} ба давхардалгүй дугаар шаардлагатай")
        if frame.is_empty.any() or not frame.is_valid.all() or (key != "gid" and (frame.area <= 0).any()):
            raise ValueError(f"{key} · хоосон эсвэл буруу геометр")
    if not np.isfinite(buildings[["gfa", "hh"]].to_numpy(dtype=float)).all():
        raise ValueError("Барилгын талбай эсвэл өрхийн тоо дутуу байна")

    pcuts = _cuts(units, parcels, "pid")
    bcuts = _cuts(units, buildings, "bid")
    gmap = _nearest(units, gers, "gid")
    gmap["fallback"] = gmap.gap_m > 0
    df = pd.DataFrame(units[["blk", "name"]]).set_index("blk")
    df["area_m2"] = units.area.to_numpy()
    df["area_ha"] = df.area_m2 / 10000
    land_ids = parcels.loc[parcels.grp.isin(["ger", "amin"]), "pid"]
    land = _union_area(pcuts.loc[pcuts.pid.isin(land_ids)])
    df["land_m2"] = land.reindex(df.index, fill_value=0)
    df["land_pct"] = 100 * df.land_m2 / df.area_m2

    registry = buildings.set_index("bid")
    bcuts["ug"] = bcuts.bid.map(registry.ug)
    bcuts["gfa"] = bcuts.share * bcuts.bid.map(registry.gfa)
    primary = bcuts.loc[bcuts.primary]
    pmain = pcuts.loc[pcuts.primary]
    for column, links in [
        ("n_parcel", pmain), ("n_bld", primary), ("n_ger", gmap),
        ("n_house", primary.loc[primary.ug == "house"]),
    ]:
        df[column] = links.blk.value_counts().reindex(df.index, fill_value=0)
    for kind, links in [("parcel", pmain), ("building", primary), ("ger", gmap)]:
        df["review_" + kind] = df.index.isin(links.loc[links.fallback, "blk"])

    hh = primary.bid.map(registry.hh).groupby(primary.blk).sum()
    df["hh"] = hh.reindex(df.index, fill_value=0) + df.n_ger
    df["pop"] = df.hh * P["pop"]["hhSize"]
    df["density"] = df["pop"] / df.area_ha
    ger_m2 = df.n_ger * P["pop"]["gerFootM2"]
    df["fp"] = _union_area(bcuts).reindex(df.index, fill_value=0) + ger_m2
    df["fp_gross"] = bcuts.groupby("blk").part_m2.sum().reindex(df.index, fill_value=0) + ger_m2
    df["gfa"] = bcuts.groupby("blk").gfa.sum().reindex(df.index, fill_value=0) + ger_m2
    df["bcr"] = 100 * df.fp / df.area_m2
    df["far"] = df.gfa / df.area_m2

    for group, keys in {
        "house": ["house"], "low": ["house", "aux"], "apt": ["apt", "mixedres"],
        "public": ["public", "edu", "health"], "commercial": ["commercial"], "industrial": ["industrial"],
    }.items():
        area = bcuts.loc[bcuts.ug.isin(keys)].groupby("blk").gfa.sum()
        df[group + "_gfa"] = area.reindex(df.index, fill_value=0)
    df["low_gfa"] += ger_m2
    _classify(df)
    return df.reset_index(), pcuts, bcuts, gmap
