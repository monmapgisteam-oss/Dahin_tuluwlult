"""Гудамжны сүлжээ, хөндлөн огтлол: машин зам, ногоон зурвас, дугуйн зам, явган зам тус бүр өөрийн өргөн, байрлалтай.

  python -B planning/streets.py        # одоогийн мухар, тасархай замыг холбох шинэ гудамж: outputs/master/links.gpkg (master.py автоматаар дуудна)

Хөндлөн огтлол (тэнхлэгээс нэг тал, м): БНбД 32-04-06 — эгнээ 3.0–3.5, нэг урсгалтай дугуйн зам ≥ 1.5, замаас ≥ 1.2; БНбД 35-01-22 — явган зам ≥ 2.0; мухар гудамж ≤ 150, үзүүрт эргэх талбай.
"""
import math, sys

import geopandas as gpd, numpy as np, shapely as sh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from shapely.ops import linemerge, substring, unary_union

from lib import CRS, ROOT, Plan, elev

LINKS = ROOT / "outputs/master/links.gpkg"
#            зорчих хэсгийн тал, ногоон зурвас / зогсоол, дугуй, явган
SECT = {"main": (3.5, 1.5, 1.8, 2.5), "local": (3., 2., 0., 2.), "lane": (2.75, 0., 0., 2.)}
HALF = {k: sum(v) for k, v in SECT.items()}
EXIST = {"primary": 11, "secondary": 9, "tertiary": 6, "residential": 4.2, "unclassified": 4.2, "service": 3.6}
BIKE2, GAP = 2.5, .8                      # хоёр урсгалтай дугуйн зам, замаас тусгаарлах зай
P = lambda c: sh.Point(c[0], c[1])


def parts(g, kind, least=0.):
    q = g.geoms if hasattr(g, "geoms") else [g]; return [a for b in q for a in (parts(b, kind) if hasattr(b, "geoms") else [b]) if a.geom_type == kind and (a.area if kind == "Polygon" else a.length) > least]


def merged(g, least=0.):
    q = parts(g, "LineString"); return [] if not q else parts(linemerge(q) if len(q) > 1 else q[0], "LineString", least)


def curve(line, n=3):
    c = np.asarray(line.coords)[:, :2]
    for _ in range(n):
        if len(c) < 3: break
        a, b = c[:-1], c[1:]; q = np.empty((2 * len(a), 2)); q[0::2] = a * .75 + b * .25; q[1::2] = a * .25 + b * .75; c = np.r_[c[:1], q[1:-1], c[-1:]]
    return sh.LineString(c)


class Router:
    """Хамгийн хялбар зам: налуу, гүүр үнэтэй; барилга, бусдын хашаа хориотой"""
    def __init__(self, area, block, dear=None, step=4.):
        x0, y0, x1, y1 = area.bounds; self.x0, self.y0, self.step = x0, y0, step; nx, ny = int((x1 - x0) / step) + 1, int((y1 - y0) / step) + 1; self.nx, self.ny = nx, ny; xx, yy = np.meshgrid(x0 + np.arange(nx) * step, y0 + np.arange(ny) * step); q = np.c_[xx.ravel(), yy.ravel()]; self.q = q
        sh.prepare(area); sh.prepare(block); ok = sh.contains_xy(area, *q.T) & ~sh.contains_xy(block, *q.T); z = elev(q); w = np.where(sh.contains_xy(dear, *q.T), 3., 1.) if dear is not None else np.ones(len(q)); i = np.arange(len(q)).reshape(ny, nx); I, J, W = [], [], []
        for dx, dy in ((1, 0), (0, 1), (1, 1), (1, -1), (2, 1), (1, 2), (2, -1), (1, -2)):
            a = i[max(0, -dy):ny - max(0, dy), :nx - dx].ravel(); b = i[max(0, dy):ny + min(0, dy), dx:].ravel(); m = ok[a] & ok[b]; a, b = a[m], b[m]; d = math.hypot(dx, dy) * step; g = np.abs(z[a] - z[b]) / d; m = g < .13; a, b, g = a[m], b[m], g[m]; I += [a, b]; J += [b, a]; c = d * (1 + (g / .07) ** 2) * (w[a] + w[b]) / 2; W += [c, c]
        self.ok = ok; self.g = coo_matrix((np.concatenate(W), (np.concatenate(I), np.concatenate(J))), shape=(len(q),) * 2).tocsr()

    def at(self, p, r=9.):
        """p-д ойрхон, гарч болох торны цэг"""
        n = int(r / self.step) + 1; a, b = round((p[0] - self.x0) / self.step), round((p[1] - self.y0) / self.step); xs, ys = np.meshgrid(np.arange(max(a - n, 0), min(a + n + 1, self.nx)), np.arange(max(b - n, 0), min(b + n + 1, self.ny))); k = (ys * self.nx + xs).ravel(); k = k[self.ok[k]] if len(k) else k
        if not len(k): return None
        d = np.hypot(*(self.q[k] - p[:2]).T); return int(k[d.argmin()]) if d.min() <= r else None

    def reach(self, p, limit):
        k = self.at(p); return None if k is None else (k, *dijkstra(self.g, indices=k, limit=limit, return_predecessors=True))

    def line(self, got, t, a, b):
        k, _, pre = got; c = []
        while t != k and t >= 0: c.append(self.q[t]); t = pre[t]
        c = np.array([a[:2], *c[::-1], b[:2]]); return sh.LineString(c)


