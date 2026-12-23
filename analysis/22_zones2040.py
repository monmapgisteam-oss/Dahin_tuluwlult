"""22 · Хотын 2040 ерөнхий төлөвлөгөөний бүс (UB 2040UrbanLand) — одоогийн байдлыг бүсээр үнэлэх.
Эх: https://services.arcgis.com/HJzgwvlNIXssnQar/arcgis/rest/services/2040UrbanLand/FeatureServer/0 (нийтийн)
Гаралт: web/public/data/zones2040.geojson — төслийн хилээр тайрсан бүс бүрийн одоогийн FAR, BCR, нягтшил,
давхар ба 2040 зорилттой харьцуулсан оноо.

Оноо: нэгж талбарын (хэсгийн) үнэлгээтэй ЯГ ИЖИЛ арга — params.json-ийн 11 үзүүлэлт, жин, нормоор
(common.total_score). Үзүүлэлтийг бүс бүрийн өөрийн хилээр шууд бодно:
  FAR, BCR, нягтшил, ногоон (300 м орчмын м²/хүн), автобус/цэцэрлэг/сургууль/эмнэлэг 500 м дотор
  амьдрах хүн амын хувь (явган замын сүлжээгээр), гол зам хүртэлх зай, налуу (DSM), үерийн замын хувь.
FAR/BCR-ийн норм бүсийн төрлөөр (ТААМАГЛАЛ): ОС1-2 → гэр хороолол, ОС3-4 → орон сууц,
  АХ/ХҮ → холимог, ҮЙ → үйлдвэр, НДБ/СБ/ЭМ → нийтийн; бусад бүс (ИБ, ТЗБ, НБ, НӨБ, Нөөц) FAR/BCR нормгүй.
2040 зорилт (T_FAR, T_BCR …) онооонд орохгүй, зөвхөн лавлагаа.
"""
import json, urllib.parse, urllib.request
from pathlib import Path
import geopandas as gpd, numpy as np, pandas as pd

URL = "https://services.arcgis.com/HJzgwvlNIXssnQar/arcgis/rest/services/2040UrbanLand/FeatureServer/0/query"
WEB = Path(__file__).resolve().parents[1] / "web" / "public" / "data"
HH_SIZE, UTM = 3.5, 32648

bnd = gpd.read_file(WEB / "boundary.geojson").to_crs(4326)
x0, y0, x1, y1 = bnd.total_bounds
q = dict(where="1=1", geometry=f"{x0},{y0},{x1},{y1}", geometryType="esriGeometryEnvelope", inSR="4326",
         spatialRel="esriSpatialRelIntersects", outFields="Layer,Sub_zone,T_FAR,T_BCR,Pop_dens,T_store",
         returnGeometry="true", outSR="4326", f="geojson")
fc = json.load(urllib.request.urlopen(URL + "?" + urllib.parse.urlencode(q), timeout=90))
z = gpd.GeoDataFrame.from_features(fc["features"], crs=4326).to_crs(UTM)
z = gpd.overlay(z, bnd.to_crs(UTM)[["geometry"]], how="intersection", keep_geom_type=True)
z = z[z.area > 200].reset_index(drop=True)          # хилийн жижиг хэлтэрхий
z["zid"] = np.arange(1, len(z) + 1)
z["area_ha"] = z.area / 1e4

b = gpd.read_file(WEB / "buildings.geojson").to_crs(UTM)
g = gpd.read_file(WEB / "gers.geojson").to_crs(UTM)
b["pt"] = b.representative_point()
bj = gpd.sjoin(b.set_geometry("pt")[["fp", "gfa", "hh", "floors", "pt"]], z[["zid", "geometry"]], predicate="within")
gj = gpd.sjoin(g[["geometry"]], z[["zid", "geometry"]], predicate="within")
agg = bj.groupby("zid").agg(fp=("fp", "sum"), gfa=("gfa", "sum"), hh=("hh", "sum"), maxfl=("floors", "max"), nb=("fp", "size"))
agg["gers"] = gj.groupby("zid").size()
z = z.join(agg, on="zid").fillna({"fp": 0, "gfa": 0, "hh": 0, "maxfl": 0, "nb": 0, "gers": 0})
m2 = z.area_ha * 1e4
z["far"] = z.gfa / m2
z["bcr"] = z.fp / m2
z["pop"] = (z.hh + z.gers) * HH_SIZE
z["dens"] = z["pop"] / z.area_ha

# ── Нэгж талбартай ижил 11 үзүүлэлт, бүсийн хилээр
import runpy, sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import rd, P, score_ind, norm_for, total_score
GER = P["pop"]["gerFootM2"]
bl, gr, dw, fac, roads, green, hz = rd("buildings"), rd("gers"), rd("dwellings"), rd("facilities"), rd("roads"), rd("green"), rd("hazard")
z = z.set_geometry("geometry")
area = z.area
bb = gpd.sjoin(bl.assign(geometry=bl.representative_point())[["fp", "gfa", "geometry"]], z[["zid", "geometry"]], predicate="within").groupby("zid")[["fp", "gfa"]].sum()
gg = gpd.sjoin(gr.assign(geometry=gr.representative_point())[["geometry"]], z[["zid", "geometry"]], predicate="within").groupby("zid").size()
dz = gpd.sjoin(dw, z[["zid", "geometry"]], predicate="within").drop(columns="index_right")
fp = z.zid.map(bb.fp).fillna(0) + z.zid.map(gg).fillna(0) * GER
gfa = z.zid.map(bb.gfa).fillna(0) + z.zid.map(gg).fillna(0) * GER
pop = z.zid.map(dz.groupby("zid")["pop"].sum()).fillna(0)
suf = z.Layer.str.split("-").str[-1]
def ztype(c):
    if c in ("ОС1", "ОС2"): return "ger"
    if c in ("ОС3", "ОС4"): return "apt"
    if c.startswith("АХ") or c.startswith("ХҮ"): return "mixed"
    if c.startswith("ҮЙ"): return "industrial"
    if c in ("НДБ", "СБ", "ЭМ"): return "public"
    return None
