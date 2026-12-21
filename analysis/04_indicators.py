"""04 · Үзүүлэлт, оноо, дахин төлөвлөлтийн бүс.
Хүртээмж: OSM замын сүлжээгээр явган зай (олон эх үүсвэрийн Дейкстра). Оноо: common.score_ind (Сэлбэ порталын логик)."""
import numpy as np, pandas as pd, geopandas as gpd
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
from shapely.ops import unary_union
from common import *

B = rd("boundary").union_all(); blocks = rd("blocks"); parcels = rd("parcels"); bld = rd("buildings"); gers = rd("gers")
dw = rd("dwellings"); fac = rd("facilities"); roads = rd("roads"); green = rd("green")
pp = P["pop"]

# ───────── Замын сүлжээний граф (≤8 м-ээр нягтруулсан орой) ─────────
idx, edges = {}, []
def nid(c):
    k = (round(c[0], 1), round(c[1], 1))
    if k not in idx: idx[k] = len(idx)
    return idx[k]
for g in roads.geometry.segmentize(8):
    cs = list(g.coords)
    for a, b in zip(cs[:-1], cs[1:]):
        i, j = nid(a), nid(b)
        if i != j: edges.append((i, j, float(np.hypot(a[0] - b[0], a[1] - b[1]))))
xy = np.array(list(idx.keys())); N = len(xy); tree = cKDTree(xy)
ei, ej, ew = map(np.array, zip(*edges))

def net_dist(src_pts, dst_pts):
    """Эх үүсвэр (байгууламж) → очих цэг бүр хүртэлх хамгийн богино явган зай, м."""
    if len(src_pts) == 0: return np.full(len(dst_pts), np.nan)
    sd, sn = tree.query(src_pts); dd, dn = tree.query(dst_pts)
    # супер-эх үүсвэр N: байгууламж бүрийн залгах зайгаар холбоно
    G = csr_matrix((np.r_[ew, ew, sd + 0.1], (np.r_[ei, ej, np.full(len(sn), N)], np.r_[ej, ei, sn])), shape=(N + 1, N + 1))
    d = dijkstra(G, directed=True, indices=N)[dn] + dd
    eu = cKDTree(src_pts).query(dst_pts)[0]
    d = np.where(np.isfinite(d), d, eu * 1.4)
    return np.maximum(np.minimum(d, eu * 3 + 50), eu)   # сүлжээ тасархай газар шулуун зайн 3×-ээс хэтрүүлэхгүй

def pts(g): return np.c_[g.geometry.x, g.geometry.y]
SRC = {"bus": fac[fac.ftype == "bus"], "kinder": fac[fac.ftype == "kinder"], "school": fac[fac.ftype == "school"], "health": fac[fac.ftype == "health"],
       "schoolpub": fac[(fac.ftype == "school") & (fac["sub"] == "төрийн")], "healthfam": fac[(fac.ftype == "health") & (fac["sub"] == "өрхийн")]}
bc = gpd.GeoDataFrame(blocks[["blk"]], geometry=blocks.representative_point(), crs=CRS)
for k, s in SRC.items():
    dw["d_" + k] = net_dist(pts(s), pts(dw)).round(0)
    bc["d_" + k] = net_dist(pts(s), pts(bc)).round(0)
art = roads[roads.cls == "arterial"].union_all()
dw["d_arterial"] = dw.distance(art).round(0); bc["d_arterial"] = bc.distance(art).round(0)
wr(dw, "dwellings")

# ───────── Хэсгийн үзүүлэлт ─────────
ha = blocks.area / 1e4
b = bld.groupby("blk").agg(fp=("fp", "sum"), gfa=("gfa", "sum"), n_bld=("bid", "size")).reindex(blocks.blk).fillna(0)
gc = gers.groupby("blk").size().reindex(blocks.blk).fillna(0)
ug = bld.pivot_table(index="blk", columns="ug", values="gfa", aggfunc="sum").reindex(blocks.blk).fillna(0)
for c in ["house", "aux", "apt", "mixedres", "commercial", "public", "edu", "health", "industrial", "other"]:
    if c not in ug: ug[c] = 0
dwb = dw.groupby("blk").agg(hh=("hh", "sum"), pop=("pop", "sum")).reindex(blocks.blk).fillna(0)
pa = parcels.pivot_table(index="blk", columns="grp", values="area", aggfunc="sum").reindex(blocks.blk).fillna(0)
for c in ["ger", "amin", "apt", "commercial", "public", "industrial", "infra"]:
    if c not in pa: pa[c] = 0