class Net:
    """Шугамуудыг огтлолцол дээр нь зангидсан граф; own — ирмэг бүр аль мөрөөс гарсан"""
    def __init__(self, rows):
        far = []
        for g in rows:      # үзүүрийг .3 м сунгаж хүрэлцээг баталгаажуулна
            c = np.asarray(g.coords)[:, :2]; u = c[0] - c[1]; v = c[-1] - c[-2]; far.append(sh.LineString(np.r_[[c[0] + u / max(np.hypot(*u), 1e-6) * .3], c[1:-1], [c[-1] + v / max(np.hypot(*v), 1e-6) * .3]]) if len(c) > 1 else g)
        seg = [q for q in parts(unary_union(far), "LineString") if q.length > .05]; node = {}; key = lambda c: node.setdefault((round(c[0] * 5), round(c[1] * 5)), len(node)); e = [(key(q.coords[0]), key(q.coords[-1]), q) for q in seg]; deg = np.bincount([k for a, b, _ in e for k in (a, b)], minlength=len(node))
        self.e = [(a, b, q) for a, b, q in e if a != b and not (q.length < .8 and min(deg[a], deg[b]) == 1)]; self.n = len(node); self.xy = np.array([(a / 5, b / 5) for a, b in node]); self.deg = np.bincount([k for a, b, _ in self.e for k in (a, b)], minlength=self.n)
        self.own = sh.STRtree(far).query_nearest([q.interpolate(.5, normalized=True) for *_, q in self.e], all_matches=False)[1]

    def matrix(self, cost=None):
        w = np.array([q.length for *_, q in self.e]) if cost is None else np.asarray(cost); a = np.array([a for a, *_ in self.e]); b = np.array([b for _, b, _ in self.e]); o = np.argsort(-w); m = {}
        for i in o: m[(a[i], b[i])] = m[(b[i], a[i])] = w[i]
        k = np.array(list(m)); return coo_matrix((np.array(list(m.values())), k.T), shape=(self.n,) * 2).tocsr()

    def near(self, p):
        used = np.flatnonzero(self.deg); return int(used[np.hypot(*(self.xy[used] - np.asarray(p)[:2]).T).argmin()])


def climb(l, step=12.):
    """Тэнхлэгийн дагуух хамгийн их налуу"""
    s = np.linspace(0, l.length, max(2, int(l.length / step) + 1)); z = elev(np.array([l.interpolate(v).coords[0][:2] for v in s])); return float(np.abs(np.diff(z)).max() / (s[1] - s[0]))


def grade(l, w=60.):
    """w м урт хэсэг дэх дундаж налуугийн хамгийн их нь: шороон ажлаар тэгшлэхэд үлдэх налуу"""
    s = np.arange(0, l.length + .1, 5.); z = elev(np.array([l.interpolate(v).coords[0][:2] for v in s])); k = min(int(w / 5), len(s) - 1); return float(np.abs(z[k:] - z[:-k]).max() / (k * 5)) if k else 0.


