"""01 · OSM татах — зам, автобусны буудал, сургууль, цэцэрлэг, эмнэлэг, ногоон байгууламж.
Гадагш зөвхөн координатын хүрээ (bbox) илгээгдэнэ. Үр дүнг data/osm/-д кэшилнэ."""
import json, sys, urllib.request, urllib.parse, pathlib
import geopandas as gpd

ROOT = pathlib.Path(__file__).resolve().parents[1]
BOUND = "D:/Dahin tolovlolt project/Shine_suurishil.shp"
BUF_M = 1500  # үйлчилгээний радиусаас (≤1000 м) том хүрээ

b = gpd.read_file(BOUND).to_crs(32648)
box = b.buffer(BUF_M).to_crs(4326).total_bounds  # minx, miny, maxx, maxy
bbox = f"{box[1]:.5f},{box[0]:.5f},{box[3]:.5f},{box[2]:.5f}"
Q = f"""[out:json][timeout:120];
(
  way["highway"]({bbox});
  node["highway"="bus_stop"]({bbox});
  node["public_transport"~"platform|stop_position"]({bbox});
  nwr["amenity"~"^(school|kindergarten|hospital|clinic|doctors|pharmacy|college|university)$"]({bbox});
  nwr["healthcare"]({bbox});
  nwr["leisure"~"^(park|garden|playground|pitch)$"]({bbox});
  nwr["landuse"~"^(grass|recreation_ground|forest|village_green)$"]({bbox});
  nwr["shop"~"^(supermarket|convenience|mall)$"]({bbox});
);
out body geom;"""
out = ROOT / "data/osm/osm_raw.json"
for url in ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]:
    try:
        req = urllib.request.Request(url, data=urllib.parse.urlencode({"data": Q}).encode(), headers={"User-Agent": "urban-analysis-script/1.0"})
        raw = urllib.request.urlopen(req, timeout=180).read()
        d = json.loads(raw)
        out.write_bytes(raw)
        print("ok", url, len(d["elements"]), "elements", len(raw) // 1024, "KB")
        break
    except Exception as e:
        print("fail", url, e, file=sys.stderr)
else:
    sys.exit(1)
