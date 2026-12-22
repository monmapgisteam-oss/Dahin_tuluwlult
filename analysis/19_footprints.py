"""Audit active footprints and overlay their actual area with the parcel inventory."""
import json
import geopandas as gpd
import numpy as np
import shapely as s
from common import WEB, ROOT, CRS, rd
from retention import retained_parcels


def audit(features, streets, obstacles, later):
    new = features[features.kind == "bld"]
    for geom in obstacles:
        assert new.intersection(geom).area.sum() < .0001
    for phase, dependency in later.items():
        for layer in (new, streets):
            rows = layer[(layer.phase <= phase) | (layer.zone == "vacant")]
            assert not rows.intersects(dependency).any(), ("later phase conflict", phase)
    for name, group in new.groupby("scen"):
        assert group.area.sum() - group.union_all().area < .0001, name


def main():
    parcels, b, g, kept, u, hz, features, streets = map(rd, (
        "parcels", "buildings", "gers", "keep_buildings", "units",
        "hazard", "scen_features", "scen_streets"))
    red = retained_parcels(parcels, b, g, kept)
    redev = set(u.loc[u.redev.astype(bool), "blk"])
    stay = b[b.bid.isin(kept.bid) | ~b.blk.isin(redev) | ~b.ug.isin(["house","aux"])]
    obstacles = [red.union_all(), stay.union_all(), hz[hz.kind == "flood"].union_all(),
                 g[~g.blk.isin(redev)].buffer(3).union_all()]
    later = {}
    for phase in [1,2]:
        pending = set(u.loc[u.redev.astype(bool) & (u.phase > phase), "blk"])
        later[phase] = s.union_all([b[b.blk.isin(pending)].union_all(),
            g[g.blk.isin(pending)].buffer(3).union_all(),
            parcels[parcels.blk.isin(pending) & parcels.grp.isin(["ger","amin"])].union_all()])
    audit(features, streets, obstacles, later)
    audit(gpd.read_file(WEB/"plans.geojson").to_crs(CRS),
          gpd.read_file(WEB/"plan_streets.geojson").to_crs(CRS), obstacles, later)
    inventory = json.loads((WEB / "screening.json").read_bytes())["assets"]
    p = {a["id"]: a for a in inventory if a["k"]=="p"}
    assert {i for i, a in p.items() if a["c1"]==2} == set(red.pid)
    def category(pid):
        a = p[pid]
        if a["c2"]==2 or not a["charge"] or a["blk"] not in redev:
            return 4
        return 1 if a["c1"]==0 else 2 if a["c2"]==0 else 3

    # Intersect exact UTM polygons in priority order. Never add overlapping claims twice.
    parcels["cat"] = parcels.pid.map(category)
    occupied = parcels[parcels.cat==4].union_all()
    masks = []
    for i in (3,2,1):
        part = parcels[parcels.cat==i].union_all().difference(occupied)
        occupied = occupied.union(part)
        masks.insert(0,part)
    footprints = features[features.kind=="bld"].copy()
    area = footprints.area.to_numpy()
    values = np.zeros((len(area),5))
    for i, geom in enumerate(masks):
        values[:,i] = footprints.intersection(geom).area
    values[:,3] = area - values.sum(axis=1)
    assert values[:,3].min() > -.001
    reserve = footprints.zone.values=="vacant"
    values[reserve,4] = footprints.loc[reserve].difference(parcels.union_all()).area
    values[reserve,3] -= values[reserve,4]
    assert values[:,3].min() > -.001
    assert np.allclose(values.sum(axis=1),area)
    footprints[["one","two","review","other","vacant"]] = values.clip(min=0)
    result = {}
    for name, group in footprints.groupby("scen"):
        by_unit = group.groupby("blk")[["one","two","review","other","vacant"]].sum().round(3)
        result[name] = {str(int(k)):row.tolist() for k,row in by_unit.iterrows()}
        print(name,len(group), (by_unit.sum()/10000).round(3).to_list())
    (ROOT/"web/src/config/planFootprints.json").write_text(
        json.dumps(result,allow_nan=False,separators=(",",":")),encoding="utf8")
    print("Verified", len(footprints), "footprints across five scenarios")


if __name__ == "__main__":
    main()