def tidy(st, lines, hard):
    """Одоогийн замтай зэрэгцэн давхацсан хэсгийг хасаж, дутуу үзүүрийг урагш нь сунган (горхин дээр гүүрээр) сүлжээнд хүргэнэ"""
    out = []; near = unary_union(lines).buffer(12.5)
    for s in st:
        long = [q for q in merged(s["geometry"].intersection(near), 40)]; g = s["geometry"].difference(unary_union([q.buffer(.5) for q in long])) if long else s["geometry"]; out += [{**s, "geometry": q} for q in merged(g, min(18, s["geometry"].length * .6))]
    for _ in range(2):
        for i, s in enumerate(out):
            for e in (0, -1):
                c = np.asarray(s["geometry"].coords)[:, :2]; tip = c[e]; rest = unary_union([o["geometry"] for j, o in enumerate(out) if j != i] + lines)
                if rest.distance(P(tip)) < .4: continue
                u = tip - np.array(s["geometry"].interpolate(8 if e == 0 else max(0, s["geometry"].length - 8)).coords[0][:2]); u /= max(np.hypot(*u), 1e-6); pick = None
                for t in (0, 9, -9, 20, -20, 34, -34):
                    a = math.radians(t); v = np.array([u[0] * math.cos(a) - u[1] * math.sin(a), u[0] * math.sin(a) + u[1] * math.cos(a)]); ray = sh.LineString([tip, tip + v * 55]); hit = ray.intersection(rest)
                    if hit.is_empty: continue
                    q = sh.shortest_line(P(tip), hit); score = q.length * (1 + abs(t) / 40)
                    if q.length > .2 and not q.buffer(HALF["lane"] - 1.2, cap_style="flat").intersects(hard) and climb(q, 8) < .14 and (pick is None or score < pick[0]): pick = (score, np.array(q.coords[1])[:2])
                if pick is None:
                    q = sh.shortest_line(P(tip), rest)
                    if q.length < 16 and not q.buffer(2.5, cap_style="flat").intersects(hard): pick = (0, np.array(q.coords[1])[:2])
                if pick is not None: s["geometry"] = sh.LineString(np.r_[[pick[1]], c] if e == 0 else np.r_[c, [pick[1]]])
    return out


def through(st, lines, kept, reach=75.):
    """Гол гудамжны тасарсан хэсгийг шулуунаар нь үргэлжлүүлнэ (замд нь таарсан шинэ барилга ухарна)"""
    got = []
    for i, s in enumerate(st):
        if s["cls"] != "main": continue
        g = s["geometry"]; rest = unary_union([o["geometry"] for j, o in enumerate(st) if j != i] + lines)
        for e in (0, -1):
            tip = np.array(g.coords[e][:2])
            if rest.distance(P(tip)) < 1: continue
            u = tip - np.array(g.interpolate(10 if e == 0 else max(0, g.length - 10)).coords[0][:2]); u /= max(np.hypot(*u), 1e-6)
            near = sorted((math.dist(tip, c[:2]), tuple(c[:2])) for j, o in enumerate(st) if j != i for c in (o["geometry"].coords[0], o["geometry"].coords[-1])); near = [c for d, c in near if 1 < d < reach and (np.subtract(c, tip) @ u) > .8 * d and sh.LineString([tip, c]).distance(kept) > HALF["main"] and grade(sh.LineString([tip, c])) < .16]
            if near: got.append(dict(cls="main", geometry=sh.LineString([tip, near[0]]))); continue
            for t in (0, 6, -6, 12, -12, 20, -20):
                a = math.radians(t); v = np.array([u[0] * math.cos(a) - u[1] * math.sin(a), u[0] * math.sin(a) + u[1] * math.cos(a)]); hit = sh.LineString([tip, tip + v * reach]).intersection(rest)
                if hit.is_empty: continue
                q = sh.shortest_line(P(tip), hit)
                if q.length > 1 and q.distance(kept) > HALF["main"] and grade(q) < .11: got.append(dict(cls="main", geometry=sh.LineString([tip, np.array(q.coords[1])[:2]]))); break
        for o in st[i + 1:]:      # шүргэлцсэн хоёр гол гудамжийг уулзвараар холбоно
            if o["cls"] == "main" and 1 < g.distance(o["geometry"]) < 20: got.append(dict(cls="lane", geometry=sh.shortest_line(g, o["geometry"])))
    return got


