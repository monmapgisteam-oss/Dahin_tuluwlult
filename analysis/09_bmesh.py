"""09 · Одоо байгаа барилгын 3D загвар (вэб).  Хэрэглээ:  python 09_bmesh.py      (өмнө нь 08_surface.py <DSM> ажилласан байх)
Барилга бүрд:
  • дээвэр — суурийн доторх 1 м торны цэгүүд + хүрээний цэгүүдийн гурвалжин тор, өндөр нь DSM (0.5 м)-ээс → налуу дээвэр бодит хэлбэрээрээ
  • дээврийн зураг — ортофотоноос (0.14 м/пиксел) барилгын чиглэлээр эргүүлж тасдан нэг том зурагт (atlas) эвлүүлнэ
  • хана — босоо; цонхтой давтагдах зураг (ТААМАГЛАЛ: фасадын бодит зураг байхгүй тул төрлөөр нь ерөнхий загвар, өнгийг санамсаргүй сонгоно)
Гаралт: web/public/bmesh/{meta.json, pos.bin, uv.bin, col.bin, idx.bin, atlas*.webp, wall_*.png}
Бүлэг: 0 = үлдэх барилга, 1–3 = дахин төлөвлөх ээлжид буулгах (хувилбарт нуугдана)."""
import json, math, shutil, zlib
import numpy as np, pandas as pd, rasterio
from rasterio.windows import from_bounds
from rasterio.enums import Resampling
from scipy import ndimage as ndi
from scipy.spatial import Delaunay, cKDTree
from shapely.geometry import Polygon, Point
from shapely.prepared import prep
from pyproj import Transformer
from PIL import Image, ImageDraw
from common import *

OUT = ROOT / "web/public/bmesh"; RES = 0.14; PAGE = 4096; GRID = 1.0; MARG = 0.35; PADPX = 3
TR = Transformer.from_crs(CRS, 3857, always_xy=True)
ROOF = [(118, 120, 124), (134, 132, 128), (104, 106, 110), (146, 140, 132), (124, 112, 104)]
WALL = {  # төрөл: (цонхны алхам м, давхрын өндөр м, өнгөний сонголт)
    "apt": (3.2, 3.1, [(226, 220, 208), (214, 214, 210), (232, 226, 200), (205, 212, 220), (224, 206, 190), (200, 196, 188)]),
    "civic": (3.6, 3.6, [(200, 206, 214), (216, 216, 216), (190, 200, 206), (222, 214, 200)]),
    "house": (4.2, 3.0, [(186, 122, 100), (230, 224, 212), (188, 170, 140), (214, 196, 160), (166, 108, 90), (222, 214, 204), (160, 150, 138)]),
    "plain": (2.0, 3.0, [(150, 140, 128), (128, 134, 140), (165, 150, 130), (112, 106, 100), (172, 164, 150)]),
}

with rasterio.open(DSM05) as s: D = s.read(1); TD = s.transform
with rasterio.open(ROOT / "data/dtm_5m.tif") as s: G = s.read(1); TG = s.transform
def samp(a, T, x, y):
    c = (np.asarray(x) - T.c) / T.a - 0.5; r = (np.asarray(y) - T.f) / T.e - 0.5
    return ndi.map_coordinates(a, [r, c], order=1, mode="nearest")
Dfill = D.copy(); _r, _c = np.where(~np.isfinite(D)); Dfill[_r, _c] = samp(G, TG, *(TD * (_c + .5, _r + .5)))   # DSM-ийн хоосон нүдийг DTM-ээр