u = blocks[["blk", "name", "geometry"]].copy()
u["area_ha"] = ha.round(3).values
u["n_bld"] = b.n_bld.values.astype(int); u["n_ger"] = gc.values.astype(int)
u["fp"] = (b.fp.values + gc.values * pp["gerFootM2"]).round(0); u["gfa"] = (b.gfa.values + gc.values * pp["gerFootM2"]).round(0)
u["hh"] = dwb.hh.values.round(0); u["pop"] = dwb["pop"].values.round(0)
u["far"] = (u.gfa / blocks.area.values).round(3); u["bcr"] = (u.fp / blocks.area.values * 100).round(1)
u["density"] = (u["pop"] / u.area_ha).round(0)

# төрөл: талбайн бүрдлээр
lowrise = ug.house.values + ug.aux.values + gc.values * pp["gerFootM2"]
aptg = ug.apt.values + ug.mixedres.values
nonres = ug.commercial.values + ug.industrial.values + ug.other.values
pubg = ug.public.values + ug.edu.values + ug.health.values
gershare = (pa.ger.values + pa.amin.values) / blocks.area.values
def btype(i):
    tot = lowrise[i] + aptg[i] + nonres[i] + pubg[i]
    if u.bcr.iloc[i] < 4 and gershare[i] < 0.15: return "vacant"
    if (gershare[i] >= 0.3 or lowrise[i] >= 0.5 * tot) and aptg[i] < 0.5 * tot and (u.n_ger.iloc[i] + (bld[bld.blk == u.blk.iloc[i]].ug == "house").sum()) >= 4: return "ger"
    if aptg[i] >= 0.4 * tot: return "apt"
    if pubg[i] >= 0.5 * tot: return "public"
    return "mixed"
u["utype"] = [btype(i) for i in range(len(u))]
resid = u["utype"].isin(["ger", "apt"]) | (u["pop"] >= 30)
u.loc[~resid, "density"] = np.nan

# ногоон: хэсгийн 300 м орчмын ногоон талбай ÷ мөн орчмын хүн ам (м²/хүн)
gu = green.union_all() if len(green) else None
dwt = cKDTree(pts(dw)); cen = np.c_[bc.geometry.x, bc.geometry.y]
gpp, gm2 = [], []
for i, g in enumerate(blocks.geometry):
    nb = g.buffer(300)
    ga = nb.intersection(gu).area if gu is not None else 0.0
    popn = dw["pop"].values[dwt.query_ball_point(cen[i], 300 + np.sqrt(g.area / np.pi))].sum()
    gm2.append(g.intersection(gu).area if gu is not None else 0.0)
    gpp.append(ga / popn if popn > 0 else np.nan)
u["green_m2"] = np.round(gm2, 0); u["green"] = np.round(gpp, 2)
u.loc[~resid, "green"] = np.nan

# хүртээмж: радиус доторх хүн амын хувь (суурьшилгүй хэсэгт төв цэгийн зайгаар 0/100)
for ind in [i for i in P["indicators"] if "radius" in i]:
    k, R = ind["id"], ind["radius"]
    cov = dw.assign(inr=(dw["d_" + k] <= R) * dw["pop"]).groupby("blk").inr.sum().reindex(blocks.blk).fillna(0).values / np.maximum(dwb["pop"].values, 1e-9)
    cen_cov = (bc["d_" + k].values <= R) * 100.0
    u[k] = np.where(dwb["pop"].values > 0, cov * 100, cen_cov).round(0)
    md = dw.assign(w=dw["d_" + k] * dw["pop"]).groupby("blk").w.sum().reindex(blocks.blk).fillna(0).values / np.maximum(dwb["pop"].values, 1e-9)
    u["d_" + k] = np.where(dwb["pop"].values > 0, md, bc["d_" + k].values).round(0)
u["arterial"] = bc.d_arterial.values
drv = roads[roads.cls.isin(["arterial", "local"])]
u["streetDensity"] = [round(drv.clip(g.buffer(150)).length.sum() / 1000 / (g.buffer(150).area / 1e6), 1) for g in blocks.geometry]
tb = pd.read_csv(ROOT / "data/terrain_blocks.csv").set_index("blk").reindex(blocks.blk)
u["slope"] = tb.slope.values; u["flood"] = tb.flood.values; u["steep_pct"] = tb.steep_pct.values; u["elev"] = tb.elev.values

