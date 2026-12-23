"""06 · Экспорт: (1) GIS давхарга → outputs/gis/dahin_tuluwlult.gpkg (EPSG:32648, ArcGIS Pro-д шууд нээгдэнэ)
              (2) вэб апп-ын өгөгдөл → web/public/data/*.geojson (EPSG:4326). Хувийн мэдээлэл агуулахгүй."""
import json, shutil
import numpy as np, pandas as pd, geopandas as gpd
from shapely import set_precision
from common import *
from sansar_context import export_context

WEB.mkdir(parents=True, exist_ok=True); GIS.mkdir(parents=True, exist_ok=True)
B = rd("boundary"); BG = B.union_all()
u = rd("units"); parcels = rd("parcels"); bld = rd("buildings"); gers = rd("gers"); fac = rd("facilities"); roads = rd("roads")
green = rd("green"); hz = rd("hazard"); flow = rd("flow"); F = rd("scen_features"); S = rd("scen_streets"); Z = rd("scen_zones"); K = rd("keep_buildings"); dw = rd("dwellings")

redev_blk = set(u[u.redev].blk)
parcels["redev"] = parcels.grp.isin(["ger", "amin"]) & parcels.blk.isin(redev_blk)
bld["keep"] = bld.bid.isin(K.bid)
# хэсэг бүрд үлдэх (хадгалах) барилга — хувилбарын нягтшил, FAR, BCR-д шинэ барилгатай хамт тооцно
kb = bld[bld.keep].groupby("blk").agg(keep_hh=("hh", "sum"), keep_fp=("fp", "sum"), keep_gfa=("gfa", "sum")).round(0)
u = u.merge(kb, left_on="blk", right_index=True, how="left"); u[["keep_hh", "keep_fp", "keep_gfa"]] = u[["keep_hh", "keep_fp", "keep_gfa"]].fillna(0)
bld["redev"] = bld.blk.isin(redev_blk) & ~bld.keep & bld.ug.isin(["house", "aux"])
gers["redev"] = gers.blk.isin(redev_blk)
fac = fac[fac.distance(BG) <= 1300].copy(); fac["fac_id"] = np.arange(1, len(fac) + 1)
roads = roads[roads.intersects(BG.buffer(400))].copy(); roads["geometry"] = roads.geometry.intersection(BG.buffer(400))
green = green[green.intersects(BG.buffer(350))].copy()
F["gfa"] = (F.area * F.floors).round(0)

LAYERS = {"boundary": B, "units": u, "parcels": parcels, "buildings": bld, "gers": gers, "facilities": fac, "roads": roads, "green": green,
          "hazard": hz, "flow": flow, "scen_features": F, "scen_streets": S, "scen_zones": Z}
import shutil, pyogrio
gone = rd("buildings_gone") if "buildings_gone" in pyogrio.list_layers(WORK)[:, 0] else None
if gone is not None: LAYERS["buildings_gone"] = gone        # DSM-д өндөр илрээгүй (нураагдсан) суурь — ШАЛГАХ
if (ROOT / "data/dtm_5m.tif").exists(): shutil.copyfile(ROOT / "data/dtm_5m.tif", GIS / "dtm_5m.tif")
out = GIS / "dahin_tuluwlult.gpkg"
if out.exists(): out.unlink()
for n, g in LAYERS.items():
    g.to_file(out, layer=n, driver="GPKG")

def web(g, name, cols=None, prec=6):
    g = g.to_crs(4326)
    if cols: g = g[cols + ["geometry"]]
    g = g[~g.geometry.is_empty & g.geometry.notna()].copy()
    if name in {"scen","units","hazard"}: g.geometry = g.buffer(0)
    g["geometry"] = set_precision(g.geometry.values, 10 ** -prec)
    g = g[~g.geometry.is_empty]
    for c in g.columns:
        if c == "geometry": continue
        if g[c].dtype == "float64": g[c] = g[c].round(5 if c in ("area_ha","site_ha") else 3)
        elif g[c].dtype == bool: g[c] = g[c].astype(int)   # ArcGIS GeoJSONLayer-т 0/1
    (WEB / f"{name}.geojson").write_text(g.to_json(drop_id=True, na="null"), encoding="utf8")
    return len(g)