bld = rd("buildings"); u = rd("units")[["blk", "redev", "phase", "utype", "geometry"]]; K = set(rd("keep_buildings").bid)
ph = dict(zip(u.blk, np.where(u.redev, u.phase, 0))); vac = set(u[u.utype == "vacant"].blk)
# бүлэг: 0 үлдэх · 1–3 дахин төлөвлөх ээлж · 4 сул талбайн бүс (хувилбарт «сул талбайг оруулах» үед)
bld["grp"] = [int(ph.get(b, 0)) if (ph.get(b, 0) and i not in K and ug in ("house", "aux")) else (4 if b in vac and i not in K else 0) for i, b, ug in zip(bld.bid, bld.blk, bld.ug)]
bld["tex"] = True; bld["grid"] = GRID; bld["key"] = bld.bid
# давхаргад байхгүй байгууламж (08_surface.py DSM-ээс илрүүлсэн) — зөвхөн харагдацад
ctx = rd("ctx_buildings")
cj = gpd.sjoin(gpd.GeoDataFrame({"cid": ctx.cid}, geometry=ctx.representative_point(), crs=CRS), u, how="left"); cj = cj[~cj.index.duplicated()]
ctx["grp"] = [int(p) if (rv is True and p == p and p > 0) else (4 if ut == "vacant" else 0) for rv, p, ut in zip(cj.redev, cj.phase, cj.utype)]
ctx["floors"] = np.maximum(1, np.round((ctx.h - 1) / 3.4)); ctx["ug"] = np.where(ctx.h >= 9, "apt", np.where(ctx.fp >= 300, "commercial", "house"))
ctx["grid"] = np.where(ctx.fp >= 300, 2.0, 1.5); ctx["key"] = 100000 + ctx.cid
with rasterio.open(ORTHO) as _o:
    _a = _o.read(out_shape=(3, _o.height // 32, _o.width // 32)).max(axis=0) > 8; _T = _o.transform * _o.transform.scale(32, 32)
def has_ortho(g):
    for x, y in [*g.minimum_rotated_rectangle.exterior.coords[:4], g.centroid.coords[0]]:
        c, r_ = ~_T * (x, y)
        if not (0 <= int(r_) < _a.shape[0] and 0 <= int(c) < _a.shape[1] and _a[int(r_), int(c)]): return False
    return True
ctx["tex"] = [has_ortho(g) for g in ctx.geometry]
ALL = pd.concat([bld[["key", "ug", "floors", "fp", "grp", "tex", "grid", "geometry"]], ctx[["key", "ug", "floors", "fp", "grp", "tex", "grid", "geometry"]]], ignore_index=True)
def wtype(r):
    if r.ug in ("apt", "mixedres") or (r.floors >= 3 and r.fp >= 150): return "apt"
    if r.ug in ("commercial", "public", "edu", "health"): return "civic" if r.fp >= 80 else "plain"
    return "house" if r.ug == "house" else "plain"

def densify(ring, step):
    """Хүрээний цэгүүд: (x, y, ирмэгийн дугаар, ирмэг дээрх байрлал 0–1, ирмэгийн урт)"""
    c = np.asarray(ring.coords)[:, :2]; out = []
    if ring.is_ccw: c = c[::-1]                      # цагийн зүүний дагуу → хана гадагшаа харна
    for e in range(len(c) - 1):
        L = math.dist(c[e], c[e + 1])
        if L < 0.05: continue
        n = max(1, int(math.ceil(L / step)))
        for k in range(n): out.append((*(c[e] + (c[e + 1] - c[e]) * k / n), e, k / n, L))
    return out

items = []   # барилга бүрийн геометр + atlas-ын зай
with rasterio.open(ORTHO) as ort:
    OB = ort.bounds
    for r in ALL.itertuples():
        for poly in (r.geometry.geoms if r.geometry.geom_type == "MultiPolygon" else [r.geometry]):
            if poly.area < 3: continue
            poly = poly.simplify(0.15); GR = float(r.grid)
            rect = np.asarray(poly.minimum_rotated_rectangle.exterior.coords)[:4, :2]
            if math.dist(rect[0], rect[1]) < math.dist(rect[1], rect[2]): rect = np.roll(rect, -1, axis=0)
            eu = (rect[1] - rect[0]); wu = np.linalg.norm(eu); eu /= wu; ev = (rect[3] - rect[0]); wv = np.linalg.norm(ev); ev /= wv
            o = rect[0] - MARG * eu - MARG * ev; wu += 2 * MARG; wv += 2 * MARG
            P = prep(poly); inner = poly.buffer(-0.7)
            # цэгүүд
            bp = [p for ring in [poly.exterior, *poly.interiors] for p in densify(ring, GR)]
            rings = []; k0 = 0
            for ring in [poly.exterior, *poly.interiors]:
                n = len(densify(ring, GR)); rings.append((k0, n)); k0 += n
            ga, gb = np.meshgrid(np.arange(GR * .5, wu, GR), np.arange(GR * .5, wv, GR))
            ip = o + ga.ravel()[:, None] * eu + gb.ravel()[:, None] * ev
            inn = poly.buffer(-0.45); Pi = prep(inn)
            ip = np.array([p for p in ip if Pi.contains(Point(p))]).reshape(-1, 2)
            bxy = np.array([[p[0], p[1]] for p in bp])
            pts = np.vstack([bxy, ip]) if len(ip) else bxy
            if len(pts) < 3: continue
            try: tri = Delaunay(pts).simplices
            except Exception: continue
            cen = pts[tri].mean(axis=1); tri = tri[[P.contains(Point(c)) for c in cen]]
            if not len(tri): continue
            # өндөр: дотор цэг — DSM; хүрээний цэг — 0.7 м дотогш татсан цэгийн DSM (захын холимог пикселээс зайлсхийнэ)
            if not inner.is_empty and inner.geom_type in ("Polygon", "MultiPolygon"):
                ib = inner.boundary; q = [ib.interpolate(ib.project(Point(p))) for p in bxy]; zx, zy = [a.x for a in q], [a.y for a in q]
            else: zx, zy = [poly.centroid.x] * len(bxy), [poly.centroid.y] * len(bxy)
            z = np.concatenate([samp(Dfill, TD, zx, zy), samp(Dfill, TD, ip[:, 0], ip[:, 1]) if len(ip) else []])
            g = samp(G, TG, bxy[:, 0], bxy[:, 1]); gmin, gmed = float(g.min()), float(np.median(g))
            hmed = float(np.median(z) - gmed)
            if not np.isfinite(hmed) or hmed < 1.2: z[:] = gmed + max(2.4, min(r.floors, 3) * 3.0 if r.fp >= 25 else 2.4)   # DSM-д илрээгүй жижиг байгууламж → хавтгай
            # Суурь DSM-ийн дээврээс 1–3 м зөрсөн үед (өндөр барилга ортофотод хазайж харагддаг) зарим цэг газарт буудаг → дээвэр газар хүртэл «хайлна».
            # Дээврийн гол түвшний 45%-аас доош цэгийг хамгийн ойрын дээврийн цэгийн өндрөөр солино (цөөнх бол).
            hr = float(np.percentile(z - gmed, 60))
            if hr >= 3:
                lowm = (z - gmed) < 0.45 * hr
                if 0 < lowm.sum() < 0.45 * len(z):
                    _, nn = cKDTree(pts[~lowm]).query(pts[lowm]); z[lowm] = z[~lowm][nn]
            z = np.maximum(z, gmed + 1.2)
            items.append(dict(r=r, poly=poly, o=o, eu=eu, ev=ev, wpx=int(math.ceil(wu / RES)), hpx=int(math.ceil(wv / RES)), pts=pts, z=z, tri=tri, nb=len(bxy), bp=bp, rings=rings, zb=gmin - 0.6, H=max(2.2, float(np.median(z[:len(bxy)]) - gmin))))
    # ── atlas: тавиураар эвлүүлнэ ──
    items.sort(key=lambda t: -t["hpx"])
    pages = []; x = y = sh = 0; pg = 0
    for t in items:
        if not t["r"].tex: t["page"] = -1; continue
        w, h = t["wpx"] + 2 * PADPX, t["hpx"] + 2 * PADPX
        if x + w > PAGE: x = 0; y += sh; sh = 0
        if y + h > PAGE: pg += 1; x = y = sh = 0
        t["page"], t["ax"], t["ay"] = pg, x + PADPX, y + PADPX; x += w; sh = max(sh, h)
    NP = pg + 1; atlas = [np.zeros((PAGE, PAGE, 3), np.uint8) + 96 for _ in range(NP)]
    for t in items:
        if t["page"] < 0: continue
        w, h = t["wpx"] + 2 * PADPX, t["hpx"] + 2 * PADPX
        ii, jj = np.meshgrid(np.arange(w) - PADPX + .5, np.arange(h) - PADPX + .5)
        X = t["o"][0] + ii * RES * t["eu"][0] + jj * RES * t["ev"][0]; Y = t["o"][1] + ii * RES * t["eu"][1] + jj * RES * t["ev"][1]
        bx0, by0, bx1, by1 = max(X.min() - 1, OB.left), max(Y.min() - 1, OB.bottom), min(X.max() + 1, OB.right), min(Y.max() + 1, OB.top)
        if bx1 <= bx0 or by1 <= by0: continue
        win = from_bounds(bx0, by0, bx1, by1, ort.transform).round_offsets().round_lengths()
        oh, ow = max(2, int(win.height // 2)), max(2, int(win.width // 2))
        img = ort.read([1, 2, 3], window=win, out_shape=(3, oh, ow), resampling=Resampling.average)
        wb = rasterio.windows.bounds(win, ort.transform); px = (wb[2] - wb[0]) / ow; py = (wb[3] - wb[1]) / oh
        cc = (X - wb[0]) / px - .5; rr = (wb[3] - Y) / py - .5
        tex = np.stack([ndi.map_coordinates(img[k], [rr, cc], order=1, mode="nearest") for k in range(3)], -1)
        atlas[t["page"]][t["ay"] - PADPX:t["ay"] - PADPX + h, t["ax"] - PADPX:t["ax"] - PADPX + w] = tex

if OUT.exists(): shutil.rmtree(OUT)
OUT.mkdir(parents=True)
for k, a in enumerate(atlas): Image.fromarray(a).save(OUT / f"atlas{k}.webp", quality=88, method=4)

# ── ханын давтагдах зураг (цайвар суурь; өнгийг оройн өнгөөр үржүүлнэ) ──
def facade(kind):
    S = 256; im = Image.new("RGB", (S, S), (244, 244, 244)); d = ImageDraw.Draw(im); rng = np.random.default_rng(7)
    if kind == "apt":
        d.rectangle([0, S - 10, S, S], fill=(214, 214, 214)); d.rectangle([58, 58, 198, 178], fill=(196, 196, 196)); d.rectangle([64, 64, 192, 172], fill=(58, 72, 88))
        d.line([128, 64, 128, 172], fill=(196, 196, 196), width=5); d.rectangle([64, 64, 192, 84], fill=(86, 104, 124))
    elif kind == "civic":
        d.rectangle([0, S - 14, S, S], fill=(206, 206, 206)); d.rectangle([24, 30, 232, 214], fill=(52, 70, 90))
        for x in (93, 163): d.line([x, 30, x, 214], fill=(190, 190, 190), width=5)
        d.rectangle([24, 30, 232, 60], fill=(84, 106, 128))
    elif kind == "house":
        for y in range(0, S, 12): d.line([0, y, S, y], fill=(232, 232, 232), width=1)
        d.rectangle([84, 70, 172, 168], fill=(250, 250, 250)); d.rectangle([92, 78, 164, 160], fill=(64, 78, 92)); d.line([128, 78, 128, 160], fill=(250, 250, 250), width=5)
    else:
        for x in range(0, S, 16): d.line([x, 0, x, S], fill=(226, 226, 226), width=2)
    a = np.asarray(im).astype(np.int16) + rng.integers(-5, 6, (S, S, 1)); Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(OUT / f"wall_{kind}.png")
for k in WALL: facade(k)

# ── оройн массив ──
pos, uv, col = [], [], []; comps = {}   # (бүлэг, материал) → индексүүд
ox, oy = TR.transform(*rd("boundary").union_all().centroid.coords[0])
nv = 0
for t in items:
    r = t["r"]; grp = r.grp; pts, z, nb = t["pts"], t["z"], t["nb"]
    mx, my = TR.transform(pts[:, 0], pts[:, 1])
    a = (pts - t["o"]) @ t["eu"]; b = (pts - t["o"]) @ t["ev"]
    if t["page"] >= 0:
        pos.append(np.c_[mx - ox, my - oy, z]); uv.append(np.c_[(t["ax"] + a / RES) / PAGE, (t["ay"] + b / RES) / PAGE]); col.append(np.full((len(pts), 4), 255, np.uint8))
        comps.setdefault((grp, f"atlas{t['page']}"), []).append(t["tri"] + nv); nv += len(pts)
    else:   # ортофотогүй (хилийн гадна): нэг өнгийн дээвэр
        rc = ROOF[zlib.crc32(str(r.key).encode()) % len(ROOF)]
        pos.append(np.c_[mx - ox, my - oy, z]); uv.append(np.zeros((len(pts), 2))); col.append(np.tile([*rc, 255], (len(pts), 1)).astype(np.uint8))
        comps.setdefault((grp, "flat"), []).append(t["tri"] + nv); nv += len(pts)
    # хана
    wt = wtype(r); bay, fh, pal = WALL[wt]; c = pal[zlib.crc32(str(r.key).encode()) % len(pal)]; sh = 0.9 + (zlib.crc32(str(r.key * 7).encode()) % 20) / 100
    c = tuple(int(min(255, v * sh)) for v in c); nf = max(1, round(t["H"] / fh))
    for k0, n in t["rings"]:
        for i in range(n):
            p0 = t["bp"][k0 + i]; j = k0 + (i + 1) % n; p1 = t["bp"][j]
            L = p0[4]; nbay = max(1, round(L / bay)); t0 = p0[3]; t1 = p1[3] if p1[2] == p0[2] and p1[3] > t0 else 1.0
            if L < 0.6 * bay: u0, u1 = 0.02 + 0.06 * t0, 0.02 + 0.06 * t1          # богино ирмэг: цонхгүй хэсэг
            else: u0, u1 = t0 * nbay, t1 * nbay
            zt0, zt1 = z[k0 + i], z[j]; zb = t["zb"]; H = t["H"] + 0.6
            q = np.array([[mx[k0 + i], my[k0 + i], zt0], [mx[j], my[j], zt1], [mx[j], my[j], zb], [mx[k0 + i], my[k0 + i], zb]])
            q[:, 0] -= ox; q[:, 1] -= oy
            pos.append(q); uv.append([[u0, (zt0 - zb) / H * nf], [u1, (zt1 - zb) / H * nf], [u1, 0], [u0, 0]]); col.append(np.tile([*c, 255], (4, 1)).astype(np.uint8))
            comps.setdefault((grp, f"wall_{wt}"), []).append(np.array([[nv, nv + 1, nv + 2], [nv, nv + 2, nv + 3]])); nv += 4
pos = np.vstack(pos).astype("<f4"); uv = np.vstack(uv).astype("<f4"); col = np.vstack(col).astype(np.uint8)
idx = []; meta = {"origin": [ox, oy], "verts": int(nv), "groups": {}, "pages": NP}; off = 0
for (grp, mat), lst in sorted(comps.items()):
    a = np.vstack(lst).astype("<u4").ravel(); idx.append(a)
    meta["groups"].setdefault(str(grp), []).append({"mat": mat, "start": off, "count": int(len(a))}); off += len(a)
idx = np.concatenate(idx)
pos.tofile(OUT / "pos.bin"); uv.tofile(OUT / "uv.bin"); col.tofile(OUT / "col.bin"); idx.tofile(OUT / "idx.bin")
meta["count"] = len(items); meta["byGroup"] = {str(k): int(v) for k, v in ALL.grp.value_counts().sort_index().items()}; meta["registered"] = len(bld); meta["detected"] = len(ctx)
(OUT / "meta.json").write_text(json.dumps(meta), encoding="utf8")
print(f"барилга {len(items)} · орой {nv:,} · гурвалжин {len(idx) // 3:,} · atlas {NP} хуудас · {sum(p.stat().st_size for p in OUT.iterdir()) / 1e6:.0f} МБ · бүлэг {meta['byGroup']}")
