"""02 · Суурь боловсруулалт: нэгж талбар цэвэрлэх, барилга ангилах, OSM задлах, хэсэг (блок) үүсгэх, өрх/хүн ам.
Хувийн мэдээлэл (нэр, РД, утас) ЭНД хасагдана — дараагийн шатуудад дамжихгүй."""
import json, re
import numpy as np, pandas as pd, geopandas as gpd
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon, MultiPolygon
from shapely.ops import unary_union, polygonize
from common import *

pp = P["pop"]
B = gpd.read_file(BOUND).to_crs(CRS)
BG = B.union_all().buffer(0)
wr(B[["Name", "Area_ga", "geometry"]], "boundary")

# ───────── Нэгж талбар ─────────
p = gpd.read_file(SHP / "Parcel.shp"); p["geometry"] = p.geometry.buffer(0)
PRI = {"Хүчинтэй": 0, "Шинэчлэх": 1, "Төсөл": 2, "Гэрээний хугацаа дууссан": 4, "Цуцалсан": 5, "Цуцлагдсан": 5}
p["pri"] = p.descriptio.map(lambda v: PRI.get(v, 3) if isinstance(v, str) else 3)
p = p.sort_values(["pri", "decision_d"], ascending=[True, False]).reset_index(drop=True)
keep, geoms = [], []
for i, g in enumerate(p.geometry):  # давхардсан талбараас хүчинтэй, шинийг нь үлдээнэ
    if g.is_empty or g.area < 5: continue
    ov = sum(g.intersection(geoms[j]).area for j in STRtree(geoms).query(g)) if geoms else 0
    if ov / g.area < 0.5: keep.append(i); geoms.append(g)
p = p.loc[keep].reset_index(drop=True)

def pgroup(lu):
    lu = lu or ""
    if lu.startswith("Гэр,"): return "ger"
    if lu.startswith("Амины"): return "amin"
    if "нийтийн орон сууц" in lu or lu.startswith("Үйлчилгээтэй орон сууц"): return "apt"
    if re.search("Худалдаа|оффис|Шатахуун|Автом|Автотээвр|Авто тээвр|зогсоол", lu): return "commercial"
    if re.search("Төрийн|Боловсрол|Эрүүл|спорт|шашн|Сүм|Нийтийн эзэмшл|талбай", lu): return "public"
    if re.search("Үйлдвэрлэл|Агуулах|Аж, ахуй|ХАА|Зоорь", lu): return "industrial"
    return "infra"
STATUS = {0: "Хүчинтэй", 1: "Шинэчлэх", 2: "Төсөл", 3: "Тодорхойгүй", 4: "Хугацаа дууссан", 5: "Цуцлагдсан"}
parcels = gpd.GeoDataFrame({
    "pid": np.arange(1, len(p) + 1), "parcel_id": p.parcel_id, "landuse": p.landuse_de, "grp": p.landuse_de.map(pgroup),
    "right": p.rigth_type, "status": p.pri.map(STATUS), "owner_type": p.person_typ.map(lambda v: "Иргэн" if v == 10 else "Хуулийн этгээд/бусад"),
    "area": p.geometry.area.round(1)}, geometry=p.geometry, crs=CRS)