n = {}
n["boundary"] = web(B, "boundary")
n["units"] = web(u, "units", prec=7)
n["parcels"] = web(parcels, "parcels", ["pid", "grp", "landuse", "right", "status", "owner_type", "area", "n_bld", "n_ger", "n_house", "hh", "bcr", "far", "blk", "redev"])
n["buildings"] = web(bld, "buildings", ["bid", "ug", "name", "floors", "fl_known", "fp", "gfa", "hh", "blk", "keep", "redev"])
n["gers"] = web(gers, "gers", ["gid", "blk", "redev"])
n["facilities"] = web(fac, "facilities", ["fac_id", "ftype", "name", "sub", "src", "inside"])
n["roads"] = web(roads, "roads", ["hw", "cls", "name"])
if (ROOT / "data/dsm_1m.tif").exists():
    export_context(BG)
n["green"] = web(green, "green", ["kind", "name", "src"])
n["hazard"] = web(hz, "hazard"); n["flow"] = web(flow, "flow")
n["scen"] = web(F, "scen", ["scen", "zone", "zid", "kind", "role", "floors", "com", "lot", "blk", "phase", "slope", "area"])
n["scen_streets"] = web(S, "scen_streets", ["scen", "zone", "cls", "blk", "phase", "len"])
n["scen_zones"] = len(Z)  # 05 writes validated, simplified geometry

# суурьшлын цэг — хүртээмжийг вэбэд радиусаар дахин тооцоход (нягт массив)
d = dw.to_crs(4326)
dj = {"cols": ["lon", "lat", "blk", "pop", "kind", "bus", "kinder", "school", "health", "schoolpub", "healthfam", "approx"],
      "rows": [[round(g.x, 6), round(g.y, 6), int(b) if b == b else 0, round(p, 1), k, *[int(v) if v == v else -1 for v in r]]
               for g, b, p, k, r in zip(d.geometry, d.blk, d["pop"], d.kind, d[["d_bus", "d_kinder", "d_school", "d_health", "d_schoolpub", "d_healthfam","approx"]].values)]}
(WEB / "dwellings.json").write_text(json.dumps(dj, ensure_ascii=False), encoding="utf8")

terrain = json.loads((ROOT / "data/terrain_meta.json").read_text(encoding="utf8"))
bb = B.to_crs(4326).total_bounds
tot_pop = float(dw["pop"].sum())
meta = {
    "name": B.Name.iloc[0], "areaHa": round(BG.area / 1e4, 1), "unitAreaHa": round(u.area_ha.sum(), 1), "extent": [float(v) for v in bb],
    "counts": {"parcels": len(parcels), "parcelsRaw": 1488, "buildings": len(bld), "gers": len(gers), "units": len(u)},
    "pop": round(tot_pop), "hh": round(float(dw.hh.sum())),
    "hhByKind": {k: round(float(v)) for k, v in dw.groupby("kind").hh.sum().items()},
    "fp": round(float(u.fp.sum())), "gfa": round(float(u.gfa.sum())),
    "greenM2": round(float(green.clip(BG).area.sum())),
    "roadKm": {k: round(float(v) / 1000, 2) for k, v in rd("roads").clip(BG).length.groupby(rd("roads").cls).sum().items()},
    "facInside": {k: int(v) for k, v in fac[fac.inside].groupby("ftype").size().items()},
    "parcelStatus": {k: int(v) for k, v in parcels.status.value_counts().items()},
    "parcelGrp": {k: {"n": int(len(g)), "ha": round(float(g.area.sum()) / 1e4, 2)} for k, g in parcels.groupby("grp")},
    "floorsKnown": round(float(bld.fl_known.mean() * 100)),
    "floorsDsm": int((bld.fl_src == "DSM").sum()), "heightDsm": int(bld.h_dsm.notna().sum()), "buildingsGone": 0 if gone is None else len(gone),
    "terrain": terrain, "layers": n,
    "generated": pd.Timestamp.now().strftime("%Y-%m-%d %H:%M"),
}
(WEB / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf8")
print(json.dumps({k: v for k, v in meta.items() if k not in ("terrain", "layers")}, ensure_ascii=False))
import os
print({p.name: f"{p.stat().st_size / 1024:.0f} KB" for p in sorted(WEB.iterdir())}, "| gpkg", f"{out.stat().st_size / 1e6:.1f} MB")
