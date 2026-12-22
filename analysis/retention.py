"""Shared parcel protection rule for screening and scenario generation."""
import shapely as s


def retained_parcels(parcels, buildings, gers, keep):
    """A uniquely linked lot occupied exclusively by protected buildings."""
    p, b = parcels.geometry.values, buildings.geometry.values
    i, j = s.STRtree(b).query(p, predicate="intersects")
    crossed = (parcels.pid.to_numpy()[i] != buildings.pid.to_numpy()[j])
    i, j = i[crossed], j[crossed]
    crossings = i[s.area(s.intersection(p[i], b[j])) > 1]
    protected = buildings.bid.isin(keep.bid)
    eligible = parcels.pid.isin(buildings.loc[protected, "pid"])
    eligible &= ~parcels.pid.isin(buildings.loc[~protected, "pid"])
    eligible &= ~parcels.pid.isin(gers.pid)
    eligible.iloc[crossings] = False
    return parcels[eligible]