def finish(streets, old, built, kept, area, dry, avoid):
    """Мухар үзүүр: 28 м-ээс богино бол тайрна, болбол сүлжээнд холбоно, эс бөгөөс эргэх талбай тавина → гудамж, эргэх талбай"""
    st = tidy([dict(s) for s in streets], [g for g, _ in old], unary_union([built.buffer(.8), kept.buffer(.6), avoid])); turn = []; road = unary_union([g.buffer(w) for g, w in old]); lines = [g for g, _ in old]; block = unary_union([avoid.buffer(HALF["lane"] + 1), built.buffer(HALF["lane"] - 1.), kept.buffer(HALF["lane"] + .4)]); rt = Router(area.union(road), block, dry)
    for _ in range(2):
        net = Net([s["geometry"] for s in st] + lines); n = len(st); ends = [(k, e) for k in np.flatnonzero(net.deg == 1) for e, (a, b, _) in enumerate(net.e) if k in (a, b) and net.own[e] < n]; cut = {}
        for k, e in ends:
            a, b, q = net.e[e]; i = net.own[e]; ce = st[i]["geometry"].coords; tip = np.array(min((ce[0], ce[-1]), key=lambda c: math.dist(c[:2], net.xy[k])))[:2]
            if q.length < 28: cut.setdefault(i, []).append(q); continue
            if _: continue
            f = rt.reach(tip, 190)
            if f is None: continue
            trip = dijkstra(net.matrix(), indices=k, limit=3000)
            u = np.array(q.interpolate(.5, normalized=True).coords[0]) - tip; u /= np.hypot(*u); best = None      # ар тийш биш, цааш нь
            for j, g in enumerate([s["geometry"] for s in st] + lines):
                for v in np.arange(0, g.length, 8):
                    c = np.array(g.interpolate(v).coords[0])[:2]; d = c - tip; w = np.hypot(*d)
                    if j == i or w < 12 or w > 150 or d @ u > .97 * w: continue
                    t = rt.at(c)
                    if t is not None and f[1][t] < 190 and min(trip[net.near(c)], 2000) > 2.4 * f[1][t] + 60 and (best is None or f[1][t] + w * .3 < best[0]): best = (f[1][t] + w * .3, t, c)
            if best is None: continue
            l = rt.line(f, best[1], tip, best[2])
            for tol, r in ((14, 3), (8, 3), (5, 2)):
                z = curve(l.simplify(tol), r)
                if z.distance(kept) > HALF["lane"] and z.distance(built) > HALF["lane"] - 1.6 and z.distance(avoid) > 3 and climb(z) < .13: st.append(dict(cls="lane", geometry=z)); break
        for i, q in cut.items():
            g = st[i]["geometry"].difference(unary_union(q).buffer(.04, cap_style="flat")); g = parts(g, "LineString", 12); st[i]["geometry"] = max(g, key=lambda a: a.length) if g else None
        st = [s for s in st if s["geometry"] is not None]
    st = tidy(st, lines, unary_union([built.buffer(.8), kept.buffer(.6), avoid])); steps = []
    for _ in range(2):      # эгц мухар үзүүр машинд тохирохгүй: шат, явган зам болно
        net = Net([s["geometry"] for s in st] + lines); steep = {}
        for e, (a, b, q) in enumerate(net.e):
            if net.own[e] < len(st) and 1 in (net.deg[a], net.deg[b]) and grade(q) > .115: steep.setdefault(net.own[e], []).append(q)
        for i, q in steep.items():
            g = parts(st[i]["geometry"].difference(unary_union(q).buffer(.04, cap_style="flat")), "LineString", 12); steps += q; st[i]["geometry"] = max(g, key=lambda a: a.length) if g else None
        st = [s for s in st if s["geometry"] is not None]
    net = Net([s["geometry"] for s in st] + lines)
    for k in np.flatnonzero(net.deg == 1):
        if any(k in (a, b) and net.own[e] < len(st) for e, (a, b, _) in enumerate(net.e)) and P(net.xy[k]).distance(built) > 5 and sum(P(net.xy[k]).distance(g) < 1.5 for g in [s["geometry"] for s in st] + lines) < 2: turn.append(P(net.xy[k]).buffer(8.))
    return st, turn, steps


