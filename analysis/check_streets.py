"""Validate boundary topology, dwelling assignment and suitability after regeneration."""
import json
import numpy as np
import rasterio.features
import rasterio.transform
from common import ROOT, WEB, P, rd
from compare_streets import split_count

areas = rd("units")
blocks = rd("blocks")
assert areas.blk.is_unique and areas.name.is_unique and areas.geometry.is_valid.all()
assert set(areas.blk) == set(blocks.blk)
assert areas.area.min() >= 2499
domain = areas.union_all()
assert abs(areas.area.sum() - domain.area) < 1e-4
assert domain.difference(rd("boundary").union_all()).area < 1e-4
b, g, lots, dw = map(rd, ("buildings","gers","parcels","dwellings"))
for table in (b, g, lots, dw):
    assert table.blk.isin(areas.blk).all()
assert np.array_equal(dw.blk, np.r_[b[b.hh>0].blk,g.blk])
for key in ("hh","pop"):
    assert np.allclose(areas[key],dw.groupby("blk")[key].sum().reindex(areas.blk).fillna(0).values)
assert split_count(areas,b) == 0
assert split_count(areas,lots) <= 2
vacant = areas[areas.utype=="vacant"]
assert not vacant.empty and not vacant[["hh","n_bld","n_ger"]].values.any()
assert (vacant.site_ha <= vacant.area_ha).all() and (vacant.site_ha >= 0).all()
src = ROOT/"web/public/suit"
meta = json.loads((src/"meta.json").read_bytes())
transform = rasterio.transform.from_origin(meta["x0"],meta["y1"],meta["cell"],meta["cell"])
raster = rasterio.features.rasterize(zip(areas.to_crs(3857).geometry,areas.blk),
          out_shape=(meta["ny"],meta["nx"]),transform=transform,dtype="uint16")
assert np.array_equal(raster.ravel(),np.fromfile(src/"units.u16","<u2"))
web = json.loads((WEB/"units.geojson").read_bytes())
assert len(web["features"]) == len(areas)
assert {f["properties"]["blk"]: f["properties"]["utype"] for f in web["features"]} == dict(zip(areas.blk, areas.utype))
gross = b.groupby("blk").gfa.sum().reindex(areas.blk, fill_value=0)
gross += g.groupby("blk").size().reindex(areas.blk, fill_value=0) * P["pop"]["gerFootM2"]
factory = b.loc[b.ug=="industrial"].groupby("blk").gfa.sum().reindex(areas.blk, fill_value=0)
assert set(gross.index[factory > gross * P["industrialGfaShare"]]) == set(areas.loc[areas.utype=="industrial", "blk"])
# A ger or house on exclusively residential lots is sufficient, even in a small unit.
homes = set(g.blk) | set(b.loc[b.ug == "house", "blk"])
other_uses = set(b.loc[~b.ug.isin(["house", "aux"]), "blk"]) | set(lots.loc[~lots.grp.isin(["ger", "amin"]), "blk"])
residential = (homes & set(lots.blk)) - other_uses
assert residential <= set(areas.loc[areas.utype == "ger", "blk"])
assert set(areas.utype) - {"vacant"} <= set(P["densityNorm"])
print(f"{len(areas)} units, {domain.area/1e4:.2f} ha, {dw.hh.sum():.0f} households, "
      f"{vacant.site_ha.sum():.2f}/{vacant.area_ha.sum():.2f} vacant ha suitable")