# ───────── Барилга ─────────
b = gpd.read_file(SHP / "Building.shp").to_crs(CRS); b["geometry"] = b.geometry.buffer(0)
b = b[b.geometry.area > 2].reset_index(drop=True)
b["bid"] = np.arange(1, len(b) + 1); b["fp"] = b.geometry.area
fl = pd.to_numeric(b.niit_dav, errors="coerce")
b["fl_known"] = fl.notna(); b["floors"] = fl.fillna(1).clip(lower=1)
# DSM байвал: барилгын өндөр → давхар нь бүртгэлд байхгүй барилгын давхрыг өндрөөс тооцно (ТААМАГЛАЛ: common.FLOOR_FIT)
_g = gpd.read_file(SHP / "Ger.shp").set_crs(CRS, allow_override=True)
hd = building_heights(b, _g)
b["h_dsm"] = hd if hd is not None else np.nan
b["fl_src"] = np.where(b.fl_known, "бүртгэл", "таамаг")
if hd is not None:
    est = np.maximum(1, np.round((b.h_dsm - FLOOR_FIT[0]) / FLOOR_FIT[1]))
    v = b.fl_known & (b.h_dsm > 1.5)
    print(f"DSM өндөр: {b.h_dsm.notna().sum()}/{len(b)} барилга · бүртгэлийн давхартай тулгахад яг таарсан {(est[v] == b.floors[v]).mean() * 100:.0f}%, ±1 давхарт {((est[v] - b.floors[v]).abs() <= 1).mean() * 100:.0f}% (n={v.sum()})")
    m = ~b.fl_known & b.h_dsm.notna()
    b.loc[m, "floors"] = est[m]; b.loc[m, "fl_src"] = "DSM"
    b["no_bld"] = b.h_dsm < 1.0          # ШАЛГАХ: DSM-д өндөр илрээгүй суурь (нураагдсан, эсвэл хашаа/суурь/саравч)
    # Ортофотогоор түүвэрлэн шалгахад эдгээр нь нураагдсан/хоосон талбай байсан → 25 м²-аас том бол одоогийн байдлын тооцооноос хасаж, тусдаа давхаргад үлдээнэ (ШАЛГАХ).
    # 25 м²-аас жижиг суурьт 1 м DSM найдваргүй тул хэвээр үлдээнэ.
    gm = b.no_bld & (b.fp >= 25)
    gone = gpd.GeoDataFrame({"bid": b.bid[gm], "use_src": b.zoriulalt[gm], "fp": b.fp[gm].round(1), "h_dsm": b.h_dsm[gm]}, geometry=b.geometry[gm], crs=CRS)
    b = b[~gm].reset_index(drop=True)
    print(f"давхрыг DSM-ээс нөхсөн {m.sum()} · DSM-д байхгүй (нураагдсан) барилга {len(gone)} ({gone.fp.sum() / 1e4:.2f} га суурь) → тооцооноос хассан")
else:
    b["no_bld"] = False; gone = gpd.GeoDataFrame({"bid": [], "use_src": [], "fp": [], "h_dsm": []}, geometry=[], crs=CRS)
pt = gpd.GeoDataFrame(b[["bid"]], geometry=b.representative_point(), crs=CRS)
j = gpd.sjoin(pt, parcels[["pid", "grp", "geometry"]], how="left", predicate="within")
j = j[~j.index.duplicated()]
b["pid"] = j.pid.values; b["pgrp"] = j.grp.fillna("none").values

def ugroup(r):
    z = r.zoriulalt if isinstance(r.zoriulalt, str) else ""
    nm = r.bar_ner if isinstance(r.bar_ner, str) else ""
    if z.startswith("Амины") or z.startswith("Үйлчилгээтэй амины"): return "house"
    if z.startswith("Орон сууц"): return "apt"
    if z.startswith("Үйлчилгээтэй орон сууц"): return "mixedres"
    if re.search("зогсоол|Гараж", z): return "aux" if r.pgrp in ("ger", "amin", "none") and r.fp < 150 else "commercial"
    if re.search("сургуул|Цэцэрлэг|сургалт", z, re.I): return "edu"
    if z.startswith("Эмнэлг"): return "health"
    if re.search("төрийн|Соёл|спорт|Сүм|Харуул", z, re.I): return "public"
    if re.search("контор|Үйлчилгээ|Зочид|Банк|Шатахуун|Авто үйлч|Халуун ус", z): return "commercial"
    if re.search("Үйлдвэр|Агуулах|Хүлэмж|зуух|Зоор|худаг", z, re.I): return "industrial"
    # ангилалгүй («Барилга», хоосон) — нэгж талбар, хэмжээгээр
    if r.pgrp in ("ger", "amin", "none"):
        if r.floors >= 4 and r.fp >= 250: return "apt" if r.pgrp != "none" else "commercial"
        if r.fp >= pp["houseMinM2"] and r.fp <= (400 if r.pgrp != "none" else 250): return "house"
        return "aux" if r.fp < pp["houseMinM2"] else "other"  # том, ангилалгүй, талбаргүй → тодорхойгүй
    if r.pgrp == "apt": return "apt" if r.fp >= 200 else "aux"
    return {"commercial": "commercial", "public": "public", "industrial": "industrial"}.get(r.pgrp, "other")
