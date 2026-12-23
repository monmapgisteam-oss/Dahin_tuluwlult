"""Audit plan footprints against retained objects and overlay their actual area with the parcel inventory.

05_scenarios.py-ийн дараа. Талбай (A, B) бүрийн шинэ барилгыг үлдэх барилга, гэр, чөлөөлөхгүй нэгж талбар, үерийн зурвастай
тулгаж, ажлын давхарга болон вэбийн тоймлосон геометр хоёрыг шалгана. Гаралт (A талбай): web/src/config/planFootprints.json
— загвар → хэсэг → суурийн талбай [≤1 давхрын шалгуураар чөлөөлөх, ≤2 давхраар, эрх шалгах, бусад, талбаргүй сул газар], м²."""
import json
import geopandas as gpd
import numpy as np
import shapely as s
from common import WEB, ROOT, CRS, rd
from retention import retained_parcels

SITE_CAP = {"A": 0, "B": 1}      # 05_scenarios.py-тэй ижил: талбайд чөлөөлөх ангиллын (clr) дээд хязгаар


def audit(features, streets, obstacles, tolerance=.0001):
    """tolerance: зөвшөөрөх давхцал, м² (вэбийн файл 1e-7°-аар бөөрөнхийлөгдсөн)."""
    new = features[features.kind == "bld"]
    for site, geoms in obstacles.items():
        part = new[new.site == site]
        assert len(part), site
        for name, geom in geoms.items():
            assert part.intersection(geom).area.sum() < tolerance, (site, name)
        # Шинэ гудамжны зорчих хэсэг үлдэх барилга дайрахгүй.
        lanes = streets[(streets.site == site) & (streets.cls != "existing")]
        assert not lanes.intersects(geoms["buildings"]).any(), (site, "street through a retained building")
    for (name, site), group in new.groupby(["scen", "site"]):
        assert group.area.sum() - group.union_all().area < tolerance, (name, site)


def main():
    parcels, b, g, kept, u, hz, features, streets = map(rd, (
        "parcels", "buildings", "gers", "keep_buildings", "units",
        "hazard", "plan_features", "plan_streets"))
    land = json.loads((ROOT / "web/src/config/planLand.json").read_text(encoding="utf8"))["sites"]
    clr = gpd.read_file(WEB / "parcels.geojson", ignore_geometry=True)
    assert np.array_equal(clr.pid, parcels.pid)
    flood = hz[hz.kind == "flood"].union_all()
    obstacles = {site: {
        "buildings": b[~b.bid.isin(land[site]["gone"]["b"])].union_all(),
        "gers": g[~g.gid.isin(land[site]["gone"]["g"])].buffer(3).union_all(),
        "parcels": parcels[(clr.clr > cap).values].union_all(),
        "flood": flood,
    } for site, cap in SITE_CAP.items()}
    audit(features, streets, obstacles)
    audit(gpd.read_file(WEB / "plans.geojson").to_crs(CRS),
          gpd.read_file(WEB / "plan_streets.geojson").to_crs(CRS), obstacles, tolerance=1.0)
    red = retained_parcels(parcels, b, g, kept)
    inventory = json.loads((WEB / "screening.json").read_bytes())["assets"]
    p = {a["id"]: a for a in inventory if a["k"] == "p"}
    assert {i for i, a in p.items() if a["c1"] == 2} == set(red.pid)

    def category(pid):
        a = p[pid]
        if a["c2"] == 2 or not a["charge"]:
            return 4
        return 1 if a["c1"] == 0 else 2 if a["c2"] == 0 else 3

    # Intersect exact UTM polygons in priority order. Never add overlapping claims twice.
    parcels["cat"] = parcels.pid.map(category)
    occupied = parcels[parcels.cat == 4].union_all()
    masks = []
    for i in (3, 2, 1):
        part = parcels[parcels.cat == i].union_all().difference(occupied)
        occupied = occupied.union(part)
        masks.insert(0, part)
    footprints = features[(features.kind == "bld") & (features.site == "A")].copy()
    area = footprints.area.to_numpy()
    values = np.zeros((len(area), 5))
    for i, geom in enumerate(masks):
        values[:, i] = footprints.intersection(geom).area
    values[:, 3] = area - values.sum(axis=1)
    assert values[:, 3].min() > -.001
    # Сул хэсгийн талбаргүй газар дээрх суурийг тусад нь тоолно.
    reserve = footprints.blk.isin(u.loc[u.utype == "vacant", "blk"]).values
    values[reserve, 4] = footprints.loc[reserve].difference(parcels.union_all()).area
    values[reserve, 3] -= values[reserve, 4]
    assert values[:, 3].min() > -.001
    assert np.allclose(values.sum(axis=1), area)
    footprints[["one", "two", "review", "other", "vacant"]] = values.clip(min=0)
    result = {}
    for name, group in footprints.groupby("scen"):
        by_unit = group.groupby("blk")[["one", "two", "review", "other", "vacant"]].sum().round(3)
        result[name] = {str(int(k)): row.tolist() for k, row in by_unit.iterrows()}
        print(name, len(group), (by_unit.sum() / 10000).round(3).to_list())
    (ROOT / "web/src/config/planFootprints.json").write_text(
        json.dumps(result, allow_nan=False, separators=(",", ":")), encoding="utf8")
    print("Verified", int((features.kind == "bld").sum()), "footprints across five plans and two sites")


if __name__ == "__main__":
    main()