# ───────── Оноо ─────────
CATS = ["urban", "logistic", "social", "hazard"]
def row_scores(r):
    raw = {i["id"]: (None if pd.isna(r[i["id"]]) else float(r[i["id"]])) for i in P["indicators"]}
    out = {"score": total_score(raw, r.utype)}
    for c in CATS: out["s_" + c] = total_score(raw, r.utype, [c])
    for i in P["indicators"]:
        if not i.get("ref"): out["sc_" + i["id"]] = score_ind(raw[i["id"]], norm_for(i, r.utype))
    return pd.Series(out)
u = pd.concat([u, u.apply(row_scores, axis=1).astype(float).round(1)], axis=1)

# ───────── Дахин төлөвлөлт: гэр хорооллын хэсгүүд ─────────
u["redev"] = u["utype"] == "ger"
rp = parcels[parcels.grp.isin(["ger", "amin"])].copy()
rp["own"] = rp.area.where(rp["right"] == "өмчлөх", 0.0); rp["poss"] = rp.area - rp.own
rp["valid"] = (rp.status == "Хүчинтэй").astype(int); rp["cancel"] = rp.status.isin(["Цуцлагдсан", "Хугацаа дууссан"]).astype(int)
ps = rp.groupby("blk").agg(n_parcel=("pid", "size"), land_m2=("area", "sum"), land_own=("own", "sum"), land_poss=("poss", "sum"),
                           n_valid=("valid", "sum"), n_cancel=("cancel", "sum")).reindex(blocks.blk).fillna(0)
lb = bld[bld.ug.isin(["house", "aux"])].copy()
lb["is_house"] = (lb.ug == "house").astype(int); lb["hm2"] = lb.gfa.where(lb.ug == "house", 0.0); lb["am2"] = lb.gfa.where(lb.ug == "aux", 0.0)
hs = lb.groupby("blk").agg(n_house=("is_house", "sum"), house_m2=("hm2", "sum"), aux_m2=("am2", "sum")).reindex(blocks.blk).fillna(0)
other = bld[~bld.ug.isin(["house", "aux"])].groupby("blk").gfa.sum().reindex(blocks.blk).fillna(0)
lowhh = dw[dw.kind.isin(["house", "ger"])].groupby("blk").hh.sum().reindex(blocks.blk).fillna(0)
for c in ps: u[c] = ps[c].values.round(0)
for c in hs: u[c] = hs[c].values.round(0)
u["other_gfa"] = other.values.round(0); u["hh_low"] = lowhh.values
u["untitled_hh"] = dw[dw.kind.isin(["house", "ger"]) & dw.pid.isna()].groupby("blk").hh.sum().reindex(blocks.blk).fillna(0).values

# ───────── Талбай сонголт: тохиромжтой байршил (DSM тохиромжийн үнэлгээ, 0–100) ─────────
# Нүд бүрийн эцсийн тохиромж = Σ жин·оноо / Σ жин (params.json → suit; вэбийн lib/suit.ts-тэй ижил тооцоо).
# Түүхий тор: 12_suit.py → web/public/suit; үерийн гүн: web/scripts/bake-flood.mjs → flood_T{rainT}.u16.
# Хэсгийн оноо = нүднүүдийн дундаж; ээлж = тохиромжтойгоос нь эхэлнэ.
def suit_by_unit():
    import rasterio.transform as rt
    from rasterio import features
    S, cfg = ROOT / "web/public/suit", P["suit"]
    if not (S / "meta.json").exists(): return None
    m = json.loads((S / "meta.json").read_text(encoding="utf8")); nx, ny = m["nx"], m["ny"]
    mask = np.fromfile(S / "mask.u8", "u1").astype(bool)
    raw = {k: np.fromfile(S / f"{k}.f32", "<f4") for k in cfg["curves"]}
    sc = {k: np.interp(raw[k], *zip(*c)) for k, c in cfg["curves"].items()}
    fl = S / f"flood_T{cfg['rainT']}.u16"
    if fl.exists():
        raw["flood"] = (np.fromfile(fl, "<u2") / 100).astype("f4"); sc["flood"] = np.ones(nx * ny)
        for mn, v in sorted(cfg["floodClasses"][:-1]): sc["flood"][raw["flood"] >= mn] = v
    else: print("  ! үерийн гүн (flood_T%s.u16) алга — үерийн шалгуургүй тооцлоо" % cfg["rainT"])
    tw = np.zeros(nx * ny); ts = np.zeros(nx * ny)
    for k, v in sc.items():
        w = cfg["weights"][k]; ok = ~np.isnan(v)
        tw[ok] += w; ts[ok] += w * v[ok]
    fin = np.where(tw > 0, ts / np.where(tw > 0, tw, 1), np.nan)
    fin[(raw["slope"] > cfg["exclSlope"]) | (raw.get("flood", np.zeros(1)) >= cfg["exclFlood"])] = 0
    fin[~mask] = np.nan
    T = rt.from_origin(m["x0"], m["y1"], m["cell"], m["cell"])
    ur = features.rasterize([(g, int(b)) for g, b in zip(blocks.to_crs(3857).geometry, blocks.blk)], out_shape=(ny, nx), transform=T, fill=0, dtype="uint16").ravel()
    d = pd.DataFrame({"blk": ur, "s": fin * 100}).dropna(); d = d[d.blk > 0]
    d["ok"] = d.s >= cfg["okMin"]
    g = d.groupby("blk").agg(site=("s", "mean"), n=("s", "size"), ok=("ok", "sum"))
    g["site_ok"] = g.ok / g.n * 100; g["site_ha"] = g.ok * m["cellGround"] ** 2 / 1e4
    return g