def cycle(streets, old, paths, goals, land, kept, built):
    """Дугуйн сүлжээ: гол гудамж, хүрээлэнгийн зам, одоогийн замын хажуугаар зорих газруудыг тасралтгүй холбоно
    → street: гол гудамжны хоёр талын зурвас, green: хүрээлэн дундуурх, track: одоогийн замын хажуугийн, shared: машинтай хуваалцах"""
    rows = [(s["geometry"], "s_" + s["cls"], SECT[s["cls"]][0]) for s in streets] + [(g, "old", w) for g, w in old]; road = unary_union([g for g, *_ in rows]); link = []
    for g in paths:
        for e in (0, -1):
            q = sh.shortest_line(P(g.coords[e]), road)
            if 0 < q.length < 26 and not q.intersects(built.buffer(1)) and not q.intersects(kept.buffer(1)): link.append(q)
    rows += [(g, "path", 1.4) for g in [*paths, *link] if g.length > .5]; net = Net([g for g, *_ in rows]); kind = [rows[i][1] for i in net.own]; hw = np.array([rows[i][2] for i in net.own]); rate = {"s_main": .25, "path": .55, "s_local": .9, "s_lane": 1.}
    cost = np.array([q.length * (rate[k] if k in rate else 1.1 if w < 5 else 1.5 if w < 8 else 3.) for (_, _, q), k, w in zip(net.e, kind, hw)]); used = {i for i, k in enumerate(kind) if k == "s_main"}; pair = {}
    for i in np.argsort(-cost): a, b, _ = net.e[i]; pair[(a, b)] = pair[(b, a)] = i
    m = net.matrix(cost); todo = set(); a, b = np.array([net.e[i][:2] for i in used]).T if used else (np.array([], int),) * 2; _, lab = connected_components(coo_matrix((np.ones(len(a)), (a, b)), shape=(net.n,) * 2)); group = {}
    for k in {*a, *b}: group.setdefault(lab[k], set()).add(int(k))
    group = sorted(group.values(), key=len, reverse=True); on = set(group[0]) if group else {net.near(goals[0])}; todo |= {min(g) for g in group[1:]}
    live = np.flatnonzero(net.deg)
    for g in goals:
        d = np.hypot(*(net.xy[live] - np.asarray(g)[:2]).T); o = np.argsort(d)[:12]; todo.add(int(live[min(o, key=lambda k: d[k] + 60 * sh.LineString([g, net.xy[live[k]]]).intersects(kept))]))
    while todo:
        d, pre, _ = dijkstra(m, indices=list(on), return_predecessors=True, min_only=True); t = min(todo, key=lambda k: d[k]); todo.discard(t)
        if not np.isfinite(d[t]) or d[t] > 1500: continue
        new = set()
        while t not in on and pre[t] >= 0: used.add(pair[(t, pre[t])]); new |= next((g for g in group if t in g), {t}); t = pre[t]
        on |= new
    out = []; clear = unary_union([kept.buffer(1), built.buffer(1.2)]); drive = unary_union([g.buffer(w) for g, k, w in rows if k != "path"])
    for k in ("s_main", "path", "s_local", "s_lane", "old"):
        for w in sorted({hw[i] for i in used if kind[i] == k}):
            for g in merged(unary_union([net.e[i][2] for i in used if kind[i] == k and hw[i] == w]), 6 if k != "s_main" else 1):
                if k == "s_main": out.append(dict(kind="street", geometry=g)); continue
                if k == "path": out.append(dict(kind="green", geometry=g)); continue
                if k != "old": out.append(dict(kind="shared", geometry=g)); continue
                side = []
                for o in (1, -1):
                    c = g.offset_curve(o * (w + GAP + BIKE2 / 2)); c = c.intersection(land) if not c.is_empty else c; c = c.difference(clear.buffer(BIKE2 / 2)).difference(drive.buffer(.2)); side.append(parts(c, "LineString", 22))
                best = max(side, key=lambda q: sum(a.length for a in q)); share = sum(a.length for a in best) / g.length
                if share > .45:
                    out += [dict(kind="track", geometry=a) for a in best]; rest = g.difference(unary_union([a.buffer(w + GAP + BIKE2 / 2 + 1, cap_style="flat") for a in best])); out += [dict(kind="shared", geometry=a) for a in merged(rest, 10)]
                else: out.append(dict(kind="shared", geometry=g))
    return out


def ring(l, a, b): return l.buffer(b, cap_style="flat").difference(l.buffer(a, cap_style="flat"))


