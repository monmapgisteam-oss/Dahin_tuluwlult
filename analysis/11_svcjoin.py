"""11 · Нийтэлсэн суурь өгөгдөл (FeatureServer) ↔ шинжилгээний үр дүнгийн холбоос.
Вэбапп барилга, гэр, нэгж талбарын геометрийг серверээс уншиж, шинжилгээний атрибутыг (давхар, хэсэг, ээлж …) энэ хүснэгтээр залгана.
Серверийн fid-ийг локал давхаргын мөртэй геометрээр нь тааруулна. 06_export-ийн дараа дахин ажиллуулна.
Parcel-аас зөвхөн fid + геометр асууна (хувь хүний талбар татахгүй).
Гаралт: web/public/data/svc_join.json  {b|g|p: {fid: {атрибут}}}"""
import json, os, re, sys, urllib.parse, urllib.request
import geopandas as gpd, numpy as np
from shapely.geometry import shape
from shapely import STRtree
from common import ROOT

def gis_base():
    """Серверийн хаяг: NEXT_PUBLIC_GIS_BASE орчны хувьсагч, эсвэл web/.env.local."""
    v = os.environ.get("NEXT_PUBLIC_GIS_BASE")
    env = ROOT / "web/.env.local"
    if not v and env.exists():
        m = re.search(r"^NEXT_PUBLIC_GIS_BASE=(.+)$", env.read_text(encoding="utf-8"), re.M)
        v = m and m.group(1).strip()
    if not v: sys.exit("NEXT_PUBLIC_GIS_BASE тохируулаагүй (web/.env.local) — эсвэл FeatureServer-ийн хаягийг аргументаар өг")
    return v.rstrip("/") + "/Hosted/Dahin_tuluwlult_suuri_data/FeatureServer"

BASE = (sys.argv[1] if len(sys.argv) > 1 else gis_base()).rstrip("/")
WEB = ROOT / "web/public/data"

def fetch(i):
    out, off = [], 0
    while True:
        q = urllib.parse.urlencode({"where": "1=1", "outFields": "fid", "returnZ": "false", "outSR": 32648, "orderByFields": "fid", "resultOffset": off, "resultRecordCount": 1000, "f": "geojson"})
        with urllib.request.urlopen(f"{BASE}/{i}/query?{q}", timeout=120) as r: fs = json.load(r)["features"]
        out += [(f["properties"]["fid"], shape(f["geometry"]).buffer(0)) for f in fs if f.get("geometry")]
        if len(fs) < 1000: return out
        off += 1000

def local(name):
    g = gpd.read_file(WEB / f"{name}.geojson").to_crs(32648)
    return g

def match(svc, loc, point=False):
    """локал мөр бүрд серверийн нэг fid: полигон — IoU хамгийн их; цэг — төвийн зай хамгийн бага. Нэг fid нэг л удаа."""
    geoms = [g.centroid if point else g for _, g in svc]; tree = STRtree(geoms); used, res, bad = set(), {}, 0
    for k, lg in enumerate(loc.geometry):
        best, score = None, 0.0
        for c in tree.query(lg.buffer(0.3) if point else lg):
            if c in used: continue
            sg = geoms[c]
            s = (1 / (1 + lg.distance(sg))) if point else (lg.intersection(sg).area / max(lg.union(sg).area, 1e-9))
            if s > score: best, score = c, s
        if best is None or score < (0.75 if point else 0.9): bad += 1; continue
        used.add(best); res[svc[best][0]] = k
    return res, bad

out = {}
for key, idx, name, point in (("p", 0, "parcels", False), ("g", 2, "gers", True), ("b", 3, "buildings", False)):
    svc, loc = fetch(idx), local(name)
    m, bad = match(svc, loc, point)
    props = loc.drop(columns="geometry").replace({np.nan: None}).to_dict("records")
    out[key] = {str(fid): props[k] for fid, k in m.items()}
    idc = {"p": "pid", "g": "gid", "b": "bid"}[key]
    same = sum(1 for fid, k in m.items() if props[k][idc] == fid)
    print(f"{name}: сервер {len(svc)}, локал {len(loc)}, таарсан {len(m)}, таараагүй локал {bad}, fid == {idc}: {same}")
json.dump(out, open(WEB / "svc_join.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print("→", WEB / "svc_join.json", round((WEB / "svc_join.json").stat().st_size / 1024), "KB")