b["ug"] = b.apply(ugroup, axis=1)
b["gfa"] = b.fp * b.floors
# өрх: байшин 1; орон сууц = ашигтай талбай / дундаж байр
res_gfa = np.where(b.ug == "apt", b.gfa, np.where(b.ug == "mixedres", b.fp * (b.floors - 1).clip(lower=1), 0))
b["res_gfa"] = np.where(b.ug == "house", b.gfa, res_gfa)
b["hh"] = np.where(b.ug == "house", 1.0, np.round(res_gfa * pp["aptNetRatio"] / pp["aptUnitM2"]))
b["name"] = b.bar_ner.where(b.ug.isin(["edu", "health", "public", "commercial", "apt", "mixedres"]))
buildings = b[["bid", "ug", "zoriulalt", "name", "floors", "fl_known", "fl_src", "h_dsm", "no_bld", "fp", "gfa", "res_gfa", "hh", "pid", "pgrp", "geometry"]].rename(columns={"zoriulalt": "use_src"})

# ───────── Гэр (илрүүлэлтийн хайрцаг → төв цэг, суурь ≈ gerFootM2) ─────────
g = gpd.read_file(SHP / "Ger.shp").set_crs(CRS, allow_override=True)
gers = gpd.GeoDataFrame({"gid": np.arange(1, len(g) + 1), "conf": g.Confidence.round(0)}, geometry=g.centroid, crs=CRS)
gj = gpd.sjoin(gers, parcels[["pid", "grp", "geometry"]], how="left", predicate="within"); gj = gj[~gj.index.duplicated()]
gers["pid"] = gj.pid.values; gers["pgrp"] = gj.grp.fillna("none").values

# ───────── OSM ─────────
els = json.loads((ROOT / "data/osm/osm_raw.json").read_text(encoding="utf8"))["elements"]
def lonlat(e):
    if e["type"] == "node": return [(e["lon"], e["lat"])]
    if "geometry" in e: return [(q["lon"], q["lat"]) for q in e["geometry"]]
    if "bounds" in e:
        q = e["bounds"]; return [((q["minlon"] + q["maxlon"]) / 2, (q["minlat"] + q["maxlat"]) / 2)]
    return []
roads, pois, greens = [], [], []
for e in els:
    t = e.get("tags", {}); c = lonlat(e)
    if not c: continue
    hw = t.get("highway")
    if e["type"] == "way" and hw and hw != "bus_stop" and len(c) > 1 and t.get("area") != "yes":
        roads.append({"hw": hw.replace("_link", ""), "name": t.get("name"), "geometry": LineString(c)})
        continue
    am, hc, nm = t.get("amenity", ""), t.get("healthcare", ""), t.get("name") or ""
    ctr = Point(np.mean([q[0] for q in c]), np.mean([q[1] for q in c]))
    if hw == "bus_stop" or t.get("public_transport") == "platform":
        pois.append({"ftype": "bus", "name": nm, "sub": "", "src": "OSM", "geometry": ctr})
    elif am == "kindergarten" and not re.search("сургалтын төв", nm):
        pois.append({"ftype": "kinder", "name": nm, "sub": "төрийн" if re.search(r"\d+", nm) else "тодорхойгүй", "src": "OSM", "geometry": ctr})
    elif am == "school":
        if re.search("English|хэлний|language|сургалтын|нугарал|Агентлаг|академи|их сургууль|дээд|коллеж|Коосэн|МСУТ|хөгжлийн төв|Study|Talk|Expats|Book|Shine uye|Биеийн тамир", nm, re.I): continue
        pois.append({"ftype": "school", "name": nm, "sub": "төрийн" if re.search(r"\d+-р|дугаар", nm) else "хувийн/бусад", "src": "OSM", "geometry": ctr})
    elif am in ("hospital", "clinic", "doctors") or hc in ("hospital", "clinic", "doctor", "centre"):
        if re.search("шүдний|dent|лазер|laser|Агентлаг|сур$", nm, re.I): continue
        fam = re.search("өрхийн|ӨЭМТ|Local GP|Өрх", nm) or am == "doctors" or "general" in t.get("healthcare:speciality", "")
        pois.append({"ftype": "health", "name": nm, "sub": "өрхийн" if fam else "эмнэлэг", "src": "OSM", "geometry": ctr})
    if e["type"] == "way" and len(c) > 3 and c[0] == c[-1] and (t.get("leisure") in ("park", "garden", "playground") or t.get("landuse") in ("grass", "recreation_ground", "forest", "village_green")):
        greens.append({"kind": t.get("leisure") or t.get("landuse"), "name": nm, "src": "OSM", "geometry": Polygon(c)})
