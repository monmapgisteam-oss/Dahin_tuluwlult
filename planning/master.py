"""Таван загварын ерөнхий төлөвлөгөөг зохиомжоор нь зурна: гудамж, хороолол, цэцэрлэгт хүрээлэн, ус, мод, барилга.

  python -B planning/master.py --plan soft           # нэг загвар: outputs/master/soft.gpkg
  python -B planning/master.py                       # тавыг зэрэг

Нормын хязгаар тавихгүй, зөвхөн зохиомжийн дүрэм: одоогийн зам, үлдэх барилга, үерийн голдрил хэвээр; эгц энгэр ой болно; дунд энгэрт барилга өндрийн шугам дагана;
өмнөд хотгорт загвар бүр өөрийн гол зохиомжтой (HERO). Дараа нь master_art.py зургийг, master_web.py вэбийн өгөгдлийг гаргана.
"""
import argparse, math, pathlib, shutil, subprocess, sys, tempfile

import geopandas as gpd, numpy as np, shapely as sh
from scipy.ndimage import gaussian_filter
from shapely import affinity as af
from shapely.ops import linemerge, substring, unary_union

from lib import CRS, PLANS, ROOT, Plan, elev, read
from streets import EXIST, HALF, SECT

OUT = ROOT / "outputs/master"
HW = {"primary": 11, "secondary": 9, "tertiary": 6, "residential": 4.2, "unclassified": 4.2, "service": 3.6}
STYLE = {  # part: хороолол хуваах арга; cell: хэмжээ; lane: гудамжны өргөн; fl: давхар; seg: нэг барилгын урт; depth: гүн
    "soft": dict(part="warp", cell=(98, 84), lane=8, fl=(3, 5), seg=40, depth=12, gaps=2, r=3, row=(3, 4), strip=(38, 13)),
    "super": dict(part="grid", cell=(128, 104), lane=14, fl=(6, 10), seg=50, depth=14, gaps=2, r=3, row=(5, 7), tower=16, strip=(56, 16)),
    "local20": dict(part="grid", cell=(104, 88), lane=10, fl=(4, 7), seg=44, depth=13, gaps=2, r=3, row=(4, 5), strip=(44, 14)),
    "terrain": dict(part="contour", cell=(96, 78), lane=8, fl=(3, 5), seg=46, depth=12, gaps=2, r=3, row=(3, 5), strip=(46, 14)),
    "hybrid": dict(part="grid", cell=(112, 94), lane=12, fl=(4, 9), seg=46, depth=13, gaps=2, r=3, row=(4, 6), tower=16, strip=(44, 15)),
}
BOWL = sh.box(645935, 5309690, 646535, 5309992)
C = np.array([646222., 5309852.])
P = lambda x, y: sh.Point(x, y)


# ── геометрийн туслахууд ──
def polys(g, least=0.):
    return [q for q in (g.geoms if hasattr(g, "geoms") else [g]) if q.geom_type == "Polygon" and q.area > least]


def lines(g, least=0.):
    if g.is_empty: return []
    g = g if g.geom_type == "LineString" else linemerge([q for q in g.geoms if q.geom_type == "LineString"]) if hasattr(g, "geoms") else g
    return [q for q in (g.geoms if hasattr(g, "geoms") else [g]) if q.geom_type == "LineString" and q.length > least]


def smooth(line, n=3):
    c = np.asarray(line.coords)[:, :2]; ring = np.allclose(c[0], c[-1])
    for _ in range(n):
        a, b = c[:-1], c[1:]; q = np.empty((2 * len(a), 2)); q[0::2] = a * .75 + b * .25; q[1::2] = a * .25 + b * .75
        c = np.r_[q, q[:1]] if ring else np.r_[c[:1], q[1:-1], c[-1:]]
    return sh.LineString(c)


def rounded(g, r): return g.buffer(-r).buffer(2 * r, quad_segs=6).buffer(-r, quad_segs=6)
def ellipse(c, a, b, turn=0): return af.rotate(af.scale(P(*c).buffer(1, quad_segs=48), a, b), turn)
def width(g):
    lo, hi = 0., 200.
    for _ in range(12):
        m = (lo + hi) / 2; lo, hi = (lo, m) if g.buffer(-m).is_empty else (m, hi)
    return 2 * lo


def axis(g):
    """Урт тэнхлэгийн чиглэл (рад), урт, өргөн"""
    c = np.asarray(g.minimum_rotated_rectangle.exterior.coords); a, b = c[1] - c[0], c[2] - c[1]; a, b = (a, b) if np.hypot(*a) >= np.hypot(*b) else (b, a)
    a = a if a[0] > 0 else -a; return math.atan2(a[1], a[0]), float(np.hypot(*a)), float(np.hypot(*b))


class Ground:
    """Гөлгөрүүлсэн гадарга: налуу, өндрийн шугам"""
    def __init__(self, box, step=5.):
        x0, y0, x1, y1 = box; self.x, self.y = np.arange(x0, x1, step), np.arange(y0, y1, step); xx, yy = np.meshgrid(self.x, self.y)
        self.e = gaussian_filter(elev(np.c_[xx.ravel(), yy.ravel()]).reshape(xx.shape), 4.); gy, gx = np.gradient(self.e, step); self.s = gaussian_filter(np.hypot(gx, gy) * 100, 1.2); self.gx, self.gy = gx, gy
        self.at = lambda a, xy: a[np.clip(((xy[:, 1] - y0) / step).round().astype(int), 0, a.shape[0] - 1), np.clip(((xy[:, 0] - x0) / step).round().astype(int), 0, a.shape[1] - 1)]

    def slope(self, g):
        x0, y0, x1, y1 = g.bounds; xx, yy = np.meshgrid(np.arange(x0 + 2, x1, 6), np.arange(y0 + 2, y1, 6)); q = np.c_[xx.ravel(), yy.ravel()]; q = q[sh.contains_xy(g, *q.T)] if len(q) else q
        return float(self.at(self.s, q if len(q) else np.array(g.centroid.coords)).mean())

    def lines(self, levels):
        import contourpy
        gen = contourpy.contour_generator(self.x, self.y, self.e); return [(v, sh.LineString(c)) for v in levels for c in gen.lines(v) if len(c) > 3]

    def over(self, limit):
        import contourpy
        out = []
        for pts, off in zip(*contourpy.contour_generator(self.x, self.y, self.s, fill_type="OuterOffset").filled(limit, 1e6)): out.append(sh.Polygon(pts[off[0]:off[1]], [pts[a:b] for a, b in zip(off[1:-1], off[2:])]).buffer(0))
        return unary_union(out)


