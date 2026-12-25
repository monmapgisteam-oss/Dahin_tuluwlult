"""Ерөнхий төлөвлөгөөг зурмал зураг болгоно: зүлэг, ой, горхи, гудамж, хашаа, дээвэр, сүүдэр, мод → газрын зургийн хавтан.

  python -B planning/master_art.py --plan soft [--preview out.png]

Хоёр багц гарна: p — 2D зураг (барилга, сүүдэр, модтой); g — 3D загварын доорх газар (барилга, модгүй). web/public/master/<загвар>/{p,g}/{z}/{x}/{y}.webp
Үлдэх барилга, одоогийн орчин зориуд маш бүдэг; шинээр төлөвлөсөн газар тод.
"""
import argparse, math, pathlib, shutil, subprocess, sys, tempfile

import geopandas as gpd, numpy as np, rasterio, shapely as sh
from PIL import Image, ImageChops, ImageDraw, ImageFilter
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree
from shapely import affinity as af
from shapely.ops import unary_union

from lib import CRS, PLANS, ROOT, Plan, elev
from master import HW, OUT, axis, lines, polys, width

Image.MAX_IMAGE_PIXELS = None
M = .2                                    # м / пиксел
WEB = ROOT / "web/public/master"
ROOF = {  # загвар бүрийн дээврийн өнгөний цуглуулга: дулаан, ойролцоо өнгөнүүд
    "soft": ["#e8734f", "#f0906a", "#d95f43", "#f2a878", "#e58463"], "super": ["#dd5f45", "#e97a56", "#c94f3c", "#f0946b"], "local20": ["#e66b4a", "#f08c5e", "#d2563c", "#f3a873", "#eb7d57"],
    "terrain": ["#e07a4e", "#ee9a68", "#cf6540", "#f3b083"], "hybrid": ["#e36a49", "#ef8f63", "#cc5540", "#f1a474", "#e07f5d"]}
ROLE = {"school": "#f6b93b", "kinder": "#f58fb0"}; WORK = "#8f7ae0"
hexa = lambda h: tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))
mix = lambda a, b, t: tuple(int(x + (y - x) * t) for x, y in zip(a, b))