roads = gpd.GeoDataFrame(roads, crs=4326).to_crs(CRS)
pois = gpd.GeoDataFrame(pois, crs=4326).to_crs(CRS)
greens = gpd.GeoDataFrame(greens, crs=4326).to_crs(CRS)
# автобусны буудал: stop + platform давхардал 40 м дотор нэг
bus = pois[pois.ftype == "bus"].reset_index(drop=True)
u = bus.buffer(20).union_all(); u = list(u.geoms) if u.geom_type == "MultiPolygon" else [u]
bus = gpd.GeoDataFrame({"ftype": "bus", "name": [bus[bus.within(q)].name.replace("", np.nan).dropna().head(1).squeeze() if bus[bus.within(q)].name.replace("", np.nan).notna().any() else "" for q in u],
                        "sub": "", "src": "OSM"}, geometry=[q.centroid for q in u], crs=CRS)
fac = pois[pois.ftype != "bus"]
# барилгын бүртгэлээс хил доторх нийгмийн барилга (OSM-д байхгүйг нөхнө)
reg = []
for r in b.itertuples():
    nm = r.bar_ner if isinstance(r.bar_ner, str) else ""; z = r.zoriulalt if isinstance(r.zoriulalt, str) else ""
    if r.fp < 100: continue
    if "Цэцэрлэг" in z or re.search("цэцэрлэг", nm, re.I): ty, sub = "kinder", "тодорхойгүй"
    elif re.search("дунд сургууль|элит сургууль|МК сургууль", nm): ty, sub = "school", "хувийн/бусад"
    elif z.startswith("Эмнэлг"): ty, sub = "health", "эмнэлэг"
    else: continue
    reg.append({"ftype": ty, "name": nm, "sub": sub, "src": "Барилгын бүртгэл", "geometry": r.geometry.centroid})
reg = gpd.GeoDataFrame(reg, crs=CRS)
reg = reg[[not ((fac.ftype == r.ftype) & (fac.distance(r.geometry) < 80)).any() for r in reg.itertuples()]]
reg = reg[~reg.duplicated(["ftype", "name"])]
fac = pd.concat([fac, reg, bus], ignore_index=True)
fac = fac[~fac.geometry.is_empty & fac.geometry.notna()].reset_index(drop=True)
fac["inside"] = fac.within(BG)
fac["fid"] = np.arange(1, len(fac) + 1)
wr(fac, "facilities")
roads = roads[roads.intersects(BG.buffer(1700))].reset_index(drop=True)
roads["cls"] = roads.hw.map(lambda h: "arterial" if h in ("trunk", "primary", "secondary", "tertiary") else "local" if h in ("residential", "unclassified", "living_street") else "service" if h == "service" else "walk")
wr(roads, "roads")
# ногоон: OSM + кадастрын «ногоон байгууламж»
cg = parcels[parcels.landuse.str.contains("ногоон байгууламж", case=False, na=False)]
greens = pd.concat([greens, gpd.GeoDataFrame({"kind": ["cadastre"] * len(cg), "name": [""] * len(cg), "src": ["Кадастр"] * len(cg)}, geometry=cg.geometry.values, crs=CRS)], ignore_index=True)
greens["geometry"] = greens.geometry.buffer(0)
greens = greens[greens.intersects(BG.buffer(600))].reset_index(drop=True)
wr(greens, "green")

