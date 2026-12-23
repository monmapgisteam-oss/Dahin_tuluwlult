"""20 · Чөлөөлсөн газрын хувилбар (Талбай сонгох).
A: сул газар + чөлөөлөх боломжтой (ногоон)        — хадгалах, нягтлах талбар/барилгыг хасна
B: сул газар + чөлөөлөх боломжтой + нягтлах (шар) — зөвхөн хадгалах талбар/барилгыг хасна
Барилгын суурийг 3 м-ийн зайтайгаар хасна. Гаралт: web/public/data/cleared.geojson"""
import json
import geopandas as gpd
from shapely.ops import unary_union
from common import CRS, ROOT, WEB

rd = lambda n: gpd.read_file(WEB / (n + ".geojson")).to_crs(CRS)
bnd = unary_union(rd("boundary").geometry)
par, bld = rd("parcels"), rd("buildings")
out = []
options = {}
for key, name, drop in (("A", "Сул болон чөлөөлж болох газар", (1, 2)), ("B", "Нягтлах газрыг оруулсан хувилбар", (2,))):
    cut = unary_union(list(par[par.clr.isin(drop)].geometry) + list(bld[bld.clr.isin(drop)].geometry.buffer(3)))
    g = bnd.difference(cut).buffer(0)
    # 200 м²-аас жижиг хэлтэрхийг хаяна
    parts = [p for p in getattr(g, "geoms", [g]) if p.area >= 200]
    g = unary_union(parts)
    options[key] = g
    ha = g.area / 1e4
    out.append({"key": key, "kind": "free", "name": name, "area_ha": round(ha, 2), "share": round(ha / (bnd.area / 1e4), 4), "parts": len(parts), "geometry": g})
    m = bnd.difference(g).buffer(0)   # чөлөөлөхгүй газар — газрын зурагт саарал далдлага
    out.append({"key": key, "kind": "mask", "name": "Чөлөөлөхгүй газар", "area_ha": round(m.area / 1e4, 2), "share": round(m.area / bnd.area, 4), "parts": len(getattr(m, "geoms", [m])), "geometry": m})
    print(key, name, f"{ha:.1f} га / {bnd.area/1e4:.1f} га", len(parts), "хэсэг")

# B includes A. Draw only the increment in amber, without counting overlapping
# parcel and building buffers twice. Keep the two full polygons for GIS use.
base, expanded = options["A"], options["B"]
assert base.difference(expanded).area < 0.01
review = expanded.difference(base)
if not review.is_empty:
    out.append({"key": "B", "kind": "review", "name": "Нягтлах газар", "area_ha": round(review.area / 1e4, 2),
                "share": round(review.area / bnd.area, 4), "parts": len(getattr(review, "geoms", [review])), "geometry": review})
gpd.GeoDataFrame(out, crs=CRS).to_crs(4326).to_file(WEB / "cleared.geojson", driver="GeoJSON", COORDINATE_PRECISION=7)
summary = {key: round(geom.area / 1e4, 4) for key, geom in options.items()}
summary["total"] = round(bnd.area / 1e4, 4)
(ROOT / "web/src/config/cleared.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf8")