def surfaces(streets, turn, bikes, old, land, kept, built, water, boundary):
    """Гудамж бүрийн бодит гадаргуу: car, strip, bike, walk, bay (зогсоол), zebra, xbike (дугуйн гарц), dash, stop, own (одоогийн зам)"""
    own = unary_union([g.buffer(w) for g, w in old]); st = [s for s in streets if s["geometry"].length > 1]; body = {i: s["geometry"].buffer(SECT[s["cls"]][0], cap_style="round" if False else "flat") for i, s in enumerate(st)}; net = Net([s["geometry"] for s in st] + [g for g, _ in old]); n = len(st); cap = unary_union(turn) if turn else sh.Polygon()
    half = lambda e: SECT[st[net.own[e]]["cls"]][0] if net.own[e] < n else old[net.own[e] - n][1]; legs = {}
    for e, (a, b, q) in enumerate(net.e): legs.setdefault(a, []).append((e, 1)); legs.setdefault(b, []).append((e, -1))
    knot = [k for k, v in legs.items() if any(net.own[e] < n for e, _ in v)]; joint = unary_union([P(net.xy[k]).buffer(max(half(e) for e, _ in legs[k] if net.own[e] < n)) for k in knot]) if knot else sh.Polygon()
    car = unary_union([*body.values(), cap, joint]); full = car.union(own); round_ = full.buffer(4.8).buffer(-4.8, quad_segs=8); near = unary_union([P(net.xy[k]).buffer(19) for k in knot if len(legs[k]) > 2]) if knot else sh.Polygon(); no = unary_union([kept.buffer(.6), built.buffer(.6)]); car = full.union(round_.intersection(near)).difference(own).difference(no).intersection(boundary); every = car.union(own)
    row = unary_union([s["geometry"].buffer(HALF[s["cls"]], cap_style="flat") for s in st] + [P(net.xy[k]).buffer(max(HALF[st[net.own[e]]["cls"]] for e, _ in legs[k] if net.own[e] < n)) for k in knot] + [cap.buffer(2)]).difference(no).intersection(boundary)
    track = unary_union([b["geometry"].buffer(BIKE2 / 2, cap_style="flat") for b in bikes if b["kind"] == "track"]).difference(every).difference(no) if bikes else sh.Polygon()
    green = [b["geometry"] for b in bikes if b["kind"] == "green"]; main = [s["geometry"] for s in st if s["cls"] == "main"]; band = unary_union([ring(l, 5., 6.8) for l in main]).difference(no) if main else sh.Polygon(); lawn = unary_union([ring(l, *(SECT[s["cls"]][0], SECT[s["cls"]][0] + SECT[s["cls"]][1])) for s in st if s["cls"] != "lane" for l in [s["geometry"]]]) if any(s["cls"] != "lane" for s in st) else sh.Polygon()
    zebra, stop, xz = [], [], []
    for k in knot:
        if len(legs[k]) < 3: continue
        for e, way in legs[k]:
            q = net.e[e][2]; mine = net.own[e] < n; w = half(e)
            if q.length < 14 or w > 6.5: continue
            u = np.array([np.subtract(q.interpolate(9 if a > 0 else q.length - 9).coords[0], q.coords[0] if a > 0 else q.coords[-1])[:2] for q, a in [(q, way)]])[0]; u /= np.hypot(*u); need = 0
            for f, z in legs[k]:
                if f == e: continue
                g = net.e[f][2]; v = np.subtract(g.interpolate(min(9, g.length) if z > 0 else max(0, g.length - 9)).coords[0], g.coords[0] if z > 0 else g.coords[-1])[:2]; v = v / max(np.hypot(*v), 1e-6); s = abs(u[0] * v[1] - u[1] * v[0])
                if s > .4: need = max(need, (half(f) + w * abs(u @ v)) / s)
            d = need + 2.6
            if need == 0 or q.length < d + 8: continue
            at = lambda s: np.array(q.interpolate(s if way > 0 else q.length - s).coords[0])[:2]; c, t = at(d + 1.5), at(d + 2.5) - at(d + .5); t /= max(np.hypot(*t), 1e-6); m = np.array([-t[1], t[0]])
            box = lambda a, b, s0, s1: sh.Polygon([c + m * a + t * s0, c + m * b + t * s0, c + m * b + t * s1, c + m * a + t * s1]); zebra += [box(a, a + .5, -1.5, 1.5) for a in np.arange(-w + .45, w - .7, 1.)]; xz.append(box(-w - 3, w + 3, -2.2, 2.2))
            if w >= 3: stop.append(box(*((.25, w - .3) if way > 0 else (.25, w - .3)), 2.6, 3.0))
    zone = unary_union(xz) if xz else sh.Polygon(); keep = unary_union([zone, near.buffer(-6)]); wet = water.buffer(1)
    strip = lawn.intersection(row).difference(every).difference(zone).difference(unary_union([band, track])).buffer(-.05); strip = unary_union(parts(strip, "Polygon", 2)); xbike = unary_union([band, track]).intersection(every).intersection(unary_union([P(net.xy[k]).buffer(22) for k in knot])) if knot else sh.Polygon()
    bay, cars, tree, lamp, move = [], [], [], [], []; clash = unary_union([keep.buffer(1), own.buffer(1), no.buffer(1), wet]); rng = np.random.default_rng(5); ways = [s["geometry"] for s in st]
    for i, s in enumerate(st):
        l, (a, b, bk, wk) = s["geometry"], SECT[s["cls"]]; L = l.length; others = unary_union([g.buffer(HALF[x["cls"]] + 2) for j, x in enumerate(st) if j != i for g in [x["geometry"]] if g.distance(l) < 12]); bad = clash.union(others)
        def spot(v, off): p0, p1 = (np.array(l.interpolate(x).coords[0])[:2] for x in (max(v - 1, 0), min(v + 1, L))); d = (p1 - p0) / max(np.hypot(*(p1 - p0)), 1e-6); return np.array(l.interpolate(v).coords[0])[:2] + np.array([-d[1], d[0]]) * off, math.degrees(math.atan2(d[0], d[1])) % 360
        for side in (1, -1):
            if s["cls"] == "local":
                for v in np.arange(5, L - 5, 14.5):
                    c = substring(l, v + 1.6, min(v + 12.9, L)); q = c.offset_curve(side * (a + b / 2)) if c.length > 10 else None
                    if q is not None and not q.is_empty and not (g := q.buffer(b / 2, cap_style="flat")).intersects(bad):
                        bay.append(g); cars += [(*spot(v + 1.6 + o, side * (a + b / 2)), side) for o in (2.9, 8.5) if rng.random() < .62]
                    p, _ = spot(v, side * (a + b / 2)); tree += [p] if not P(p).intersects(bad) else []
            elif b: tree += [p for v in np.arange(5, L - 3, 9.) for p in [spot(v, side * (a + b / 2))[0]] if not P(p).intersects(bad)]
            for v in np.arange(14 if side > 0 else 28, L - 6, 29.):
                p, r = spot(v, side * (a + (.6 if b else .9)));
                if not P(p).intersects(bad): lamp.append((p, (r + (0 if side > 0 else 180)) % 360))
            if s["cls"] != "lane":
                for v in np.arange(16, L - 14, 34. if s["cls"] == "main" else 62.):
                    v += rng.uniform(-6, 6); p, r = spot(v, -side * a / 2)      # баруун гарын хөдөлгөөн
                    if not P(p).intersects(unary_union([keep, others])): move.append((p, r if side > 0 else (r + 180) % 360))
    bay = unary_union(bay) if bay else sh.Polygon(); strip = strip.difference(bay.buffer(.05)); lines_ = unary_union([s["geometry"] for s in st if s["cls"] != "lane"]).difference(keep.buffer(.5)) if st else sh.LineString(); dash = [substring(q, v, v + 2.4) for q in merged(lines_, 6) for v in np.arange(1, q.length - 2, 6.)]
    base = unary_union([own, track]); verge = unary_union([base.buffer(2.1).difference(base)]).intersection(land.buffer(4.5)).difference(no).difference(row).difference(unary_union([own.buffer(GAP).intersection(track.buffer(GAP + .1)), wet])); verge = unary_union(parts(verge.buffer(-.4).buffer(.4), "Polygon", 14)).intersection(boundary)
    gp = unary_union([g.buffer(BIKE2 / 2, cap_style="round") for g in green]).difference(unary_union([every, no])) if green else sh.Polygon(); gw = unary_union([g.buffer(BIKE2 / 2 + 2.1, cap_style="round") for g in green]).difference(unary_union([every, no, gp, row])) if green else sh.Polygon()
    cuts = unary_union([every, strip, band, track, bay]); walk = row.difference(cuts); walk = unary_union([walk, verge.difference(cuts)])
    curbdrop = band.union(track).difference(every)
    side = unary_union([a for g in parts(base.buffer(1.05), "Polygon") for a in [g.exterior, *g.interiors]]).intersection(verge) if not verge.is_empty else sh.LineString(); F = dict(verge=unary_union(merged(side, 12)), own=own.intersection(boundary), car=car, bay=bay, strip=strip, bike=unary_union([curbdrop, gp]), walk=unary_union([walk, gw]).difference(unary_union([curbdrop, gp])), xbike=xbike, zebra=unary_union(zebra).intersection(every) if zebra else sh.Polygon(), stop=unary_union(stop).intersection(car) if stop else sh.Polygon(), dash=unary_union(dash).intersection(car) if dash else sh.LineString())
    pts = [dict(k="park", rot=round(r + (0 if d < 0 else 180)) % 360, geometry=P(p)) for p, r, d in cars] + [dict(k="move", rot=round(r) % 360, geometry=P(p)) for p, r in move] + [dict(k="lamp", rot=round(r) % 360, geometry=P(p)) for p, r in lamp] + [dict(k="tree", rot=0, geometry=P(p)) for p in tree]
    return F, pts


