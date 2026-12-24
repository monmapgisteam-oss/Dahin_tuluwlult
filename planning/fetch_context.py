"""Одоогийн дэд бүтцийн лавлах өгөгдөл → data/context.gpkg (EPSG:32648; git-д орохгүй).

  python -B planning/fetch_context.py

Эх сурвалж: analysis/22_zones2040.py-ийн ашигладаг нийтийн ArcGIS сервер. Төслийн хил + BUF м-ийн доторх объект.
Зөвхөн техникийн талбар авна — хүний нэр, утас, хаяг агуулсан баганыг хүсэлтэд оруулахгүй.
Шугам сүлжээний бүрэн бүтэн байдал баталгаагүй: голч нь эх сервер дээр тайлалгүй кодоор (d_code) байгаа. Холболтын цэгийг
УСУГ, УБДС, УБЦТС-ийн техникийн нөхцөлөөр баталгаажуулна.
"""
import json, pathlib, sys, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
import geopandas as gpd, pandas as pd
from shapely.geometry import MultiLineString, LineString, Point, Polygon
from shapely.ops import unary_union

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / "data/context.gpkg"
BASE = "https://services.arcgis.com/HJzgwvlNIXssnQar/arcgis/rest/services/"
CRS, BUF = 32648, 800

# давхарга: (сервис, дугаар, {эх талбар: нэр})
LAYERS = {
    "water_line": ("test_untility", 4, {"Diameter": "d_code", "TypeID": "type", "InstalledDate": "built", "ChannelDepth": "depth"}),
    "sewer_line": ("test_untility", 5, {"DiameterID": "d_code", "TypeID": "type", "InstalledDate": "built"}),
    "heat_line": ("test_untility", 6, {"Diameter": "d_code", "DesignationID": "rank", "TypeID": "type", "InstalledDate": "built", "ChannelDepth": "depth", "Location": "place"}),
    "sewer_manhole": ("test_untility", 2, {"CapHeight": "z_cap", "SWellTypeID": "type"}),
    "heat_chamber": ("test_untility", 3, {"CapHeight": "z_cap", "Description": "code"}),
    "transformer": ("Transformator", 23, {"Layer": "layer", "Elevation": "z"}),
    "power_pole": ("E_Pole", 26, {"Layer": "layer", "Elevation": "z"}),
    "hydrant": ("hydrant_and_build_risk", 0, {"Dugaar": "no", "Hydrant": "kind", "Daralt": "head"}),
    "street_light": ("UBRoad_2024", 5, {"capacity": "power", "year": "year"}),
    "road_axis": ("UBRoad_2024", 10, {"streetName": "name", "roadClassif": "cls", "roadGrade": "grade", "lnnumRd": "lanes", "rDrctNum": "dirs", "rdwayWidth": "width", "qAssesMnt": "state", "year": "year"}),
    "walkway": ("UBRoad_2024", 11, {"gdePlate": "tactile", "qAssesMnt": "state", "year": "year"}),
    "bikeway": ("UBRoad_2024", 12, {"qAssesMnt": "state", "year": "year"}),
    "drain": ("UBRoad_2024", 15, {"culvertType": "kind", "culDmtrM": "d_m", "numOFWell": "wells"}),
    "parking": ("UBRoad_2024", 7, {"formUse": "use", "year": "year"}),
    "school": ("niigmiin_ded_butets", 9, {"School_nam": "name", "Нийт_": "pupils", "ХҮЧИНЧАДАЛ": "seats"}),
    "school_private": ("niigmiin_ded_butets", 15, {"School_nam": "name", "хүчинчадал": "seats"}),
    "kinder": ("niigmiin_ded_butets", 11, {"Tsetserleg": "name", "Ххүчинчадал": "seats"}),
    "kinder_private": ("niigmiin_ded_butets", 13, {"kinder_nam": "name", "Хүүхд": "children", "Барил": "seats"}),
    "school_bzd": ("bzd_niigem2", 0, {"School_nam": "name", "Хүчин": "seats", "Нийт_": "pupils", "CAPACITY": "capacity", "Type_sch": "type"}),
    "kinder_bzd": ("bzd_niigem2", 1, {"Tsetserleg": "name", "Capa": "seats", "Хүүхд": "children", "Chadal": "capacity", "Type_ki": "type"}),
    "clinic": ("UB_Hospital", 1, {"Name": "name", "Odort_uzeh": "visits_day"}),
    "khoroo": ("BZD_projects", 3, {"KH_MON": "khoroo", "Area_ha": "ha", "a_all": "pop", "a_0_4": "a0_4", "a_5_9": "a5_9", "a_10_14": "a10_14", "a_15_19": "a15_19", "a_65_69": "a65_69", "a_70_plus": "a70", "Orh": "hh"}),
    "school_projects": ("School_new", 0, {"Ангилал": "kind", "Хүчин_чадал": "capacity", "Төрөл": "type", "Дуусах": "end"}),
    "road_projects": ("Ub_road_development_WFL1", 0, {"Төслийн_арга_хэмжээний_нэр": "name", "Urt_km": "km"}),
}


