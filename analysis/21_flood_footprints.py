"""21 · Үерийн симуляцид «үерт өртсөн барилга, гэр»-ийг зурахад хэрэгтэй хоёр файл.
  web/public/flood/bldpts.bin      — 20 байт/объект: int32 oid + float32 хайрцаг (метр, торын эхээс)
  web/public/flood/footprints.json — {oid: [height_m, rings (EPSG:3857, 0.1 м)]}
Барилга: oid = bid. Гэр: oid = 100000 + gid, 3.5 м радиустай 10 өнцөгт."""
import json, math, struct
from pathlib import Path
from pyproj import Transformer

WEB = Path(__file__).resolve().parents[1] / "web" / "public"
meta = json.load(open(WEB / "flood/meta.json", encoding="utf-8"))
X0, Y1 = meta["x0"], meta["y1"]
tr = Transformer.from_crs(4326, 3857, always_xy=True)
GER_OFFSET, GER_R, GER_H = 100000, 3.5, 3.0

recs, fps = [], {}
def add(oid, rings, h):
    xs = [x for r in rings for x, _ in r]; ys = [y for r in rings for _, y in r]
    recs.append(struct.pack("<i4f", oid, min(xs) - X0, Y1 - max(ys), max(xs) - X0, Y1 - min(ys)))
    fps[oid] = [round(h, 1), [[[round(x, 1), round(y, 1)] for x, y in r] for r in rings]]

for f in json.load(open(WEB / "data/buildings.geojson", encoding="utf-8"))["features"]:
    p, g = f["properties"], f["geometry"]
    polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
    rings = [[tr.transform(c[0], c[1]) for c in ring] for poly in polys for ring in poly]
    fl = p.get("floors") or 1
    add(int(p["bid"]), rings, (fl if 0 < fl < 80 else 1) * 3)

ng = 0
for f in json.load(open(WEB / "data/gers.geojson", encoding="utf-8"))["features"]:
    x, y = tr.transform(*f["geometry"]["coordinates"][:2])
    k = 1 / math.cos(math.radians(f["geometry"]["coordinates"][1]))      # 3857 масштаб
    ring = [(x + GER_R * k * math.cos(a * math.pi / 5), y + GER_R * k * math.sin(a * math.pi / 5)) for a in range(11)]
    add(GER_OFFSET + int(f["properties"]["gid"]), [ring], GER_H); ng += 1

(WEB / "flood/bldpts.bin").write_bytes(b"".join(recs))
json.dump(fps, open(WEB / "flood/footprints.json", "w", encoding="utf-8"), separators=(",", ":"))
print(f"барилга {len(recs) - ng}, гэр {ng}; footprints {(WEB / 'flood/footprints.json').stat().st_size // 1024} KB")