def drivable(p): r = p.roads[p.roads.cls != "walk"]; return r.explode(index_parts=False).reset_index(drop=True)


def find_links(p, land, kept, dry, skip):
    """Одоогийн сүлжээний тойрог замыг богиносгох холбоос: сүлжээгээр хол, газраар ойр хоёр цэгийг холбоно"""
    r = drivable(p); r = r[r.distance(p.boundary) < 30]; rows = list(r.geometry); hw = [EXIST.get(h, 4) for h in r.hw]; road = unary_union([g.buffer(w) for g, w in zip(rows, hw)]); half = HALF["local"]; area = unary_union([land, road]).buffer(5).intersection(p.boundary.buffer(4)).difference(skip.buffer(-6)); rt = Router(area, kept.buffer(half + 1), dry); got = []; near = land.buffer(9)
    pts, dead = [], []; net = Net(rows)
    for k in np.flatnonzero(net.deg == 1):
        if near.contains(P(net.xy[k])): pts.append(net.xy[k]); dead.append(True)
    for g in rows:
        for s in np.arange(18, g.length - 10, 24):
            c = np.array(g.interpolate(s).coords[0])[:2]
            if near.contains(P(c)): pts.append(c); dead.append(False)
    pts, dead = np.array(pts), np.array(dead); at = np.array([-1 if (k := rt.at(c)) is None else k for c in pts]); cand = []; lines = unary_union(rows); far = dijkstra(net.matrix(), indices=[net.near(c) for c in pts], limit=4000); far = np.minimum(far[:, [net.near(c) for c in pts]], 2500)
    for i, c in enumerate(pts):
        f = rt.reach(c, 330)
        if f is None: continue
        w = np.where(at >= 0, f[1][at], np.inf); gain = np.where((w > 45) & (w < 330) & (np.hypot(*(pts - c).T) > 40) & (far[i] > 330), far[i] / np.maximum(w, 1), 0)
        cand += [(w[j], i, j, rt.line(f, at[j], c, pts[j])) for j in np.argsort(-gain)[:8] if gain[j] > (2.1 if dead[i] or dead[j] else 3.2)]
    good = []
    for c, i, j, l in cand:
        q = l.difference(road.buffer(.5)); q = parts(q, "LineString", 14)
        if len(q) != 1 or q[0].length > 240: continue      # зам дундуур нь огтолсон чиглэл хэрэггүй
        if q[0].length - q[0].intersection(road.buffer(24)).length < .3 * q[0].length: continue      # одоогийн замтай зэрэгцээ
        good.append((c, i, j, l))
    base = list(rows)
    for _ in range(14):
        net = Net(base + [a["geometry"] for a in got]); m = net.matrix(); src = sorted({i for _, i, _, _ in good}); n = {i: net.near(pts[i]) for i in {k for _, i, j, _ in good for k in (i, j)}}
        if not src: break
        D = dict(zip(src, dijkstra(m, indices=[n[i] for i in src], limit=4000))); best = None
        for c, i, j, l in good:
            d = min(D[i][n[j]], 2500); s = d / c * (1.5 if dead[i] or dead[j] else 1.)
            if d < 330 or s < 3.2 or any(l.interpolate(.5, normalized=True).distance(a["geometry"]) < 60 for a in got): continue
            if best is None or s > best[0]: best = (s, l, c, d)
        if best is None: break
        l = best[1]
        for tol, n_ in ((18, 3), (11, 3), (6, 3), (5, 2), (4, 0)):
            q = curve(l.simplify(tol), n_)
            if q.distance(kept) > HALF["lane"] + .3 and climb(q) < .12: break
        else: good = [g for g in good if g[3] is not l]; continue
        c = np.asarray(q.coords)[:, :2]; ends = [np.array(sh.shortest_line(P(c[k]), lines).coords[1])[:2] for k in (0, -1)]; q = sh.LineString(np.r_[[ends[0]], c[1:-1], [ends[1]]]); cls = "local" if q.distance(kept) > HALF["local"] else "lane"; got.append(dict(cls=cls, save=round(best[3] - best[2]), geometry=q)); good = [g for g in good if g[3] is not l]
    return got


def links(p=None):
    if not LINKS.exists():
        from master import Design
        d = Design("hybrid", bare=True); g = find_links(d.p, d.land, d.kept, d.dry, d.skip); LINKS.parent.mkdir(parents=True, exist_ok=True); gpd.GeoDataFrame(g, crs=CRS).to_file(LINKS, driver="GPKG")
    return [dict(cls=r.cls, geometry=r.geometry) for r in gpd.read_file(LINKS).itertuples()]


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8"); LINKS.unlink(missing_ok=True); links(); g = gpd.read_file(LINKS); print(g.assign(m=g.length.round())[["cls", "m", "save"]].to_string())
