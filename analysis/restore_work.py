"""Завсрын өгөгдлийг (data/) репод хадгалсан гаралтаас сэргээнэ. Эх өгөгдөлгүй компьютерт төлөвлөлтийн
алхмуудыг (05, plan_grading, 10, 13, 16, 19) ажиллуулахад хэрэглэнэ. Байгаа файлыг дарж бичихгүй.

  data/work.gpkg      ← outputs/gis/dahin_tuluwlult.gpkg (EPSG:32648) + web/public/data/dwellings.json
  data/dtm_5m.tif     ← web/public/flood/dem.f32 (5 м DTM-ийг 6 м Меркатор торд буулгасан хуулбар)
  data/slope_5m.tif   ← web/public/suit/slope.f32 (хил дотор) + сэргээсэн DTM-ийн налуу (хилийн гадна)
  data/terrain_meta.json ← web/public/data/meta.json → terrain

ТААМАГЛАЛ: сэргээсэн DTM нь эх 5 м торыг 4 м орчим нарийвчлалтай дахин түүвэрлэсэн утга. Эх DSM байгаа
компьютерт 00_dsm → 03_terrain-ийг ажиллуулж жинхэнэ торыг ашиглана."""
import json
import numpy as np, geopandas as gpd, rasterio
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from scipy import ndimage as ndi
from common import ROOT, WORK, WEB, GIS, CRS, P

DATA = ROOT / "data"
SRC = GIS / "dahin_tuluwlult.gpkg"


def work():
    rd = lambda name: gpd.read_file(SRC, layer=name)
    units = rd("units").drop(columns=["keep_hh", "keep_fp", "keep_gfa"])
    buildings, parcels, gers = rd("buildings"), rd("parcels"), rd("gers")
    layers = {
        "boundary": rd("boundary"), "units": units, "blocks": units[["blk", "geometry"]],
        "parcels": parcels.drop(columns="redev"), "buildings": buildings.drop(columns=["keep", "redev"]),
        "gers": gers.drop(columns="redev"), "facilities": rd("facilities"), "roads": rd("roads"), "green": rd("green"),
        "hazard": rd("hazard"), "flow": rd("flow"), "keep_buildings": buildings.loc[buildings.keep, ["bid", "ug", "floors", "geometry"]],
        "buildings_gone": rd("buildings_gone"), "ctx_buildings": rd("buildings_detected"),
        "scen_features": rd("scen_features"), "scen_streets": rd("scen_streets"), "scen_zones": rd("scen_zones"),
    }
    # 02_prepare: сууцтай барилгын төв, дараа нь гэрийн цэг — dwellings.json-ийн мөрийн дараалалтай ижил.
    dj = json.loads((WEB / "dwellings.json").read_text(encoding="utf8"))
    rows = np.array(dj["rows"], dtype=object)
    col = lambda name: rows[:, dj["cols"].index(name)]
    homes = buildings[buildings.hh > 0]
    geometry = list(homes.centroid) + list(gers.geometry)
    assert len(geometry) == len(rows)
    assert list(col("kind")) == list(homes.ug) + ["ger"] * len(gers)
    assert np.array_equal(col("blk").astype(int), np.r_[homes.blk, gers.blk])
    dw = gpd.GeoDataFrame({"did": np.arange(1, len(rows) + 1), "kind": col("kind"), "blk": col("blk").astype(int),
                           "pop": col("pop").astype(float)}, geometry=geometry, crs=CRS)
    dw["hh"] = dw["pop"] / P["pop"]["hhSize"]
    lonlat = dw.to_crs(4326).geometry
    assert np.allclose(lonlat.x, col("lon").astype(float), atol=2e-6) and np.allclose(lonlat.y, col("lat").astype(float), atol=2e-6)
    for name in ("bus", "kinder", "school", "health", "schoolpub", "healthfam"):
        distance = col(name).astype(float)
        dw["d_" + name] = np.where(distance < 0, np.nan, distance)
    dw["approx"] = col("approx").astype(int)
    assert abs(dw.hh.sum() - json.loads((WEB / "meta.json").read_text(encoding="utf8"))["hh"]) < 1
    layers["dwellings"] = dw
    for name, frame in layers.items():
        frame.to_file(WORK, layer=name, driver="GPKG")
    print("work.gpkg:", ", ".join(f"{k} {len(v)}" for k, v in layers.items()))


def terrain():
    meta = json.loads((ROOT / "web/public/flood/meta.json").read_text(encoding="utf8"))
    cell = meta["res"] * meta["demF"]
    dem = np.fromfile(ROOT / "web/public/flood/dem.f32", "<f4").reshape(meta["demH"], meta["demW"])
    source = from_origin(meta["x0"], meta["y1"], cell, cell)
    with rasterio.Env():
        left, bottom, right, top = rasterio.warp.transform_bounds(3857, CRS, meta["x0"], meta["y1"] - cell * meta["demH"],
                                                                  meta["x0"] + cell * meta["demW"], meta["y1"])
    # UTM ба Меркатор торын хооронд ~1.5° эргэлттэй — хоосон булангаас зайлсхийж дотогш татна.
    pad = 220
    x0, y1 = np.ceil((left + pad) / 5) * 5, np.floor((top - pad) / 5) * 5
    width, height = int((right - pad - x0) // 5), int((y1 - bottom - pad) // 5)
    target = from_origin(x0, y1, 5, 5)
    dtm = np.full((height, width), np.nan, "float32")
    reproject(dem, dtm, src_transform=source, src_crs=3857, dst_transform=target, dst_crs=CRS,
              resampling=Resampling.bilinear, src_nodata=np.nan, dst_nodata=np.nan)
    assert np.isfinite(dtm).all()
    gy, gx = np.gradient(ndi.gaussian_filter(dtm.astype(float), 2), 5)
    slope = (np.hypot(gx, gy) * 100).astype("float32")
    # Хил дотор тохиромжийн үнэлгээнд хэрэглэсэн налуугийн торыг (эх 5 м торын хуулбар) авна.
    sm = json.loads((ROOT / "web/public/suit/meta.json").read_text(encoding="utf8"))
    inner = np.fromfile(ROOT / "web/public/suit/slope.f32", "<f4").reshape(sm["ny"], sm["nx"])
    exact = np.full_like(slope, np.nan)
    reproject(inner, exact, src_transform=from_origin(sm["x0"], sm["y1"], sm["cell"], sm["cell"]), src_crs=3857,
              dst_transform=target, dst_crs=CRS, resampling=Resampling.bilinear, src_nodata=np.nan, dst_nodata=np.nan)
    slope = np.where(np.isfinite(exact), exact, slope)
    profile = dict(driver="GTiff", height=height, width=width, count=1, dtype="float32", crs=f"EPSG:{CRS}",
                   transform=target, compress="deflate")
    for name, grid in (("dtm_5m.tif", dtm), ("slope_5m.tif", slope)):
        with rasterio.open(DATA / name, "w", **profile) as dst:
            dst.write(grid, 1)
    meta = json.loads((WEB / "meta.json").read_text(encoding="utf8"))["terrain"]
    (DATA / "terrain_meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf8")
    print(f"dtm_5m.tif {width}×{height}, {np.nanmin(dtm):.1f}–{np.nanmax(dtm):.1f} м")


if __name__ == "__main__":
    DATA.mkdir(exist_ok=True)
    if WORK.exists():
        print("data/work.gpkg байна — хөндөөгүй")
    else:
        work()
    if (DATA / "dtm_5m.tif").exists():
        print("data/dtm_5m.tif байна — хөндөөгүй")
    else:
        terrain()
