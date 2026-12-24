"""Export date evidence for the present-day dwelling inventory, after 06_export.

Each row is [gid for ger or bid for building, building year, parcel decision year].
Rows follow dwellings.json exactly. Other contains the remaining buildings.
An administrative decision may postdate occupation. Neither date records the
installation of a latrine. Unknown dates stay null for the web model.
"""
import json

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely

from common import CRS, SHP, WEB, WORK


BASE = 2026


def layer(name, *columns):
    return gpd.read_file(WORK, layer=name, columns=list(columns))


def parcel_years():
    # Reuse the parcel selection made by 02_prepare. Match only the same
    # external key AND footprint, avoiding any assumption about neighbours.
    current = layer("parcels", "pid", "parcel_id")
    raw = gpd.read_file(SHP / "Parcel.shp", columns=["parcel_id", "decision_d"]).to_crs(CRS)
    raw["geometry"] = raw.buffer(0)
    matches = current.merge(raw, on="parcel_id", suffixes=("_kept", "_source"))
    matches = matches[shapely.equals(matches.geometry_kept, matches.geometry_source)]
    if matches.pid.nunique() != len(current):
        raise ValueError("Parcel sources changed. Rebuild work.gpkg before exporting.")
    # Multiple decisions on the identical lot provide one earliest known year.
    years = matches.decision_d.dt.year
    return years.where(years.between(1900, BASE)).groupby(matches.pid).min()


def building_years(buildings):
    fields = ["ashig_on", "barisan_on", "guits_on"]
    raw = gpd.read_file(SHP / "Building.shp", columns=fields).to_crs(CRS)
    raw["geometry"] = raw.buffer(0)
    # 02_prepare assigns bid after the minimum-area filter, before DSM checks.
    raw = raw[raw.area > 2].reset_index(drop=True)
    raw.index += 1
    if not shapely.equals(buildings.geometry.to_numpy(), raw.loc[buildings.bid].geometry.to_numpy()).all():
        raise ValueError("Building footprints or row order changed. Rebuild work.gpkg.")
    # Commissioning is preferable to construction or completion where recorded.
    years = raw[fields].apply(pd.to_numeric, errors="coerce")
    years = years.where((years >= 1900) & (years <= BASE) & (years % 1 == 0))
    return years.bfill(axis=1).iloc[:, 0]


def validate_order(dw, occupied, gers):
    web = json.loads((WEB / "dwellings.json").read_bytes())
    cols = web["cols"]
    points = dw.to_crs(4326).geometry
    expected = [(round(pt.x, 6), round(pt.y, 6), row.kind, row.blk, round(row.pop, 1))
                for pt, row in zip(points, dw.itertuples())]
    indices = [cols.index(k) for k in ("lon", "lat", "kind", "blk", "pop")]
    actual = [tuple(row[i] for i in indices) for row in web["rows"]]
    centers = np.r_[occupied.centroid.to_numpy(), gers.geometry.to_numpy()]
    kinds = np.r_[occupied.ug.to_numpy(), np.full(len(gers), "ger")]
    if (actual != expected or not np.array_equal(dw.did, np.arange(1, len(dw) + 1))
            or not np.array_equal(dw.kind, kinds)
            or not np.allclose(dw.pid, np.r_[occupied.pid, gers.pid], equal_nan=True)
            or not shapely.equals(dw.geometry.to_numpy(), centers).all()):
        raise ValueError("Dwelling inventory out of sync. Refresh the GIS and web layers.")


def main():
    buildings = layer("buildings", "bid", "hh", "ug", "pid")
    gers = layer("gers", "gid", "pid")
    dw = layer("dwellings", "did", "pid", "kind", "blk", "pop")
    occupied = buildings[buildings.hh > 0]
    validate_order(dw, occupied, gers)
    built = building_years(buildings)
    decision = parcel_years()

    def year(values, key):
        v = values.get(key)
        return int(v) if pd.notna(v) else None

    def building(row):
        return [int(row.bid), year(built, row.bid), year(decision, row.pid)]

    rows = [building(b) for b in occupied.itertuples()]
    rows += [[int(g.gid), None, year(decision, g.pid)] for g in gers.itertuples()]
    other = [building(b) for b in buildings[~(buildings.hh > 0)].itertuples()]
    payload = dict(version=1, base=BASE, rows=rows, other=other)
    out = WEB / "soil_history.json"
    out.write_text(json.dumps(payload, separators=(",", ":"), allow_nan=False), encoding="utf8")
    dated = sum(b is not None for _, b, _ in rows)
    proxy = sum(b is None and p is not None for _, b, p in rows)
    print(f"{len(rows)} dwellings, {dated} building dates, {proxy} parcel only, "
          f"{len(rows) - dated - proxy} unknown. {len(other)} other buildings.")


if __name__ == "__main__":
    main()