class Sheet:
    def __init__(self, box):
        self.x0, self.y1 = box[0], box[3]; self.w, self.h = int((box[2] - box[0]) / M), int((box[3] - box[1]) / M); self.im = Image.new("RGB", (self.w, self.h), hexa("#f4f4f1")); self.rng = np.random.default_rng(4)
    def px(self, c): c = np.asarray(c)[:, :2]; return list(map(tuple, np.c_[(c[:, 0] - self.x0) / M, (self.y1 - c[:, 1]) / M]))
    def mask(self, geoms):
        m = Image.new("L", (self.w, self.h)); d = ImageDraw.Draw(m)
        for g in geoms:
            for q in polys(g):
                d.polygon(self.px(q.exterior.coords), fill=255)
                for r in q.interiors: d.polygon(self.px(r.coords), fill=0)
        return m
    def fill(self, geoms, paint, alpha=1., blur=0):
        geoms = [g for g in geoms if not g.is_empty]
        if not geoms: return
        m = self.mask(geoms)
        if blur: m = m.filter(ImageFilter.GaussianBlur(blur))
        if alpha < 1: m = m.point(lambda v: int(v * alpha))
        self.im.paste(paint, (0, 0), m) if isinstance(paint, Image.Image) else self.im.paste(paint, (0, 0, self.w, self.h), m)
    def line(self, geoms, color, w):
        d = ImageDraw.Draw(self.im)
        for g in geoms:
            for q in lines(g) if g.geom_type != "Polygon" else [sh.LineString(g.exterior.coords)]: d.line(self.px(q.coords), fill=color, width=max(1, round(w / M)), joint="curve")
    def texture(self, a, b, grain=7, big=60):
        """Хоёр өнгийн хооронд зөөлөн хэлбэлзэх, нарийн ширхэгтэй гадарга"""
        n = gaussian_filter(self.rng.normal(size=(self.h // big + 4, self.w // big + 4)), 1.3); n = (n - n.min()) / np.ptp(n); t = Image.fromarray((n * 255).astype(np.uint8)).resize((self.w, self.h), Image.BICUBIC)
        im = Image.composite(Image.new("RGB", (self.w, self.h), b), Image.new("RGB", (self.w, self.h), a), t); g = gaussian_filter(self.rng.normal(size=(1024, 1024)), .8); g = np.clip(128 + g / g.std() * grain, 0, 255).astype(np.uint8); tile = Image.fromarray(g); full = Image.new("L", (self.w, self.h))
        for x in range(0, self.w, 1024):
            for y in range(0, self.h, 1024): full.paste(tile, (x, y))
        full = Image.merge("RGB", [full] * 3); return ImageChops.add(im, full, 1, -128)


def scatter(g, m2, least, rng, clump=0.):
    """Модны байрлал: санамсаргүй, хоорондоо least м-ээс ойргүй; clump > 0 бол бөөгнөрсөн, дундаа цоорхойтой"""
    if g.is_empty: return np.empty((0, 2))
    x0, y0, x1, y1 = g.bounds; n = int((x1 - x0) * (y1 - y0) / m2 * 2.4) + 4; q = np.c_[rng.uniform(x0, x1, n), rng.uniform(y0, y1, n)]; q = q[sh.contains_xy(g, *q.T)]
    if clump and len(q): q = q[np.sin(q[:, 0] / 19 + np.sin(q[:, 1] / 27) * 2) + np.sin(q[:, 1] / 16 + np.sin(q[:, 0] / 33) * 2) > -clump]
    if len(q) < 2: return q
    dead = np.zeros(len(q), bool)
    for a, b in sorted(cKDTree(q).query_pairs(least)): dead[b] |= not dead[a]
    q = q[~dead]; return q[:max(1, int(g.area / m2))]


def along(g, step, off, rng):
    out = []
    for q in lines(g, step):
        for side in (1, -1):
            s = np.arange(step * .5, q.length - step * .3, step)
            for a in s:
                p, d = np.array(q.interpolate(a).coords[0]), np.array(q.interpolate(min(a + 1, q.length)).coords[0]) - np.array(q.interpolate(max(a - 1, 0)).coords[0]); out.append(p + np.array([-d[1], d[0]]) / max(np.hypot(*d), 1e-6) * off * side)
    return np.array(out).reshape(-1, 2)


def sprite(kind, r, seed):
    """Нэг модны титэм: гэрэл баруун дээрээс"""
    rng = np.random.default_rng(seed); n = int(r * 2 / M) + 4; k = 3; N = n * k; y, x = np.mgrid[0:N, 0:N]; c = (N - 1) / 2; t = np.arctan2(y - c, x - c); d = np.hypot(x - c, y - c) / (r / M * k)
    edge = .88 + .07 * np.sin(t * (7 + seed % 4) + seed) + .05 * np.sin(t * 13 + seed * 2) if kind != "con" else .82 + .16 * np.abs(np.sin(t * 6 + seed)); a = np.clip((edge - d) * 14, 0, 1)
    base = {"dec": [(128, 146, 72), (142, 156, 78), (112, 134, 68)], "pop": [(176, 174, 82), (190, 184, 88), (160, 164, 78)], "con": [(74, 110, 74), (84, 120, 76), (64, 100, 70)], "gold": [(214, 164, 64), (224, 178, 78), (200, 146, 56)]}[kind][seed % 3]
    light = 1.06 - .38 * ((x - c) * .7 + (y - c) * .7) / (r / M * k) * .8; leaf = gaussian_filter(rng.normal(size=(N, N)), 2.2); leaf /= leaf.std(); v = np.clip(light + leaf * .085 - .18 * np.clip(d - .55, 0, 1), .5, 1.45)
    im = np.dstack([np.clip(np.array(base)[None, None] * v[..., None], 0, 255), a * 255]).astype(np.uint8); return Image.fromarray(im, "RGBA").resize((n, n), Image.LANCZOS)


def trees(L, p, rng):
    """→ x, y, радиус, төрөл"""
    get = lambda k: list(L[k].geometry) if k in L else []; land = unary_union(get("land")); bld = unary_union(get("bld")); surf = L["surf"]; road = unary_union([g.buffer(1.) for g, k in zip(surf.geometry, surf.kind) if k in ("car", "bay", "bike", "walk", "strip")]); r = p.roads[p.roads.cls != "walk"]
    old = unary_union([a.buffer(HW.get(h, 4) + .4) for a, h in zip(r.geometry, r.hw)]); path = unary_union([g.buffer(w / 2 + 1.1) for g, w in zip(L["path"].geometry, L["path"].w)]); hard = unary_union([bld.buffer(2.8), road, old, path, *[q.buffer(1.5) for k in ("sport", "plaza", "play", "pond", "ger") for q in get(k)], *[w.buffer(3.4) for w in get("water")], p.kept.geometry.buffer(3).union_all()])
    free = land.difference(hard); park = L["park"]; pick = lambda k: unary_union(list(park.geometry[park.kind.isin(k)])).buffer(0); forest, garden = pick(["forest"]), pick(["park", "green", "yard", "brook"]).difference(pick(["forest"])); court = unary_union(get("court")).buffer(0).difference(garden); rest = free.difference(unary_union([forest, garden, court])); out = []
    def add(q, lo, hi, mixk): out.extend((x, y, rng.uniform(lo, hi), rng.choice(["dec", "pop", "con", "gold"], p=mixk)) for x, y in q)
    add(scatter(forest.intersection(free), 40, 4.5, rng, .55), 2.3, 4., [.06, .1, .68, .16]); add(scatter(garden.intersection(free), 210, 6, rng, .35), 2.4, 4.3, [.2, .28, .34, .18]); add(scatter(court.intersection(free), 150, 5.2, rng), 1.9, 3.2, [.34, .36, .12, .18]); add(scatter(rest, 300, 6, rng, .5), 2., 3.6, [.2, .24, .4, .16])
    main = L["street"]; near = [along(g, 21, w / 2 + 2.4, rng) for g, w, k in zip(L["path"].geometry, L["path"].w, L["path"].kind) if k in ("walk", "path")]; q = np.vstack(near) if near else np.empty((0, 2)); ok = sh.contains_xy(land.difference(unary_union([bld.buffer(2.2), road, old, *[a.buffer(.5) for a in get("sport") + get("plaza") + get("pond") + get("ger")]])), *q.T); add(q[ok], 2.2, 3., [.3, .5, .06, .14]); row = L["item"]; row = row.geometry[row.k == "tree"]; n0 = len(out); add(np.c_[row.x, row.y], 2.1, 2.6, [.3, .55, 0, .15]); line = {(round(a, 1), round(b, 1)) for a, b, *_ in out[n0:]}      # гудамжны эгнээ мод
    for g in get("plaza"):
        c = np.array(g.centroid.coords[0]); R = math.sqrt(g.area / math.pi)
        if R > 11: t = np.linspace(0, 2 * np.pi, int(R * .85), endpoint=False); q = c + (R - 3) * np.c_[np.cos(t), np.sin(t)]; add(q[sh.contains_xy(g.difference(bld.buffer(2)), *q.T)], 2., 2.5, [.2, .1, 0, .7])
    t = np.array([(a, b, c) for a, b, c, _ in out]); k = np.array([d for *_, d in out]); dead = np.zeros(len(t), bool)
    keep = np.array([(round(a, 1), round(b, 1)) in line for a, b, _ in t])
    for a, b in sorted(cKDTree(t[:, :2]).query_pairs(3.1)):
        if not (dead[a] or dead[b] or (keep[a] and keep[b])): dead[a if keep[b] else b] = True
    return t[~dead], k[~dead]


ACCENT = ["#2c63ab", "#a8372f", "#2f7f68"]      # хөх, улаан, ногоон: дээврийн хүрээний хээ
def accent(plan, i, r): return (0, 0, 1, 0, 0, 1, 2)[(i * 5 + i // 4 + len(plan)) % 7]


def roof_color(plan, i, r):
    """Дээврийн өнгө: 2D зураг, 3D загвар хоёрт ижил; сууц хөх, улаан, ногоон хавтгай дээвэртэй"""
    if r.role == "res": return hexa((("#4a7fc0", "#5b8ecb", "#3f72b2"), ("#b9493c", "#c65a4a", "#a93f35"), ("#4f927a", "#5fa189", "#46846e"))[accent(plan, i, r)][(i * 7 + i // 3) % 3])
    pal = ROOF[plan]; c = hexa(ROLE[r.role]) if r.role in ROLE else hexa(WORK) if r.com >= r.floors else hexa(pal[(i * 7 + i // 3) % len(pal)]); return mix(c, hexa("#b23a2e"), .35) if r.role == "res" and r.floors > 8 else c


def pitched(plan, r, W, boxy): return False      # налуу дээвэртэй эсэх


def roofs(s, b, plan, rng):
    """Дээвэр: хажуугийн ирмэгийн гэрэл сүүдэр, налуу эсвэл хавтгай, ногоон дээвэр, нарны хавтан"""
    d = ImageDraw.Draw(s.im)
    for i, r in enumerate(b.itertuples()):
        g = r.geometry; c = roof_color(plan, i, r); edge = hexa(ACCENT[accent(plan, i, r)]) if r.role == "res" else mix(c, (120, 60, 20), .35)
        d.polygon(s.px(g.exterior.coords), fill=edge); inn = g.buffer(-1.5)
        for q in polys(g.buffer(-.7)): d.polygon(s.px(q.exterior.coords), fill=(252, 248, 238))
        for q in polys(inn): d.polygon(s.px(q.exterior.coords), fill=c)
        t, L, W = axis(g); u = np.array([math.cos(t), math.sin(t)]); v = np.array([-u[1], u[0]]); m = np.array(g.centroid.coords[0]); boxy = g.area / max(L * W, 1) > .84
        if pitched(plan, r, W, boxy):      # налуу дээвэр: нарны тал цайвар, нөгөө тал бараан
            side = sh.Polygon([m - u * L, m + u * L, m + u * L - v * W, m - u * L - v * W])
            for q in polys(inn.intersection(side)): d.polygon(s.px(q.exterior.coords), fill=mix(c, (110, 40, 30), .2))
            for q in lines(sh.LineString([m - u * L, m + u * L]).intersection(inn)): d.line(s.px(q.coords), fill=mix(c, (255, 255, 255), .5), width=2)
            continue
        top = g.buffer(-2.6)
        for q in polys(top, 15): d.polygon(s.px(q.exterior.coords), fill=mix(c, (255, 255, 255), .1))
        if r.floors > 8 or r.role != "res":
            for q in polys(g.buffer(-4.2), 30): d.polygon(s.px(q.exterior.coords), fill=(186, 194, 122))
        elif rng.random() < .5:
            for a in np.arange(-L / 2 + 5, L / 2 - 6, 4.2):
                q = sh.Polygon([m + u * a - v * 1.6, m + u * (a + 3.4) - v * 1.6, m + u * (a + 3.4) + v * 1.6, m + u * a + v * 1.6])
                if top.contains(q): d.polygon(s.px(q.exterior.coords), fill=(38, 52, 84))


def shade(g, h):
    """Барилгын сүүдэр: нар баруун өмнөөс, үдээс хойш"""
    k = np.array([.62, .5]) * h * 3.05 * .62; c = [af.translate(g, *(k * t)) for t in np.linspace(0, 1, 7)]; return unary_union([sh.convex_hull(unary_union([a, b])) if g.area / g.convex_hull.area > .93 else unary_union([a, b]) for a, b in zip(c[:-1], c[1:])])


def ornament(s, g, c, R):
    """Талбайн хээ: захаар алхан хээ, голд өлзий"""
    if R < 10: return
    n = int(R * 2.2) // 2 * 2; a = np.repeat(np.linspace(0, 2 * np.pi, n + 1), 2)[1:-1]; r = np.where(np.arange(len(a)) // 2 % 2, .93, .85) * R; s.line([sh.LineString(np.c_[c[0] + r * np.cos(a), c[1] + r * np.sin(a)]).intersection(g)], hexa("#b5503c"), max(.4, R * .025))
    k = R * .36; box = [sh.box(-1, y, 1, y + .5) for y in (-.75, .25)]; knot = [af.translate(af.rotate(af.scale(af.rotate(b, q, origin=(0, 0)), k, k, origin=(0, 0)), 45, origin=(0, 0)), *c) for b in box for q in (0, 90)]; s.fill([sh.Point(*c).buffer(R * .52)], hexa("#f7ead2")); s.line(knot, hexa("#2f6fae"), max(.5, R * .04))


def gers(s, gs):
    """Гэр асар: цагаан дээвэр, уньны шугам, тооно, урагш харсан хаалга"""
    s.fill([af.translate(g, 2, 1.7) for g in gs], hexa("#5f7f55"), .55, 1.5)
    for g in gs:
        c = np.array(g.centroid.coords[0]); r = math.sqrt(g.area / math.pi); s.fill([sh.box(c[0] - .8, c[1] - r - .7, c[0] + .8, c[1] - r + .9)], hexa("#d9642f")); s.fill([g], hexa("#fdfcf8")); s.line([g.buffer(-.15)], hexa("#cfc8b8"), .3)
        s.line([sh.LineString([c + r * .3 * np.array([math.cos(t), math.sin(t)]), c + r * .95 * np.array([math.cos(t), math.sin(t)])]) for t in np.linspace(0, 2 * np.pi, 14, endpoint=False)], hexa("#e2dbcb"), .2); s.fill([sh.Point(*c).buffer(r * .27)], hexa("#d9642f")); s.fill([sh.Point(*c).buffer(r * .15)], hexa("#6f8fb0"))


def street_art(s, L, wet, rng):
    """Гудамж: одоогийн зам цайвар, шинэ зам бараан; ногоон зурвас, дугуйн зам, явган зам, гарц, зогсоол, машин"""
    k = L["surf"]; f = {a: g for a, g in zip(k.kind, k.geometry)}; get = lambda a: f.get(a, sh.Polygon()); every = unary_union([get("car"), get("own")])
    s.fill([get("own")], hexa("#d3d7dc")); s.line([q for g in polys(get("own")) for q in (g.exterior, *g.interiors)], hexa("#ffffff"), .35)
    s.fill([get("walk")], s.texture(hexa("#f6ead0"), hexa("#efe0c2"), 4)); s.line([q for g in polys(get("walk")) for q in (g.exterior, *g.interiors)], hexa("#dccba4"), .2); s.fill([get("strip")], s.texture(hexa("#9fb562"), hexa("#8ba552")))
    s.fill([get("car")], s.texture(hexa("#8d939c"), hexa("#838a94"), 5)); s.fill([get("bay")], s.texture(hexa("#b4b9c0"), hexa("#abb1b9"), 4)); s.line([q for g in polys(every) for q in (g.exterior, *g.interiors)], hexa("#fbf8f0"), .3)
    s.fill([get("bike")], s.texture(hexa("#d8694a"), hexa("#cf5f41"), 4)); s.fill([get("xbike")], hexa("#e08a6f")); b = L["bike"] if "bike" in L else None
    if b is not None:
        two = [g for g, a in zip(b.geometry, b.kind) if a in ("track", "green")]; s.line([sh.LineString([g.interpolate(a), g.interpolate(min(a + 1.4, g.length))]) for g in two for q in [g] for a in np.arange(2, g.length - 2, 4.)], (255, 244, 236), .22)
        for g in b.geometry[b.kind == "shared"]:      # машинтай хуваалцах: зам дээрх дугуйн тэмдэг
            for a in np.arange(12, g.length - 6, 30.):
                p, q = (np.array(g.interpolate(v).coords[0])[:2] for v in (a, a + 1)); d = q - p; m = np.array([-d[1], d[0]]); s.line([sh.LineString([p + m * 1. + d * o, p + d * (o + 1.1), p - m * 1. + d * o]) for o in (0, 1.2)], hexa("#cf5f41"), .35)
    s.line([get("dash")], (255, 255, 255), .22); s.fill([get("zebra"), get("stop")], (255, 255, 255))
    if not wet.is_empty: s.line([g.boundary.intersection(wet.buffer(1.5)) for g in polys(unary_union([every, get("walk"), get("strip"), get("bike")]).intersection(wet.buffer(3)))], hexa("#a9a08c"), .4)      # гүүрний хашлага


def cars_art(s, L, rng):
    pal = ["#f4f5f6", "#f4f5f6", "#c9ced4", "#4a525d", "#27303b", "#b8423a", "#2f62a8"]; it = L["item"]; it = it[it.k.isin(["park", "move"])]
    for p, r in zip(it.geometry, it.rot):
        a = math.radians(r); u = np.array([math.sin(a), math.cos(a)]); v = np.array([-u[1], u[0]]); c = np.array([p.x, p.y]); box = lambda l0, l1, w: sh.Polygon([c + u * l0 - v * w, c + u * l1 - v * w, c + u * l1 + v * w, c + u * l0 + v * w]); d = ImageDraw.Draw(s.im); col = hexa(pal[rng.integers(len(pal))])
        for g, k in ((af.translate(box(-2.2, 2.2, .9), .35, .3), (96, 102, 110)), (box(-2.2, 2.2, .9).buffer(-.3).buffer(.3), col), (box(-1.5, 1., .72), (62, 74, 90)), (box(-1.1, .35, .72), col)): d.polygon(s.px(g.exterior.coords), fill=k)


def save_to(f):
    """Түр хуулбар: олон бичилттэй GPKG-г хурдан дискэнд бичээд буцааж хуулна"""
    save_to.dir = tempfile.TemporaryDirectory(); save_to.tmp = pathlib.Path(save_to.dir.name) / f.name; shutil.copyfile(f, save_to.tmp); return save_to.tmp


def draw(plan):
    f = OUT / f"{plan}.gpkg"; names = gpd.list_layers(f).name; L = {k: gpd.read_file(f, layer=k) for k in names}; p = Plan(plan, "A"); rng = np.random.default_rng(9); get = lambda k: list(L[k].geometry) if k in L else []
    x0, y0, x1, y1 = p.boundary.bounds; box = (x0 - 30, y0 - 30, x1 + 30, y1 + 30); s = Sheet(box); land = unary_union(get("land")); r = p.roads[p.roads.cls != "walk"]
    # 1) одоогийн орчин: маш бүдэг
    s.fill([a.buffer(HW.get(h, 4) + .8) for a, h in zip(r.geometry, r.hw)], hexa("#e9e9e5")); s.fill([a.buffer(HW.get(h, 4)) for a, h in zip(r.geometry, r.hw)], hexa("#ffffff"))
    # 2) шинэ газар: зүлэг, ой, хүрээлэн
    edge = land.buffer(4.6).intersection(p.boundary).difference(p.kept.geometry.buffer(1.5).union_all()); s.fill([edge.buffer(.6)], hexa("#b5ab68"), .5); s.fill([land, edge], s.texture(hexa("#e6dba6"), hexa("#d3cc8c"))); park = L["park"]; pick = lambda *k: [g for g, q in zip(park.geometry, park.kind) if q in k]
    s.fill(pick("park", "yard", "green", "brook"), s.texture(hexa("#cdd088"), hexa("#b3c072"))); s.fill([unary_union([g.buffer(5) for g in pick("forest")]).intersection(land.buffer(-3))], hexa("#a9ad6c"), .5, 8); forest = s.texture(hexa("#a3ab66"), hexa("#8a9a58"), 9); s.fill([unary_union(pick("forest")).intersection(land)], forest, .95, 6); s.fill([p.flood.intersection(land).buffer(-1)], s.texture(hexa("#c2cb86"), hexa("#a9bd78")), .8, 8)
    apron = unary_union([g.buffer(3.) for g in get("bld")]).intersection(land); s.fill([apron], hexa("#f0e6d2"))
    # 4) хашаа, зам, талбай
    s.fill([g.buffer(-1.2) for g in get("court")], s.texture(hexa("#d3d492"), hexa("#bdc67c")))
    for g in get("court"):
        if g.area > 420:
            q = g.buffer(-5); s.line([sh.LineString(a.exterior.simplify(4).coords) for a in polys(q, 60)], hexa("#f6ecd6"), 1.7); c = np.array(sh.maximum_inscribed_circle(g).coords[0]); R = min(6.5, width(g) / 5); s.fill([sh.Point(*c).buffer(R)], hexa("#f3b27a")); s.fill([sh.Point(*(c + (R * .35, 0))).buffer(R * .45)], hexa("#6fc3df")); s.fill([sh.Point(*(c - (R * .4, R * .2))).buffer(R * .3)], hexa("#fbe08a"))
    pa = L["path"]; s.line(list(pa.geometry), hexa("#e2d2ae"), 3.4); [s.line([g], hexa("#f8eed8"), w) for g, w in zip(pa.geometry, pa.w)]
    for g in get("plaza"):
        s.fill([g], hexa("#f3e2c4")); c = np.array(g.centroid.coords[0]); R = math.sqrt(g.area / math.pi); s.fill([(sh.Point(*c).buffer(R * a).difference(sh.Point(*c).buffer(R * a - .5))).intersection(g) for a in (.35, .55, .75, .95)], hexa("#dcb98a")); s.line([sh.LineString([c + R * .3 * np.array([math.cos(t), math.sin(t)]), c + R * .95 * np.array([math.cos(t), math.sin(t)])]).intersection(g) for t in np.linspace(0, 2 * np.pi, 16, endpoint=False)], hexa("#e4c89c"), .3); ornament(s, g, c, R)
    for g in get("play"): s.fill([g], hexa("#f2b077")); s.fill([af.scale(g, .55, .55)], hexa("#f8d48a")); s.fill([af.translate(af.scale(g, .22, .22), g.length / 24, 0)], hexa("#e8785a"))
    if "sport" in L:
        for q in L["sport"].itertuples():
            g = q.geometry
            if q.kind == "track": s.fill([g], hexa("#d9694a")); [s.line([g.buffer(-a)], (255, 236, 226), .22) for a in (1.2, 2.5, 3.8)]; s.fill([g.buffer(-5.2)], hexa("#7cc067")); s.line([g.buffer(-6.4), sh.LineString([g.centroid, g.centroid]).buffer(4)], (240, 250, 238), .25)
            elif q.kind == "rink":      # өвөл мөсөн гулгуур, зун талбай
                t, l, w = axis(g); u = np.array([math.cos(t), math.sin(t)]); v = np.array([-u[1], u[0]]); m = np.array(g.centroid.coords[0]); cut = lambda a: sh.LineString([m + u * a - v * w, m + u * a + v * w]).intersection(g)
                s.fill([g.buffer(1)], hexa("#f7f9fb")); s.fill([g], hexa("#d3ecf8")); s.line([cut(0)], hexa("#d9574a"), .4); s.line([cut(-l * .17), cut(l * .17)], hexa("#4c86cf"), .4); s.line([sh.Point(*m).buffer(w * .16), g.buffer(.4)], hexa("#4c86cf"), .3)
            else: s.fill([g], hexa("#4c8fd6")); s.line([g.buffer(-1), g.centroid.buffer(1.9)], (255, 255, 255), .25)
    # 5) ус
    wet = unary_union([w.buffer(2.5) for w in get("water")]).intersection(land.buffer(4)); lake = unary_union(get("pond")); s.fill([wet.buffer(1.5), lake.buffer(2.2)], hexa("#efe6cb")); s.fill([wet, lake], s.texture(hexa("#62bfe4"), hexa("#4aa9d8"), 4)); s.fill([lake.buffer(-3)], hexa("#3a97cb"), .5, 12); s.line([lake.buffer(-.8)] if lake.geom_type == "Polygon" else polys(lake.buffer(-.8)), hexa("#bfe8f5"), .5)
    bridge = [sh.shortest_line(sh.Point(a.coords[0]), sh.Point(a.coords[-1])).buffer(1.9, cap_style="flat") for g in pa.geometry for a in lines(g.intersection(wet.buffer(1.5)), 3) if a.length < 18 and not a.intersects(lake)]; s.fill(bridge, hexa("#c99a63"))
    street_art(s, L, unary_union([wet, lake]), rng)
    # 6) одоогийн зам дээр гарсан гудамжны залгаа, рельеф
    xx, yy = np.meshgrid(np.arange(box[0], box[2] + 10, 10), np.arange(box[3], box[1] - 10, -10)); e = gaussian_filter(elev(np.c_[xx.ravel(), yy.ravel()]).reshape(xx.shape), 1.6); gy, gx = np.gradient(e, 10); h = np.clip(1 + (gx * .7 - gy * .7) * 1.15, .8, 1.1); hs = Image.fromarray(np.clip(h * 232, 0, 255).astype(np.uint8)).resize((s.w, s.h), Image.BICUBIC); hs = Image.merge("RGB", [hs] * 3); lit = ImageChops.multiply(s.im, hs); lit = ImageChops.add(lit, Image.new("RGB", s.im.size, (18, 18, 16))); s.im.paste(lit, (0, 0), s.mask([land]))
    T, K = trees(L, p, rng); ground = s.im.copy()
    # 7) 2D: үлдэх барилга бүдэг, шинэ барилга сүүдэртэй, мод
    k = p.kept; s.fill(list(k.geometry), hexa("#e4e6e8")); s.line([q for g in k.geometry for q in polys(g)], hexa("#d6d9dc"), .3)
    b = L["bld"]; dark = ground.point(lambda v: int(v * .56)); s.fill([unary_union([shade(g, min(h, 11)) for g, h in zip(b.geometry, b.floors)]).difference(unary_union(list(b.geometry)))], dark, .72, 1.6)
    spr = {(kd, i): sprite(kd, 1.8 + i * .32, i * 7 + j) for j, kd in enumerate(("dec", "pop", "con", "gold")) for i in range(9)}; sha = [Image.new("L", (int((1.8 + i * .32) * 2 / M) + 4,) * 2) for i in range(9)]
    for i, a in enumerate(sha): ImageDraw.Draw(a).ellipse([2, 2, a.size[0] - 3, a.size[1] - 3], fill=96)
    q = np.clip(((T[:, 2] - 1.8) / .32).round().astype(int), 0, 8); X, Y = (T[:, 0] - s.x0) / M, (s.y1 - T[:, 1]) / M
    for x, y, i in zip(X, Y, q): a = sha[i]; s.im.paste((44, 72, 48), (int(x - a.size[0] / 2 + 7), int(y - a.size[0] / 2 - 5)), a)
    cars_art(s, L, np.random.default_rng(6)); roofs(s, b, plan, np.random.default_rng(5)); gers(s, get("ger"))
    for j in np.argsort(-T[:, 1]): a = spr[str(K[j]), q[j]]; s.im.paste(a, (int(X[j] - a.size[0] / 2), int(Y[j] - a.size[1] / 2)), a)
    gpd.GeoDataFrame({"r": T[:, 2].round(1), "sp": K}, geometry=sh.points(T[:, :2]), crs=CRS).to_file(save_to(f), layer="tree", driver="GPKG"); shutil.copyfile(save_to.tmp, f)
    return s, ground, p


def tiles(im, s, p, out):
    """UTM зургийг z19-ийн торонд нэг удаа буулгаад хавтан болгож хуваана; жижиг масштабыг хоёр хоёроор нь багасгана"""
    R = math.pi * 6378137.; z = 19; size = 2 * R / 2 ** z; from pyproj import Transformer
    t = Transformer.from_crs(CRS, 3857, always_xy=True); x, y = t.transform([s.x0, s.x0 + s.w * M, s.x0, s.x0 + s.w * M], [s.y1, s.y1, s.y1 - s.h * M, s.y1 - s.h * M]); a0, a1 = int((min(x) + R) / size) // 32 * 32, (int((max(x) + R) / size) // 32 + 1) * 32; b0, b1 = int((R - max(y)) / size) // 32 * 32, (int((R - min(y)) / size) // 32 + 1) * 32
    veil = s.mask([p.boundary]).filter(ImageFilter.GaussianBlur(2)); src = np.dstack([np.asarray(im), np.asarray(veil)]).transpose(2, 0, 1); dst = np.zeros((4, (b1 - b0) * 256, (a1 - a0) * 256), np.uint8)
    reproject(src, dst, src_transform=from_origin(s.x0, s.y1, M, M), src_crs=CRS, dst_transform=from_origin(-R + a0 * size, R - b0 * size, size / 256, size / 256), dst_crs="EPSG:3857", resampling=Resampling.bilinear, num_threads=4)
    im = Image.fromarray(dst.transpose(1, 2, 0), "RGBA"); shutil.rmtree(out, ignore_errors=True); n = 0
    while z >= 14:
        for i in range(0, im.size[0] // 256):
            for j in range(0, im.size[1] // 256):
                q = im.crop((i * 256, j * 256, i * 256 + 256, j * 256 + 256)); lo, hi = q.getchannel("A").getextrema()
                d = out / str(z) / str(a0 + i)
                if not hi: continue      # хоосон хавтан бичихгүй: вэб master/blank.webp өгнө (next.config.ts)
                d.mkdir(parents=True, exist_ok=True); (q.convert("RGB") if lo == 255 else q).save(d / f"{b0 + j}.webp", quality=80, method=3); n += 1
        im = im.resize((im.size[0] // 2, im.size[1] // 2), Image.BOX); z, a0, b0 = z - 1, a0 // 2, b0 // 2
    return n


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8"); a = argparse.ArgumentParser(); a.add_argument("--plan", choices=PLANS, required=True); a.add_argument("--preview"); a = a.parse_args(); s, g, p = draw(a.plan)
    if a.preview: s.im.save(a.preview)
    else: print(a.plan, "хавтан", tiles(s.im, s, p, WEB / a.plan / "p"), tiles(g, s, p, WEB / a.plan / "g"))