# ───────── Хэсэг (блок): хил − гудамжны зурвас ─────────
rw = P["roadWidth"]
drv = roads[roads.hw.isin(rw.keys())]
strip = unary_union([r.geometry.buffer(rw[r.hw] / 2, cap_style="flat") for r in drv.itertuples()] +
                    [r.geometry.buffer(rw[r.hw] / 2) for r in drv.itertuples() if r.hw in ("trunk", "primary", "secondary", "tertiary")])
raw = BG.difference(strip)
polys = [q for q in (raw.geoms if raw.geom_type == "MultiPolygon" else [raw]) if q.area > 50]
polys = [q.buffer(-1.5).buffer(1.5) for q in polys]
polys = [x for q in polys for x in (q.geoms if q.geom_type == "MultiPolygon" else [q]) if x.area > 50]
big = [q for q in polys if q.area >= P["blockMinM2"]]; small = [q for q in polys if q.area < P["blockMinM2"]]
for q in sorted(small, key=lambda x: -x.area):  # жижиг хэлтэрхийг хамгийн урт хил залгаа блокт нийлүүлнэ
    best, bl = None, 0
    for i, t in enumerate(big):
        if t.distance(q) < rw["residential"] + 2:
            L = q.buffer(rw["residential"] + 2).intersection(t.boundary).length
            if L > bl: best, bl = i, L
    if best is not None and q.area > 300:
        m = unary_union([big[best], q]).buffer(rw["residential"] / 2 + 1.5).buffer(-(rw["residential"] / 2 + 1.5))
        big[best] = max(m.geoms, key=lambda x: x.area) if m.geom_type == "MultiPolygon" else m
# том блокыг ~cell м тороор дотор нь хувааж нэгэн төрлийн «хэсэг» болгоно
from shapely.geometry import box
CELL, PIECE_MIN = P["cellM"], P["pieceMinM2"]
units = []
for qi, q in enumerate(big):
    if q.area <= P["blockSplitM2"]:
        units.append((qi, q)); continue
    x0, y0, x1, y1 = q.bounds
    nx, ny = max(1, round((x1 - x0) / CELL)), max(1, round((y1 - y0) / CELL))
    sx, sy = (x1 - x0) / nx, (y1 - y0) / ny
    pcs = []
    for i in range(nx):
        for k in range(ny):
            c = q.intersection(box(x0 + i * sx, y0 + k * sy, x0 + (i + 1) * sx, y0 + (k + 1) * sy))
            pcs += [x for x in (c.geoms if c.geom_type in ("MultiPolygon", "GeometryCollection") else [c]) if x.geom_type == "Polygon" and x.area > 20]
    pcs.sort(key=lambda x: x.area)
    while pcs and pcs[0].area < PIECE_MIN and len(pcs) > 1:  # жижиг хэсгийг хамгийн урт хил залгаа хөршид
        sm = pcs.pop(0)
        L = [sm.buffer(0.5).intersection(o).area for o in pcs]
        i = int(np.argmax(L))
        if L[i] > 0:
            m = unary_union([pcs[i], sm.buffer(0.3)]).buffer(0)
            pcs[i] = max(m.geoms, key=lambda x: x.area) if m.geom_type == "MultiPolygon" else m
        pcs.sort(key=lambda x: x.area)
    units += [(qi, x) for x in pcs]