def query(service, layer, fields, env):
    url = urllib.parse.quote(f"{BASE}{service}/FeatureServer/{layer}/query", safe=":/")
    feats, off = [], 0
    while True:
        p = dict(where="1=1", geometry=",".join(f"{v:.1f}" for v in env), geometryType="esriGeometryEnvelope", inSR=CRS, outSR=CRS,
                 spatialRel="esriSpatialRelIntersects", outFields=",".join(fields), resultOffset=off, resultRecordCount=1000, f="json")
        for k in range(3):
            try:
                d = json.loads(urllib.request.urlopen(url, data=urllib.parse.urlencode(p).encode(), timeout=60).read())
                break
            except OSError as e:
                d = {"error": str(e)}
        if "error" in d:
            raise RuntimeError(f"{service}/{layer}: {d['error']}")
        feats += d["features"]; off += len(d["features"])
        if not d.get("exceededTransferLimit") or not d["features"]:
            return feats


def shape(g):
    if not g:
        return None
    if "x" in g:
        return Point(g["x"], g["y"]) if isinstance(g["x"], (int, float)) else None
    if "paths" in g:
        ls = [LineString([c[:2] for c in p]) for p in g["paths"] if len(p) > 1]
        return MultiLineString(ls) if len(ls) > 1 else ls[0] if ls else None
    return unary_union([Polygon([c[:2] for c in r]).buffer(0) for r in g["rings"] if len(r) > 3])


def main():
    x0, y0, x1, y1 = gpd.read_file(ROOT / "data/work.gpkg", layer="boundary").total_bounds
    env = (x0 - BUF, y0 - BUF, x1 + BUF, y1 + BUF)

    def one(item):
        name, (srv, lay, fields) = item
        rows = [{**{v: f["attributes"].get(k) for k, v in fields.items()}, "geometry": shape(f.get("geometry"))} for f in query(srv, lay, list(fields), env)]
        g = gpd.GeoDataFrame(rows, columns=[*fields.values(), "geometry"], geometry="geometry", crs=CRS)
        if "built" in g:                                    # эх талбар: 1970 оноос хойших миллисекунд
            g["built"] = pd.to_datetime(g.built, unit="ms", errors="coerce").dt.year
        return name, g[g.geometry.notna()].drop_duplicates()
    with ThreadPoolExecutor(6) as ex:
        res = list(ex.map(one, LAYERS.items()))
    tmp = OUT.with_suffix(".tmp.gpkg"); tmp.unlink(missing_ok=True)
    for name, g in res:
        print(f"{name:16s} {len(g):5d}", f"{g.length.sum() / 1000:6.1f} км" if len(g) and "Line" in g.geom_type.iloc[0] else "")
        if len(g):
            g.to_file(tmp, layer=name, driver="GPKG")
    tmp.replace(OUT)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    main()