class Design:
    def __init__(self, plan, bare=False):
        self.plan, self.st = plan, STYLE[plan]; self.rng = np.random.default_rng(sum(map(ord, plan))); p = self.p = Plan(plan, "A")
        x0, y0, x1, y1 = p.boundary.bounds; self.g = Ground((x0 - 60, y0 - 60, x1 + 60, y1 + 60))
        r = p.roads[p.roads.cls != "walk"]; self.roads = unary_union(list(r.geometry)); self.road_area = unary_union([a.buffer(HW.get(h, 4)) for a, h in zip(r.geometry, r.hw)]); self.main = unary_union([a for a, h in zip(r.geometry, r.hw) if h in ("primary", "secondary", "tertiary")])
        self.kept = unary_union(list(p.kept.geometry)); self.land = p.zones.union_all().buffer(.05)
        self.water = [q for w in self.streams() for q in lines(w.difference(BOWL), 20)]; self.dry = unary_union([p.flood.buffer(1).difference(BOWL), *[w.buffer(9) for w in self.water]])
        self.verge = unary_union([a.buffer(HW.get(h, 4) + (5.6 if HW.get(h, 4) >= 6 else 4.)) for a, h in zip(r.geometry, r.hw)])      # одоогийн замын хажуугийн явган, дугуйн зам
        self.skip = max(polys(self.land.intersection(BOWL)), key=lambda q: q.area)
        if bare: return
        import streets; self.street = streets.links(); own = unary_union([s["geometry"].buffer(HALF[s["cls"]] + .6) for s in self.street]); self.roads = unary_union([self.roads] + [s["geometry"] for s in self.street]); self.verge = self.verge.union(own)
        self.free = self.land.difference(self.verge).difference(self.kept.buffer(7)).difference(self.dry)
        self.bld, self.path, self.park, self.court, self.plaza, self.pond, self.sport, self.play = [], [], [], [], [], [], [], []; self.ger = []

    def streams(self):
        """Үерийн голдрилын дагуу тахиралдсан горхи: эх үүсвэр нь үерийн зурвасын голч шугам"""
        import json
        d = json.loads((ROOT / "web/public/data/flow.geojson").read_text(encoding="utf8")); g = gpd.GeoDataFrame.from_features(d["features"], crs=4326).to_crs(CRS); f = self.p.flood
        out = []
        for l in lines(linemerge([q for a in g.geometry for q in (a.geoms if hasattr(a, "geoms") else [a])]).intersection(f.buffer(2)), 60):
            n = max(3, int(l.length / 9)); q = np.array([l.interpolate(t, normalized=True).coords[0] for t in np.linspace(0, 1, n)]); q = sh.LineString(np.c_[gaussian_filter(q[:, 0], 1.6), gaussian_filter(q[:, 1], 1.6)]); t = np.linspace(0, q.length, n)
            c = np.array([q.interpolate(v).coords[0] for v in t]); d = np.gradient(c, axis=0); d /= np.maximum(np.hypot(*d.T), 1e-6)[:, None]
            out.append(smooth(sh.LineString(c + np.c_[-d[:, 1], d[:, 0]] * (np.sin(t / 13) * 2.6 + np.sin(t / 31) * 2)[:, None]), 2))
        return out

    # ── барилга ──
    def add(self, g, fl, role="res", com=0, roof=0, tag=""):
        for q in polys(g, 70): self.bld.append(dict(role=role, floors=int(fl), com=int(min(com, fl)), roof=int(roof), tag=tag, geometry=q))

    def floors(self, lo=None, hi=None): a, b = self.st["fl"]; return int(self.rng.integers(lo or a, (hi or b) + 1))

    def court_block(self, c, lo=None, hi=None, depth=None, seg=None, gaps=None, com=0, tower=0):
        """Хашаа тойрсон хороолол: өндөр, өнгөөр ялгаатай барилгууд зэрэгцэж, цэцэрлэг рүү нэвтрэх гарцтай"""
        st = self.st; depth, seg, gaps = depth or st["depth"], seg or st["seg"], st["gaps"] if gaps is None else gaps; c = max(polys(c), key=lambda q: q.area); inner = c.buffer(-depth, join_style="mitre")
        inner = max(polys(inner), key=lambda q: q.area) if polys(inner) else None
        if inner is None or inner.area < 240 or width(inner) < depth + 1: return self.bar(c, lo, hi, com)
        inner = rounded(inner, 2.5); ring = c.difference(inner); ext = c.exterior; L = ext.length; n = max(4, round(L / seg)); at = lambda s: np.array(ext.interpolate(s % L).coords[0]); cuts, wide = [], []
        def bend(s): a, b, d = at(s - 9), at(s), at(s + 9); u, v = b - a, d - b; return abs(math.atan2(u[0] * v[1] - u[1] * v[0], u @ v))
        spots = [min(np.arange(-8, 8.1, 2) + (i + .5) * L / n, key=lambda s: bend(s) * 40 + abs(s - (i + .5) * L / n)) for i in range(n)]; out = 1 if ext.is_ccw else -1; doors = self.sunny([at(s) for s in spots], gaps)
        for i, s in enumerate(spots):
            a, d = at(s), at(s + 1) - at(s - 1); m = np.array([-d[1], d[0]]) * out / max(np.hypot(*d), 1e-6); q = sh.LineString([a - m * 2, a + m * (depth + 2.5)]); cuts.append(q.buffer(.04))
            if i in doors: wide.append(q.buffer(5 if depth < 13 else 7.5, cap_style="flat"))
        body = ring.difference(unary_union(wide)) if wide else ring; parts = polys(body.difference(unary_union(cuts)), 60); order = sorted(range(len(parts)), key=lambda i: ext.project(parts[i].centroid)); last = 0; a, b = lo or st["fl"][0], hi or st["fl"][1]; y0, y1 = c.bounds[1], c.bounds[3]
        for k, i in enumerate(order):
            up = (parts[i].centroid.y - y0) / (y1 - y0); f = int(np.clip(round(a + (b - a) * (up * 1.3 - .15) + self.rng.uniform(-.5, .5)), a, b))      # хойд тал өндөр: салхи хаана, өмнөд тал нам: хашаанд нар тусна
            last = f
            self.add(parts[i], max(2, f), com=com if com else int(self.main.distance(parts[i]) < 22 or self.rng.random() < .1), roof=1)
        if tower: q = min(parts, key=lambda q: self.main.distance(q)); t = rounded(af.rotate(sh.box(-11, -11, 11, 11), math.degrees(axis(q)[0])), 3); t = af.translate(t, *np.array(q.centroid.coords[0])); self.tower_at(t, tower)
        self.court.append(inner); return inner

    def sunny(self, at, gaps):
        """Хашааны гарц: өмнө талын завсрууд, хойд тал битүү"""
        n = len(at); y = [q[1] for q in at]; mid = (min(y) + max(y)) / 2; got = []
        for i in np.argsort(y):
            if len(got) < gaps and (not got or y[i] < mid + 4) and all(min((i - k) % n, (k - i) % n) > 1 for k in got): got.append(int(i))
        return set(got)

    def comb(self, q, lo=None, hi=None, com=0):
        """Хойноос урагш сунасан талбай: байрууд хөндлөн зогсож, урд зүг рүү харна"""
        t, L, W = axis(q); d = np.array([math.cos(t), math.sin(t)]); k = np.array([-d[1], d[0]]); m = np.array(q.centroid.coords[0]); depth = min(self.st["depth"], 13); n = max(1, int((L + 20) // (depth + 21))); step = L / n; body = q.buffer(-1)
        for i in range(n):
            v = m + d * (-L / 2 + step * (i + .5)); cut = lines(sh.LineString([v - k * W, v + k * W]).intersection(body), 13)
            if cut: l = max(cut, key=lambda a: a.length); self.row(l, None, lo, hi, com, depth=depth, gap=9., seg=max(self.st["seg"], 30))
        self.garden(q.buffer(-.5), "green")

    def northward(self, q): return abs(math.sin(axis(q)[0])) > .77 and width(q) >= 22 and axis(q)[1] > 40

    def tower_at(self, t, fl):
        if self.free.buffer(4).contains(t):
            keep = [];
            for b in self.bld:
                g = b["geometry"]
                if g.intersects(t.buffer(3)): g = g.difference(t.buffer(3)); parts = polys(g, 90); keep += [{**b, "geometry": q} for q in parts]
                else: keep.append(b)
            self.bld = keep; self.add(t, fl, com=1, tag="tower")

    def bar(self, c, lo=None, hi=None, com=0):
        """Нарийн талбай: урт тэнхлэг дагасан цуваа"""
        if self.northward(c): return self.comb(c, lo, hi, com)
        t, L, W = axis(c); d = np.array([math.cos(t), math.sin(t)]); m = np.array(c.centroid.coords[0]); body = c if width(c) < 15 else c.intersection(sh.LineString([m - d * L, m + d * L]).buffer(self.st["depth"] / 2))
        return self.row(sh.LineString([m - d * L / 2, m + d * L / 2]), body, lo, hi, com)

    def row(self, line, body=None, lo=None, hi=None, com=0, depth=None, gap=8., seg=None):
        depth, seg = depth or self.st["depth"], seg or self.st["seg"]; body = body if body is not None else line.buffer(depth / 2, cap_style="flat"); n = max(1, round((line.length + gap) / (seg + gap))); step = (line.length + gap) / n
        if line.length < 12: return
        for i in range(n):
            q = substring(line, i * step, i * step + step - gap)
            if q.length > 9: b = q.buffer(depth / 2 + .6, cap_style="flat").intersection(body); self.add(b, self.floors(*(lo, hi) if lo else self.st["row"]), com=com, roof=1)

    # ── хуваалт ──
    def cells(self, S, part=None, size=None, lane=None, turn=None, main=True):
        """S-ийг хороолол болгон хувааж (зурвасыг нь хассан) нүднүүд, гудамжны тэнхлэгийг буцаана"""
        st = self.st; part = part or st["part"]; cu, cv = size or st["cell"]; t, L, W = axis(S); t = turn if turn is not None else t; m = np.array(S.centroid.coords[0]); u, v = np.array([math.cos(t), math.sin(t)]), np.array([-math.sin(t), math.cos(t)])
        q = np.asarray(S.exterior.coords) - m; a, b = q @ u, q @ v; nu, nv = max(1, round(np.ptp(a) / cu)), max(1, round(np.ptp(b) / cv)); gu, gv = np.linspace(a.min(), a.max(), nu + 1), np.linspace(b.min(), b.max(), nv + 1); k = 2.5 if part == "warp" else 0.
        def f(x, y): x, y = x + k * np.sin(y / 37 + m[0]) + k * .5 * np.sin(x / 23), y + k * np.sin(x / 41 + m[1]) + k * .5 * np.cos(y / 27); return m + np.outer(x, u) + np.outer(y, v)
        s = np.linspace(a.min() - 30, a.max() + 30, 60); w = np.linspace(b.min() - 30, b.max() + 30, 60); cut = [sh.LineString(f(np.full(60, x), w)) for x in gu[1:-1]] + [sh.LineString(f(s, np.full(60, y))) for y in gv[1:-1]]
        cls = ["local"] * len(cut); long = nu - 1 + (nv - 1) // 2      # урт тэнхлэгийн дундах гудамж нь гол гудамж
        if main and nv > 1 and L > 190: cls[long] = "main"
        return self.split(S, cut, cls)

    def split(self, S, cut, cls):
        net = [(q, k) for l, k in zip(cut, cls) for q in lines(l.intersection(S), 14)]; body = S.difference(unary_union([q.buffer(HALF[k] + .4, cap_style="flat") for q, k in net])) if net else S; [self.roadway([q], S, k) for q, k in net]; return [q for q in polys(body, 160)]

    def roadway(self, net, S=None, cls="local"):
        for q in net:
            c = np.asarray(q.coords)[:, :2]
            for end in (0, -1):      # үзүүрийг одоогийн замд залгана
                if 0 < (d := self.roads.distance(P(*c[end]))) < 24: n = np.array(sh.shortest_line(P(*c[end]), self.roads).coords[1]); c = np.r_[[n], c] if end == 0 else np.r_[c, [n]]
            l = sh.LineString(c)
            rest = l.difference(self.kept.buffer(HALF["lane"] + .2))
            for k in ("main", "local", "lane")[("main", "local", "lane").index(cls):]:      # үлдэх барилгад ойртсон хэсэгт огтлол нарийсна
                got = lines(rest if k == "lane" else rest.difference(self.kept.buffer(HALF[k] + .1)), 14 if k == "lane" else 40); self.street += [dict(cls=k, geometry=q) for q in got]; rest = rest.difference(unary_union(got).buffer(.01)) if got else rest

    def terraces(self, S, lo=None, hi=None, space=31.):
        """Өндрийн шугам дагасан эгнээ: шат дараалсан байшин, доогуур нь нарийн гудамж"""
        e = self.g.at(self.g.e, np.asarray(S.exterior.coords)[:, :2]); got = []; body = S.buffer(-7)
        for _, l in self.g.lines(np.arange(math.floor(e.min()) + 1.5, e.max(), 1.)):
            q = l.intersection(body)
            if got: q = q.difference(unary_union(got).buffer(space))
            for a in lines(q, 46): got.append(smooth(a.simplify(2.), 3))
        for a in got:
            self.row(a, None, lo, hi, gap=9., depth=min(self.st["depth"], 11.5)); o = a.parallel_offset(space / 2 - 1, "left"); lane = [k for k in lines(o.intersection(S.buffer(-2)), 24)]; self.path += [dict(w=3.4, kind="lane", geometry=smooth(k.simplify(1.5), 2)) for k in lane]
        return got

    # ── цэцэрлэг, ус, спорт ──
    def garden(self, S, kind="park"):
        self.park.append(dict(kind=kind, geometry=S))
        if S.area < 900: return
        for q in polys(S.buffer(-7), 500):
            loop = smooth(q.exterior.simplify(9), 3); self.path.append(dict(w=2.6, kind="path", geometry=loop)); t, L, W = axis(q)
            if L > 70:
                m = np.array(q.centroid.coords[0]); d = np.array([math.cos(t), math.sin(t)]); k = np.array([-d[1], d[0]]); s = np.linspace(-L / 2, L / 2, 24); self.path += [dict(w=2.2, kind="path", geometry=x) for x in lines(sh.LineString(m + np.outer(s, d) + np.outer(np.sin(s / 17) * min(W / 5, 13), k)).intersection(q), 20)]
        if width(S) > 26 and kind == "park": c = sh.maximum_inscribed_circle(S).coords[0]; self.play.append(P(*c).buffer(min(9, width(S) / 5)))

    def lake(self, c, a, b, turn=0):
        t = np.linspace(0, 2 * np.pi, 60, endpoint=False); r = 1 + .13 * np.sin(2 * t + c[0]) + .1 * np.sin(3 * t + 1.7); q = af.translate(af.rotate(sh.Polygon(np.c_[a * r * np.cos(t), b * r * np.sin(t)]), turn, origin=(0, 0)), *c); self.pond.append(q); return q

    def campus(self, S, role="school", fl=3):
        """Сургууль, цэцэрлэг: L хэлбэрийн барилга, гүйлтийн зам, сагсны талбай"""
        t, L, W = axis(S); deg = math.degrees(t); m = np.array(sh.maximum_inscribed_circle(S.buffer(-1)).coords[0]) if S.area > 0 else 0; put = lambda g, x, y: af.translate(af.rotate(g, deg, origin=(0, 0)), *(m + np.array([math.cos(t), math.sin(t)]) * x + np.array([-math.sin(t), math.cos(t)]) * y))
        k = (1., .85, .7, .58) if role == "school" else (1., .8, .62)
        base = unary_union([sh.box(-34, -8, 34, 8), sh.box(-34, -30, -18, -6), sh.box(16, -24, 30, -6)]) if role == "school" else unary_union([sh.Point(0, 0).buffer(15), sh.box(-26, -6, 26, 6), sh.Point(24, -8).buffer(9), sh.Point(-24, -8).buffer(9)])
        for f in k:
            for x in np.arange(-L / 2, L / 2, 8):
                for y in np.arange(-W / 2, W / 2, 6):
                    b = put(af.scale(base, f, f, origin=(0, 0)), x, y)
                    if not S.contains(b): continue
                    left = S.difference(b.buffer(6)); best = None
                    if role == "school":
                        for g in (1., .8, .64, .5):
                            tr = af.scale(sh.LineString([(-27, 0), (27, 0)]).buffer(21), g, g, origin=(0, 0))
                            for dx in np.arange(-L / 2, L / 2, 9):
                                for dy in np.arange(-W / 2, W / 2, 8):
                                    if left.contains(q := put(tr, dx, dy)): best = q; break
                                if best: break
                            if best: break
                        if best is None and f > .6: continue
                    self.add(b, fl if role == "school" else 2, role=role); self.park.append(dict(kind="yard", geometry=S))
                    if best is not None: self.sport.append(dict(kind="track", turn=deg, geometry=best)); left = left.difference(best.buffer(4))
                    for g in (put(sh.box(-14, -7.5, 14, 7.5), 0, 0),):
                        for dx in np.arange(-L / 2, L / 2, 8):
                            hit = next((q for dy in np.arange(-W / 2, W / 2, 6) if left.contains(q := put(sh.box(-14, -7.5, 14, 7.5), dx, dy))), None)
                            if hit is not None: self.sport.append(dict(kind="ball", turn=deg, geometry=hit)); left = left.difference(hit.buffer(3)); break
                    if role == "kinder" and len(q := polys(left.buffer(-5), 60)): self.play.append(P(*sh.maximum_inscribed_circle(max(q, key=lambda z: z.area)).coords[0]).buffer(6))
                    return True
        return False

    # ── өмнөд хотгорын гол зохиомж ──
    def hero(self, S):
        return getattr(self, "hero_" + self.plan)(S)

    def brook(self, S, *pts, bank=13):
        """Хойд толгодоос орж ирэх горхи: зохиомжийн дундуур дамжуулж, хоёр эрэг дагуу зам, мод тавина"""
        l = smooth(sh.LineString([(646284, 5309992), *pts]), 3); self.water.append(l.intersection(S.buffer(4))); self.brooks = getattr(self, "brooks", []) + [l.buffer(bank)]
        for q in polys(l.buffer(bank).intersection(S), 100): self.park.append(dict(kind="brook", geometry=q))
        self.path += [dict(w=2.8, kind="path", geometry=k) for o in ("left", "right") for k in lines(l.parallel_offset(bank - 4, o).intersection(S), 25)]; return S.difference(l.buffer(bank + 1))

    def fill(self, cells, **k):
        for c in cells:
            c = c.buffer(-1.2); q = polys(c, 200)
            for c in q:
                w = width(c)
                if c.area < 420 or w < 15: self.garden(c)
                elif w < 34: self.bar(c, k.get("lo"), k.get("hi"), k.get("com", 0))
                else: self.court_block(rounded(c, self.st["r"]) if width(c) > 40 else c, **k)

    def hero_soft(self, S):
        """Горхи дагасан цэцэрлэгийг тойрсон олон жижиг, зөөлөн хэлбэртэй хашаат хороолол"""
        s = np.linspace(0, 1, 40); x = 645945 + s * 575; y = 5309925 - s * 165 + np.sin(s * 9.2) * 26; line = smooth(sh.LineString(np.c_[x, y]), 1); band = line.buffer(21).intersection(S); self.water.append(line.intersection(S.buffer(4)))
        for q in polys(band, 300): self.garden(q)
        for t in (.52,): self.lake(line.interpolate(t, normalized=True).coords[0], 15, 9, 20)
        j = line.interpolate(line.project(P(646290, 5309850))).coords[0]; q = line.interpolate(.52, normalized=True).coords[0]; sq = P(q[0], q[1] + 36).buffer(24, quad_segs=24).intersection(S); self.plaza.append(sq); self.garden(sq.buffer(17).intersection(S), "green"); rest = self.brook(S, (646276, 5309940), j).difference(line.buffer(25)).difference(sq.buffer(18)); self.path += [dict(w=3.2, kind="path", geometry=smooth(k.simplify(2), 2)) for o in ("left", "right") for k in lines(line.parallel_offset(17, o).intersection(S), 30)]
        for q in polys(rest, 700): self.fill(self.cells(q, "warp", (72, 62), 8, turn=-.07))

    def hero_super(self, S):
        """Нуурт том хүрээлэнг зууван цагирган барилга тойрно; захаар нь том хороолол, өндөр цамхаг"""
        c = C + (0, -4); S0 = S; S = self.brook(S, (646290, 5309930), (646262, 5309880), (646240, 5309848), bank=9).union(ellipse(c, 148, 66, -4).intersection(S)); S = self.brook(S, bank=.1) if False else S; self.water.append(smooth(sh.LineString([c + (40, -8), c + (74, -50), c + (80, -118)]), 3)); park = ellipse(c, 148, 66, -4); ring = ellipse(c, 168, 86, -4); self.garden(park.intersection(S)); self.lake(c + (28, 0), 44, 18, -6); self.plaza.append(P(*(c + (-86, 2))).buffer(27, quad_segs=24)); e = ring.exterior; n = 12; L = e.length
        for i in range(n):
            q = substring(e, i * L / n + 6, (i + 1) * L / n - 6); b = q.buffer(7, cap_style="flat").intersection(S.buffer(-2))
            if b.area > 420 and not (b.centroid.y < c[1] - 45 and abs(b.centroid.x - c[0]) < 75): self.add(b, 8 + round(2.4 * math.sin(i * 1.1)), com=1 if i % 3 == 0 else 0, roof=1)
        road = ellipse(c, 187, 105, -4); self.roadway([q for q in lines(road.exterior.intersection(S0.buffer(-4)), 40)], cls="main"); outer = S.difference(road.buffer(9.7)); xs = polys(outer, 900)
        for q in xs: self.fill(self.cells(q, "grid", (96, 84), 12), tower=15)

    def hero_local20(self, S):
        """Дугуй төв талбайгаас цацарсан өргөн чөлөөнүүд, төвөө тойрсон тахир хорооллууд"""
        c = C + (6, 0); u = lambda a, r: tuple(c + r * np.array([math.cos(math.radians(a)), math.sin(math.radians(a))])); [self.garden(sh.LineString([u(a, 36), u(a, 158)]).buffer(6.5, cap_style="flat").intersection(S), "green") for a in (67.5, 292.5)]; self.plaza.append(P(*c).buffer(31)); radii = [(39, 86.5, 8), (101.5, 154.5, 8), (170, 224.5, 16), (239.5, 330, 16)]; big = lambda i, n: i * 8 / n % 8 in (0, 4)
        a0 = math.pi / 8; ray = lambda a, r0, r1: sh.LineString([c + r0 * np.array([math.cos(a), math.sin(a)]), c + r1 * np.array([math.cos(a), math.sin(a)])]); net = []
        for r0, r1, n in radii:
            for i in range(n):
                a, b = a0 + i * 2 * math.pi / n, a0 + (i + 1) * 2 * math.pi / n; k = 9.8 if big(i, n) else 7.5; k2 = 9.8 if big(i + 1, n) else 7.5; t = lambda r: np.linspace(a + k / r, b - k2 / r, 18); q = sh.Polygon(np.r_[c + r1 * np.c_[np.cos(t(r1)), np.sin(t(r1))], c + r0 * np.c_[np.cos(t(r0)), np.sin(t(r0))][::-1]]).intersection(S.buffer(-1))
                self.fill(polys(q, 200), com=1 if r0 < 50 else 0, lo=5 if r0 < 120 else 4, hi=7 if r0 < 50 else 6)
        for i in range(8):
            if i not in (1, 6): self.roadway(lines(ray(a0 + i * math.pi / 4, 94, 340).intersection(S), 30), cls="main" if i in (0, 4) else "local"); self.path += [dict(w=5., kind="walk", geometry=q) for q in lines(ray(a0 + i * math.pi / 4, 30, 88).intersection(S), 20)]
            else: self.path += [dict(w=2.8, kind="walk", geometry=q) for o in ("left", "right") for q in lines(ray(a0 + i * math.pi / 4, 34, 160).parallel_offset(4.6, o).intersection(S), 20)]
        for i in range(8): net += lines(ray(a0 + (i + .5) * math.pi / 4, 162, 340).intersection(S), 30)
        for r in (94, 162.25, 232): net += lines(P(*c).buffer(r, quad_segs=40).exterior.intersection(S), 40)
        self.roadway(net)

    def hero_terrain(self, S):
        """Амфитеатр шиг шатлан буусан тахир эгнээнүүд, дундуур нь каскад цөөрөм"""
        line = smooth(sh.LineString([(646205, 5309985), (646232, 5309925), (646205, 5309860), (646235, 5309795), (646222, 5309715)]), 3); band = line.buffer(26).intersection(S)
        for q in polys(band, 300): self.garden(q)
        for t in (.36, .7): self.lake(line.interpolate(t, normalized=True).coords[0], 14, 8, 5)
        self.water.append(line.intersection(S)); sq = P(646268, 5309842).buffer(23, quad_segs=24); self.plaza.append(sq); self.garden(sq.buffer(17).intersection(S), "green"); side = S.difference(line.buffer(31)).difference(sq.buffer(18)); x = np.arange(645930, 646540, 6.); wave = lambda y: sh.LineString(np.c_[x, y + 9 * np.sin((x - 645930) / 62) + ((x - 646222) / 300) ** 2 * 30]); base = 5309704; ways = [(wave(base + 34 * 2 + 17), "local"), (wave(base + 34 * 5 + 17), "main")] + [(sh.LineString([(v, 5309690), (v + 14, 5310000)]), "lane") for v in (646078, 646372)]      # эгнээ дундуурх хоёр гудамж, хоёр хөндлөн гарц
        [self.roadway(lines(l.intersection(S), 30), cls=k) for l, k in ways]; cross = unary_union([l.buffer(HALF[k] + 1.5) for l, k in ways if k == "lane"])
        for i, y in enumerate(np.arange(5309704, 5309990, 34.)):
            w = sh.LineString(np.c_[x, y + 9 * np.sin((x - 645930) / 62) + ((x - 646222) / 300) ** 2 * 30])
            for q in lines(w.intersection(side.buffer(-9)).difference(cross), 24): self.row(q, None, 4 + i // 4, 5 + i // 4, depth=12.5, gap=12, seg=52)
            self.path += [dict(w=3.6, kind="lane", geometry=q) for q in lines(af.translate(w, 0, 17).intersection(S.buffer(-2)), 30) if i not in (2, 5)]

    def hero_hybrid(self, S):
        """Өмнө зүг рүү нээгдсэн хавирган сар, урд нь том зүлэг; хоёр жигүүрт хашаат хороолол, гудамж дагуу цамхаг"""
        k = np.array([646226., 5309752.]); arc = lambda r, a, b: sh.LineString([k + r * np.array([math.cos(t), math.sin(t)]) for t in np.linspace(math.radians(a), math.radians(b), 70)])
        for i, (a, b) in enumerate(((4, 32), (35, 61), (70, 88.5), (91.5, 110), (119, 145), (148, 176))): self.add(arc(128, a, b).buffer(7.5, cap_style="flat").intersection(S.buffer(-1)), 7 if i in (2, 3) else 6, com=1, roof=1)
        S0 = S; S = self.brook(S, (646286, 5309915), (646277, 5309866), (646266, 5309825), (646244, 5309786), bank=8).union(P(*k).buffer(118).intersection(S)); self.water.append(smooth(sh.LineString([k + (30, 28), k + (66, 12), k + (74, -30)]), 3)); lawn = P(*k).buffer(113, quad_segs=40).intersection(sh.box(k[0] - 200, k[1] - 4, k[0] + 200, k[1] + 200)).intersection(S); self.garden(lawn); self.lake(k + (0, 30), 32, 12); self.roadway([q for q in lines(arc(148, 0, 180).intersection(S0), 40)], cls="main"); self.plaza.append(P(*(k + (-4, 80))).buffer(23, quad_segs=24))
        rest = S.difference(P(*k).buffer(157.7, quad_segs=40))
        for q in polys(rest, 700): self.fill(self.cells(q, "grid", (76, 66), 11), tower=16)

    # ── бүтэн газар ──
    def draw(self):
        steep = self.g.over(20).buffer(-4).buffer(9).buffer(-5).union(af.rotate(ellipse((646135, 5310165), 92, 135), 18)).union(ellipse((646245, 5310120), 95, 62, -28)).union(ellipse((645560, 5310560), 60, 90, 25)); mid = self.g.over(12.5).buffer(-6).buffer(12).buffer(-6); body = self.free.buffer(-5).buffer(5); left = self.land.difference(self.verge).difference(body)
        S0 = [q for q in polys(body, 400) if q.intersects(BOWL) and q.intersection(BOWL).area > .5 * q.area]; bowl = unary_union([q.buffer(11) for q in S0 if q.area > 3000]).buffer(-11).intersection(BOWL) if S0 else sh.Polygon()
        big = max(polys(bowl), key=lambda q: q.area); self.dry_in = big.intersection(self.dry); self.hero(big); rest = body.difference(big.buffer(3)); campus = self.schools(rest); rest = rest.difference(campus.buffer(4))
        for S in polys(rest, 250):
            forest = S.intersection(steep); hill = S.difference(steep).intersection(mid); flat = S.difference(steep).difference(mid)
            for q in polys(forest, 60): self.garden(q, "forest")
            for q in polys(hill, 60):
                if q.area < 1500 or width(q) < 30: self.strip(q)
                else: self.terraces(q, *((3, 5) if self.plan != "super" else (4, 6)))
            for q in polys(flat, 60): self.quarter(q)
        self.left = left; self.top(); self.clean(); return self

    def strip(self, q):
        w = width(q)
        if w < 13 or q.area < 480: self.garden(q, "green")
        elif self.northward(q): self.comb(q, *self.st["row"])
        else:
            seg, gap = self.st["strip"]; t, L, W = axis(q); d = np.array([math.cos(t), math.sin(t)]); m = np.array(q.centroid.coords[0])
            if w > 17 and self.st["part"] == "warp": m = m + np.array([-d[1], d[0]]) * (w - 17) / 4
            c = np.array([m + d * v for v in np.linspace(-L / 2, L / 2, 25)]); k = np.array([-d[1], d[0]]); mid = []      # цуваа талбайн голын шугамыг дагана
            for v in c:
                cut = lines(sh.LineString([v - k * W, v + k * W]).intersection(q)); mid += [np.array(max(cut, key=lambda a: a.length).interpolate(.5, normalized=True).coords[0])] if cut else []
            if len(mid) < 5: return self.garden(q, "green")
            mid = np.array(mid); mid = np.c_[gaussian_filter(mid[:, 0], 2.2), gaussian_filter(mid[:, 1], 2.2)]; self.row(sh.LineString(mid), q.buffer(-1), *self.st["row"], gap=gap, seg=seg, depth=min(self.st["depth"], w - 3) if seg != 19 else 17)

    def quarter(self, q):
        """Нэг тэгш хэсэг: том бол хорооллуудад хуваана, нарийн бол цуваа, жижиг бол цэцэрлэг"""
        w = width(q)
        if w < 34 or q.area < 1900: return self.strip(q)
        if self.st["part"] == "contour" and w < 62: return self.fill(self.cells(q, "grid", (86, 80), 9)) if w > 40 else self.strip(q)
        if self.st["part"] == "contour" and q.area > 5200: return self.terraces(q, 3, 5)
        self.fill(self.cells(q), tower=self.st.get("tower", 0) if self.main.distance(q) < 30 and q.area > 5000 else 0)

    def schools(self, rest):
        """Сургууль 2, цэцэрлэг 4: тэгш, том талбайг байршлаар нь"""
        used = []; near = lambda x, y, least, r=170: sorted([q for S in polys(rest.difference(unary_union(used).buffer(4)) if used else rest, least) for q in [S] if q.distance(P(x, y)) < r and self.g.slope(q) < 14], key=lambda q: q.distance(P(x, y)) - min(q.area, 9000) / 90)
        for role, x, y, size in (("school", 645800, 5309985, 78), ("school", 646740, 5310390, 70), ("school", 644730, 5310250, 70), ("kinder", 645690, 5310120, 42), ("kinder", 646700, 5310180, 42), ("kinder", 645060, 5310440, 42), ("kinder", 645420, 5310360, 42)):
            for S in near(x, y, 1500)[:6]:
                t = axis(S)[0]; c = np.array(sh.shortest_line(P(x, y), S.buffer(-min(18, width(S) / 2 - 1))).coords[1]) if not S.buffer(-min(18, width(S) / 2 - 1)).is_empty else np.array(S.centroid.coords[0]); q = S.intersection(af.translate(af.rotate(sh.box(-size, -size * .75, size, size * .75), math.degrees(t), origin=(0, 0)), *c)); q = max(polys(q), key=lambda a: a.area)
                if self.campus(q.buffer(-2), role): used.append(q); break
        return unary_union(used) if used else sh.Polygon()

    def top(self):
        """Толгойн орой: харах талбай, хотгороос өгсөх шатан зам"""
        e = self.g.e.copy(); xx, yy = np.meshgrid(self.g.x, self.g.y); w = sh.contains_xy(sh.box(646080, 5310060, 646340, 5310260), xx.ravel(), yy.ravel()).reshape(xx.shape); i = np.argmax(np.where(w, e, -1)); top = np.array([xx.ravel()[i], yy.ravel()[i]]); self.plaza.append(P(*top).buffer(13)); self.summit = P(*top)
        s = np.linspace(0, 1, 30); a = np.array([646178., 5310012.]); self.path.append(dict(w=4., kind="walk", geometry=sh.LineString(a + np.outer(s, top - a) + np.outer(np.sin(s * 12) * 9 * (1 - s), [1, 0]))))

    def clean(self):
        """Давхцал арилгана: барилга үлдэх барилга, зам, ус, бие биенээ хүндэлнэ; гудамж барилга дайрахгүй"""
        wet = unary_union([w.buffer(5) for w in self.water] + [q.buffer(2) for q in self.pond]); bad = unary_union([self.road_area.buffer(3.), self.kept.buffer(6), wet, self.p.flood]); land = self.land; got = []; tree = []
        lanes = unary_union([s["geometry"].buffer(HALF[s["cls"]] + .6) for s in self.street]) if self.street else sh.Polygon()
        for b in sorted(self.bld, key=lambda b: (b["role"] == "res", b["tag"] != "tower", -b["geometry"].area)):
            g = b["geometry"].difference(bad).intersection(land).difference(lanes)
            if tree: near = sh.STRtree(tree); hit = [tree[i] for i in near.query(g.buffer(3))]; g = g.difference(unary_union(hit).buffer(.03)) if hit else g
            q = polys(g.buffer(-2.2).buffer(2.2, join_style="mitre", mitre_limit=2.5).intersection(g), 80 if b["tag"] != "view" else 20)
            if not q: continue
            q = max(polys(max(q, key=lambda a: a.area).simplify(.15).difference(self.p.flood.buffer(.1))) or q, key=lambda a: a.area)
            if q.area < .5 * b["geometry"].area or (width(q) < 6.5 and b["tag"] != "view") or self.g.slope(q) > 30: continue
            got.append({**b, "geometry": q}); tree.append(q)
        self.bld = got; allb = unary_union(tree).buffer(1.2); walk = []
        for a in self.path:
            for q in lines(a["geometry"].intersection(land).difference(allb), 8): walk.append({**a, "geometry": q})
        self.join(allb); self.roads_done(allb)
        self.path = walk + self.lost; self.plaza = [q for a in self.plaza for q in polys(a.intersection(land).difference(self.road_area), 40)]; self.pond = [q for a in self.pond for q in polys(a.difference(allb.buffer(3)).difference(unary_union([self.road_area.buffer(2), self.rows])).intersection(land), 30)]; self.nomad(); self.pave(allb)

    def old(self):
        """Талбай доторх, орчмын одоогийн машин зам: тэнхлэг, хагас өргөн"""
        r = self.p.roads[self.p.roads.cls != "walk"].explode(index_parts=False); r = r[r.distance(self.p.boundary) < 25]; return [(g, EXIST.get(h, 4)) for g, h in zip(r.geometry, r.hw)]

    def roads_done(self, built):
        """Мухар үзүүрийг холбож, эргэх талбай гаргаж сүлжээг дуусгана"""
        import streets
        more = streets.through(self.street, [g for g, _ in self.old()], self.kept)
        if more:
            self.street += more; way = unary_union([s["geometry"].buffer(HALF["main"] + .6) for s in more]); keep = []
            for b in self.bld:
                if b["geometry"].intersects(way):
                    q = polys(b["geometry"].difference(way).buffer(-2.5).buffer(2.5, join_style="mitre"), 110); q = max(q, key=lambda a: a.area) if q else None
                    if q is None or q.area < .4 * b["geometry"].area or width(q) < 8: continue
                    b = {**b, "geometry": q}
                keep.append(b)
            self.bld = keep
        built = unary_union([b["geometry"] for b in self.bld]); area = unary_union([self.land.buffer(6), self.road_area]).intersection(self.p.boundary); self.street, self.turn, steps = streets.finish(self.street, self.old(), built, self.kept, area, self.dry, unary_union([q.buffer(9) for q in self.plaza] + self.pond)); self.rows = unary_union([s["geometry"].buffer(HALF[s["cls"]] + .5) for s in self.street] + self.turn) if self.street else sh.Polygon(); self.lost += [dict(w=3., kind="walk", geometry=q) for q in steps]

    def pave(self, built):
        """Дугуйн сүлжээ, гудамжны бодит гадаргуу"""
        import streets
        built = unary_union([b["geometry"] for b in self.bld]); old = self.old(); water = unary_union([w.buffer(2.5) for w in self.water] + self.pond); hill = self.summit; mid = lambda g: g.centroid.coords[0]
        goals = [mid(b["geometry"]) for b in self.bld if b["role"] != "res"] + [mid(q) for q in self.plaza if q.distance(hill) > 20] + [mid(q["geometry"]) for q in self.sport if q["kind"] == "rink"] + [(644600, 5310330), (644900, 5310470), (645330, 5310420), (646820, 5310330), (646560, 5309730)]
        way = [a["geometry"] for a in self.path if a["w"] >= 2.6 and a["geometry"].length > 40]; self.bike = streets.cycle(self.street, old, way, goals, self.land.buffer(5).intersection(self.p.boundary), self.kept, built); self.F, self.pts = streets.surfaces(self.street, self.turn, self.bike, old, self.land, self.kept, built, water, self.p.boundary)

    def nomad(self):
        """Монгол өнгө төрх: талбайн хойгуур гэр асрууд, хүрээлэнд өвлийн мөсөн гулгуур"""
        built = unary_union([b["geometry"] for b in self.bld]); wet = unary_union([w.buffer(5) for w in self.water] + [q.buffer(3) for q in self.pond]); road = unary_union([self.road_area, self.rows]); hard = unary_union([built.buffer(3), wet, road, self.kept.buffer(3), self.p.flood])
        for g in self.plaza:
            c = np.array(g.centroid.coords[0]); R = math.sqrt(g.area / math.pi); hill = P(*c).distance(self.summit) < 15
            if R < 10: continue
            big = R > 20 and not hill; n = 7 if big else 5 if hill else 3
            for a in sorted(range(0, 360, 15), key=lambda a: abs((a - 90 + 180) % 360 - 180)):
                first = big and n == 7; r = 8.5 if first else 5. if big else 4.2; D = R + r + (2 if big else 2.8); q = P(*(c + D * np.array([math.cos(math.radians(a)), math.sin(math.radians(a))]))).buffer(r)      # хойморт том өргөө, хоёр талаар нь бага гэрүүд
                if n and self.land.contains(q) and not q.intersects(hard) and all(q.distance(o) > 3 for o in self.ger): self.ger.append(q); n -= 1
        bar = unary_union([hard, *[a["geometry"].buffer(a["w"] / 2 + 1) for a in self.path if a["kind"] == "walk"], *[q.buffer(3) for q in self.plaza + self.ger], *[s["geometry"].buffer(3) for s in self.sport]]); park = unary_union([a["geometry"] for a in self.park if a["kind"] in ("park", "green")]).buffer(.1).difference(bar); got = []
        yard = unary_union([q.buffer(-3) for q in self.court]).difference(bar) if self.court else sh.Polygon(); pool = sorted(polys(park, 900), key=lambda q: P(*C).distance(q)) + sorted(polys(yard, 700), key=lambda q: -q.area)[:40]      # хүрээлэнд багтахгүй бол том хашаанд
        for S in pool:
            t = axis(S)[0]; x0, y0, x1, y1 = S.bounds; hit = None; core = S.buffer(-8); sh.prepare(S); xx, yy = np.meshgrid(np.arange(x0, x1, 8), np.arange(y0, y1, 8)); spot = np.c_[xx.ravel(), yy.ravel()]; spot = spot[sh.contains_xy(core, *spot.T)]
            for k in (1., .82, .66, .52):
                base = af.rotate(sh.box(-26, -13, 26, 13).buffer(-7).buffer(7), math.degrees(t), origin=(0, 0)); base = af.scale(base, k, k, origin=(0, 0)); hit = next((q for x, y in spot if S.contains(q := af.translate(base, x, y)) and self.g.slope(q) < 9), None)
                if hit is not None: break
            if hit is not None and all(hit.distance(o) > 220 for o in got): got.append(hit); self.sport.append(dict(kind="rink", turn=math.degrees(t), geometry=hit))
            if len(got) == 3: break
        ice = unary_union(got).buffer(1) if got else sh.Polygon(); self.play = [q for q in self.play if not q.intersects(ice)]; self.path = [{**a, "geometry": q} for a in self.path for q in lines(a["geometry"].difference(ice), 6)]

    def join(self, built):
        """Одоогийн замтай холбогдоогүй гудамжийг ойрын зам, гудамж руу сунгана; барилга саад болбол явган зам болгоно"""
        r = self.p.roads; ax = r[r.cls.isin(["arterial", "local", "service"])].geometry.union_all(); block = unary_union([built, self.kept.buffer(2)]); self.lost = []; todo = list(self.street); done = []
        while todo:
            hit = [s for s in todo if s["geometry"].distance(ax) < 26 or any(s["geometry"].distance(d["geometry"]) < .3 for d in done)]
            if not hit:
                best = None; net = unary_union([ax] + [d["geometry"] for d in done])
                for s in todo:
                    for e in (0, -1):
                        q = sh.shortest_line(P(*s["geometry"].coords[e][:2]), net)
                        if q.length < 75 and not q.buffer(HALF["lane"] - 1).intersects(block) and (best is None or q.length < best[0]): best = (q.length, s, e, q.coords[1])
                if best is None: self.lost = [dict(w=3., kind="walk", geometry=s["geometry"]) for s in todo]; break
                _, s, e, c = best; g = [a[:2] for a in s["geometry"].coords]; s["geometry"] = sh.LineString([c] + g if e == 0 else g + [c]); hit = [s]
            done += hit; todo = [s for s in todo if not any(s is h for h in hit)]
        self.street = done

    def save(self):
        OUT.mkdir(parents=True, exist_ok=True); tmp = tempfile.TemporaryDirectory(); f = pathlib.Path(tmp.name) / f"{self.plan}.gpkg"; wrap = lambda r: r if isinstance(r, dict) else {"geometry": r}
        self.street = [dict(cls=s["cls"], w=2 * SECT[s["cls"]][0], geometry=s["geometry"]) for s in self.street]; surf = [dict(kind=k, geometry=g) for k, g in self.F.items() if not g.is_empty]
        for k, v in dict(surf=surf, item=self.pts, bike=self.bike, bld=self.bld, street=self.street, path=self.path, park=self.park, court=self.court, plaza=self.plaza, pond=self.pond, sport=self.sport, play=self.play, ger=self.ger, water=[q for w in self.water for q in lines(w, 5)], left=polys(self.left, 5), land=polys(self.land, 5)).items():
            if v: gpd.GeoDataFrame([wrap(r) for r in v], geometry="geometry", crs=CRS).to_file(f, layer=k, driver="GPKG")
        shutil.copyfile(f, OUT / f.name); tmp.cleanup()      # түр хавтаст бичээд нэг удаа хуулна: хамаагүй хурдан
        b = [x for x in self.bld if x["role"] == "res"]; hh = sum(x["geometry"].area * (x["floors"] - x["com"]) for x in b) * .75 / 60
        print(self.plan, "барилга", len(self.bld), "айл", round(hh), "суурь га", round(sum(x["geometry"].area for x in self.bld) / 1e4, 1), "гудамж м", round(sum(s["geometry"].length for s in self.street)), "сургууль, цэцэрлэг", sum(x["role"] != "res" for x in self.bld))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8"); a = argparse.ArgumentParser(); a.add_argument("--plan", choices=PLANS); a = a.parse_args()
    if a.plan: Design(a.plan).draw().save()
    else:
        jobs = [subprocess.Popen([sys.executable, "-B", __file__, "--plan", q]) for q in PLANS]
        if any([j.wait() for j in jobs]): raise SystemExit("алдаа гарлаа")