z["ntype"] = suf.map(ztype)
resid = z.ntype.isin(["ger", "apt"]) | (pop >= 30)
z["i_far"] = (gfa / area).round(3)
z["i_bcr"] = (fp / area * 100).round(1)
z["i_density"] = (pop / (area / 1e4)).round(0).where(resid)
# ногоон: 300 м орчмын ногоон талбай ÷ мөн орчмын хүн ам
gu = green.union_all(); dsi = dw.sindex
gpp = []
for g in z.geometry:
    nb = g.buffer(300); pn = dw["pop"].values[dsi.query(nb, predicate="intersects")].sum()
    gpp.append(nb.intersection(gu).area / pn if pn > 0 else np.nan)
z["i_green"] = pd.Series(np.round(gpp, 2), index=z.index).where(resid)
# хүртээмж: 500 м дотор амьдрах хүн амын хувь; хүн амгүй бүсэд төв цэгийн явган зайгаар 0/100
walk = runpy.run_path(str(Path(__file__).resolve().parent / "16_benefits.py"))
graph = walk["network"](roads)
SRC = {k: fac[fac.ftype == k] for k in ["bus", "kinder", "school", "health"]}
cen = z.representative_point()
rt = np.asarray(walk["distances"](graph, [np.c_[v.geometry.x, v.geometry.y] for v in SRC.values()], np.c_[cen.x, cen.y]))
for i, k in enumerate(SRC):
    R = next(x["radius"] for x in P["indicators"] if x["id"] == k)
    d = dz[dz["d_" + k].notna()]
    cov = (d["pop"] * (d["d_" + k] <= R)).groupby(d.zid).sum() / d.groupby("zid")["pop"].sum().replace(0, np.nan) * 100
    cd = np.where(rt[:, i] < 0, np.nan, rt[:, i])
    z["i_" + k] = np.where(pop > 0, z.zid.map(cov), np.where(np.isnan(cd), np.nan, (cd <= R) * 100.0)).round(0)
z["i_arterial"] = cen.distance(roads[roads.cls == "arterial"].union_all()).round(0).values
# налуу: DSM-ийн налуугийн тор (хэсгийн 03_terrain-тай ижил утга), үер: үерийн замын зурвасын хувь
import rasterio.transform as rtf
from rasterio import features
SU = WEB.parent / "suit"; m = json.loads((SU / "meta.json").read_text(encoding="utf8"))
slope = np.fromfile(SU / "slope.f32", "<f4").reshape(m["ny"], m["nx"])
T = rtf.from_origin(m["x0"], m["y1"], m["cell"], m["cell"])
z3857 = z.to_crs(3857)
z["i_slope"] = [round(float(np.nanmean(slope[features.geometry_mask([g], slope.shape, T, invert=True, all_touched=True)])), 2) for g in z3857.geometry]
fzone = hz[hz.kind == "flood"].union_all()
z["i_flood"] = (z.geometry.intersection(fzone).area / area * 100).round(1)

IND = [i["id"] for i in P["indicators"] if not i.get("ref")]
def zscore(r):
    raw = {k: (None if pd.isna(r["i_" + k]) else float(r["i_" + k])) for k in IND}
    out = {"score": total_score(raw, r.ntype)}
    for c in ["urban", "logistic", "social", "hazard"]: out["s_" + c] = total_score(raw, r.ntype, [c])
    for i in P["indicators"]:
        if not i.get("ref"): out["sc_" + i["id"]] = score_ind(raw[i["id"]], norm_for(i, r.ntype))
    return pd.Series({k: (None if v is None else round(v)) for k, v in out.items()})
z = z.join(z.apply(zscore, axis=1))
out = z.rename(columns={"Layer": "code", "Sub_zone": "name"})[["zid", "code", "name", "area_ha", "T_FAR", "T_BCR", "Pop_dens", "T_store",
          "far", "bcr", "dens", "maxfl", "nb", "gers", "ntype", "score", "s_urban", "s_logistic", "s_social", "s_hazard",
          *["i_" + k for k in IND], *["sc_" + k for k in IND], "geometry"]].to_crs(4326)
for c, d in {"area_ha": 2, "far": 3, "bcr": 3, "dens": 1, "T_FAR": 2, "T_BCR": 2}.items(): out[c] = out[c].round(d)
out.to_file(WEB / "zones2040.geojson", driver="GeoJSON", COORDINATE_PRECISION=6)
w = (out.score * out.area_ha).sum() / out.area_ha.sum()
print(f"бүс {len(out)}, {out.area_ha.sum():.1f} га, талбайгаар жинлэсэн оноо {w:.0f}")
print(out.groupby("name").agg(n=("zid", "size"), ha=("area_ha", "sum"), score=("score", "mean")).round(1).sort_values("ha", ascending=False).to_string())
