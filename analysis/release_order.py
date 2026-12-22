"""A cross-boundary proposal depends on the last lot that will be released."""
import geopandas as gpd
import pandas as pd
import shapely as s


def release_constraints(units, buildings, gers, parcels):
    phases = units.loc[units.redev.astype(bool)].set_index("blk").phase
    dependencies = []
    for layer, setback in ((buildings[buildings.ug.isin(["house", "aux"])], .3),
                            (gers, 3.2), (parcels[parcels.grp.isin(["ger","amin"])], .15)):
        part = layer.loc[layer.blk.isin(phases.index), ["geometry","blk"]].copy()
        part["phase"] = part.blk.map(phases)
        part.geometry = part.buffer(setback)
        dependencies.append(part)
    return gpd.GeoDataFrame(pd.concat(dependencies, ignore_index=True), crs=units.crs)


def delay_proposals(features, streets, dependencies):
    tree = s.STRtree(dependencies.geometry.values)
    for layer in (features, streets):
        # A long street is commissioned after the last affected parcel.
        # For contiguous phases we retain the point-based block assignment.
        i, j = tree.query(layer.geometry.values, predicate="intersects")
        late = (layer.zone.values[i] == "ger") & (dependencies.phase.values[j] > layer.phase.values[i])
        i, j = i[late], j[late]
        if not len(i):
            continue
        overlap = s.intersection(layer.geometry.values[i], dependencies.geometry.values[j])
        pairs = pd.DataFrame({"row":i, "phase":dependencies.phase.values[j], "blk":dependencies.blk.values[j],
                              "size":s.area(overlap) if layer is features else s.length(overlap)})
        chosen = pairs.sort_values(["row","phase","size","blk"]).drop_duplicates("row", keep="last")
        ix = layer.index[chosen.row.to_numpy()]
        layer.loc[ix,"phase"] = chosen.phase.to_numpy()
        layer.loc[ix,"blk"] = chosen.blk.to_numpy()