su = suit_by_unit()
if su is not None:
    u["site"] = u.blk.map(su.site).round(1); u["site_ok"] = u.blk.map(su.site_ok).round(0); u["site_ha"] = u.blk.map(su.site_ha).round(2)
else:      # тохиромжийн тор үүсээгүй үед: налуу + урсацын зурваст суурилсан ойролцоо оноо
    print("  ! web/public/suit алга — талбай сонголтыг налуу, урсацын зурвасаар ойролцоолов (12_suit.py-г ажиллуулаад дахин тооцно)")
    def nz(s, lo, hi): return ((s - lo) / (hi - lo)).clip(0, 1)
    u["site"] = ((1 - (0.6 * nz(u.slope, 5, 20) + 0.4 * nz(u.flood, 0, 40))) * 100).round(1); u["site_ok"] = np.nan; u["site_ha"] = np.nan
u.loc[~(u.redev | (u["utype"] == "vacant")), ["site", "site_ok", "site_ha"]] = np.nan
cand = u[u["site"].notna()].sort_values("site", ascending=False)
u["site_rank"] = cand["site"].rank(ascending=False, method="min").reindex(u.index)
q = cand["site"].quantile([2 / 3, 1 / 3]).values
u["phase"] = np.where(u["site"].isna(), 0, np.where(u["site"] >= q[0], 1, np.where(u["site"] >= q[1], 2, 3)))
wr(gpd.GeoDataFrame(u, geometry="geometry", crs=CRS), "units")

t = u.groupby("utype").agg(n=("blk", "size"), ha=("area_ha", "sum"), hh=("hh", "sum"), pop=("pop", "sum"), score=("score", "mean")).round(1)
print(t.to_string())
rz = u[u.redev]
print("Дахин төлөвлөх: хэсэг", len(rz), "га", rz.area_ha.sum().round(1), "нэгж талбар", int(rz.n_parcel.sum()), "өрх", int(rz.hh_low.sum()), "гэр", int(rz.n_ger.sum()), "байшин", int(rz.n_house.sum()),
      "газар га", (rz.land_m2.sum() / 1e4).round(1), "өмчлөл %", round(rz.land_own.sum() / rz.land_m2.sum() * 100), "талбаргүй өрх", int(rz.untitled_hh.sum()))
tot_pop = u["pop"].sum()
for k in ["bus", "kinder", "school", "health"]:
    print(k, "хамралт %:", {R: round((dw["pop"] * (dw["d_" + k] <= R)).sum() / dw["pop"].sum() * 100) for R in P["radii"]}, "дундаж зай", round((dw["d_" + k] * dw["pop"]).sum() / dw["pop"].sum()))
print("FAR", round(u.gfa.sum() / (blocks.area.sum()), 2), "BCR", round(u.fp.sum() / blocks.area.sum() * 100, 1), "нягтшил (нийт хил)", round(tot_pop / (B.area / 1e4)), "ногоон м2/хүн", round(green.clip(B).area.sum() / tot_pop, 2))
print(u[["score", "s_urban", "s_logistic", "s_social", "s_hazard"]].describe().round(0).loc[["mean", "min", "50%", "max"]].to_string())