blocks = gpd.GeoDataFrame({"parent": [u[0] for u in units]}, geometry=[u[1] for u in units], crs=CRS)
blocks["geometry"] = blocks.geometry.buffer(0)
blocks["ccx"] = blocks.centroid.x; blocks["ccy"] = blocks.centroid.y
# нэр: баруунаас зүүн тийш 300 м-ийн багана (A, B, …) + хойноос урагш дугаар
bx0 = BG.bounds[0]
blocks["col"] = ((blocks.ccx - bx0) // 300).astype(int)
blocks = blocks.sort_values(["col", "ccy"], ascending=[True, False]).reset_index(drop=True)
blocks["name"] = [f"{chr(65 + c)}-{n + 1:02d}" for c, n in zip(blocks.col, blocks.groupby("col").cumcount())]
blocks["blk"] = np.arange(1, len(blocks) + 1)
blocks["area"] = blocks.area
blocks = blocks[["blk", "name", "area", "geometry"]]

def to_block(gdf, pts):
    jj = gpd.sjoin(gpd.GeoDataFrame(geometry=pts, crs=CRS), blocks[["blk", "geometry"]], how="left", predicate="within")
    jj = jj[~jj.index.duplicated()]
    out = jj.blk.values.astype(float)
    miss = np.isnan(out)
    if miss.any():  # гудамжны зурвас дээр унасныг хамгийн ойрын блокт
        nn = gpd.sjoin_nearest(gpd.GeoDataFrame(geometry=pts[miss], crs=CRS), blocks[["blk", "geometry"]], max_distance=40)
        nn = nn[~nn.index.duplicated()]
        out[np.where(miss)[0][[list(pts[miss].index).index(i) for i in nn.index]]] = nn.blk.values
    return out
parcels["blk"] = to_block(parcels, parcels.representative_point())
buildings["blk"] = to_block(buildings, buildings.representative_point())
gers["blk"] = to_block(gers, gers.geometry)

# ───────── Нэгж талбарын нэгтгэл ─────────
bs = buildings.groupby("pid").agg(n_bld=("bid", "size"), fp=("fp", "sum"), gfa=("gfa", "sum"), n_house=("ug", lambda s: (s == "house").sum()),
                                  hh_b=("hh", "sum"), max_fl=("floors", "max")).reset_index()
gs = gers.groupby("pid").size().rename("n_ger").reset_index()
parcels = parcels.merge(bs, on="pid", how="left").merge(gs, on="pid", how="left").fillna({"n_bld": 0, "fp": 0, "gfa": 0, "n_house": 0, "hh_b": 0, "n_ger": 0, "max_fl": 0})
parcels["fp"] += parcels.n_ger * pp["gerFootM2"]; parcels["gfa"] += parcels.n_ger * pp["gerFootM2"]
parcels["hh"] = parcels.hh_b + parcels.n_ger
parcels["pop"] = (parcels.hh * pp["hhSize"]).round(1)
parcels["bcr"] = (parcels.fp / parcels.area * 100).clip(upper=100).round(1)
parcels["far"] = (parcels.gfa / parcels.area).round(2)
parcels = parcels.drop(columns=["hh_b"])

# ───────── Суурьшлын цэг (хүртээмжийн тооцоонд) ─────────
d1 = gpd.GeoDataFrame({"kind": buildings.ug, "hh": buildings.hh, "blk": buildings.blk, "pid": buildings.pid}, geometry=buildings.centroid, crs=CRS)
d1 = d1[d1.hh > 0]
d2 = gpd.GeoDataFrame({"kind": "ger", "hh": 1.0, "blk": gers.blk, "pid": gers.pid}, geometry=gers.geometry, crs=CRS)
dw = pd.concat([d1, d2], ignore_index=True); dw["pop"] = dw.hh * pp["hhSize"]; dw["did"] = np.arange(1, len(dw) + 1)

for n, gdf in [("parcels", parcels), ("buildings", buildings), ("gers", gers), ("blocks", blocks), ("dwellings", dw)] + ([("buildings_gone", gone)] if len(gone) else []):
    wr(gdf, n)
print("нэгж талбар", len(parcels), parcels.grp.value_counts().to_dict())
print("барилга", len(buildings), buildings.ug.value_counts().to_dict())
print("гэр", len(gers), "| хэсэг", len(blocks), "талбай га", round(blocks.area.sum() / 1e4, 1), "блокгүй барилга", int(buildings.blk.isna().sum()), "талбар", int(parcels.blk.isna().sum()))
print("өрх", dw.groupby("kind").hh.sum().round(0).to_dict(), "нийт өрх", dw.hh.sum(), "хүн ам", round(dw["pop"].sum()))
print("байгууламж (хил дотор):", fac[fac.inside].groupby("ftype").size().to_dict(), "| нийт:", fac.groupby("ftype").size().to_dict())
print("зам км (хил дотор):", (roads.clip(BG).length.groupby(roads.cls).sum() / 1000).round(2).to_dict())
