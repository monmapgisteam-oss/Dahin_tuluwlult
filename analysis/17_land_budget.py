"""Match planning exclusions and parcel screening to the live suitability grid."""
import json
import numpy as np
from rasterio.features import rasterize
from rasterio.transform import from_origin
from common import WEB, rd


def main():
    root = WEB.parent / "suit"
    m = json.loads((root / "meta.json").read_bytes())
    shape = m["ny"], m["nx"]
    transform = from_origin(m["x0"], m["y1"], m["cell"], m["cell"])
    mask = np.fromfile(root / "mask.u8", "u1").reshape(shape).astype(bool)

    def raster(geoms):
        if geoms.empty:
            return np.zeros(shape, bool)
        return rasterize(geoms.to_crs(3857), out_shape=shape, transform=transform,
                         dtype="uint8", all_touched=False).astype(bool)

    # Use the same masks as 05_scenarios. Roads, generated bridges between
    # units and the reserve buffer are excluded from this land inventory.
    units, zones, hazard, parcels = map(rd, ("units", "scen_zones", "hazard", "parcels"))
    floodway = raster(hazard.loc[hazard.kind == "flood", "geometry"].buffer(1))
    clear = mask & ~floodway
    ger = clear & raster(zones.loc[zones.zone == "ger", "geometry"]) & raster(units.loc[units.redev.astype(bool), "geometry"])
    reserve = clear & raster(zones.loc[zones.zone == "vacant", "geometry"]) & raster(units.loc[units.utype == "vacant", "geometry"])
    obj = json.loads((WEB / "screening.json").read_bytes())["assets"]
    states = {a["id"]: a for a in obj if a["k"] == "p"}
    assert set(states) == set(parcels.pid)
    # Each cell belongs to just one category. Conflicting or non-residential
    # claims take precedence, even if another polygon on top would qualify.
    def category(a):
        if a["c2"] == 2 or not a["charge"]:
            return 4
        return 1 if a["c1"] == 0 else 2 if a["c2"] == 0 else 3

    land = np.zeros(shape, dtype="u1")
    land[ger] = 4
    types = parcels.pid.map(lambda pid: category(states[pid]))
    for code in (1, 2, 3, 4):
        land[ger & raster(parcels.loc[types == code, "geometry"])] = code
    land[reserve & ~raster(parcels.geometry)] = 5
    assert not np.any(land[~mask])
    print("Excluded / one floor / two floors / review / other / reserve", np.bincount(land.ravel()))
    land.tofile(root / "land.u8")


if __name__ == "__main__":
    main()
