"""Нийт төслийн загварыг бүсчилсэн төлөвлөлт болгоно: барилга, гудамж, ногооныг суурь болгож, загвар бүрийн өөрийн бүсчлэлээр (schemes.py) зөвхөн зөрчилтэйг нь засна.

  python -B planning/adopt.py --name x1-soft --from v10-soft --plan soft [--dry DIR]      # --from: сургууль, цэцэрлэг, том цэцэрлэгт хүрээлэнгийн норм хангасан байрлал авах хувилбар

Дараалал: 1) барьж болохгүй газар (инженерийн хамгаалалт, гол замын 50 м, үлдэх барилгаас галын зай, хадгалах ба ногоон бүс) — хасна, оронд нь ногоон;
2) сууц тавьж болохгүй газар (замын улаан шугам, үйлдвэрийн 50 м, 2040 оны сууцгүй бүс) — нам үйлчилгээ, ажлын байр болгоно; 3) 2040 оны давхрын хязгаар;
4) цонх, галын зай хүрэлцэхгүй хос — давхрыг бууруулна, болохгүй бол жижгийг нь хасна; 5) хэрэгслийн шалгалтаар нэмсэн засвар (fit.json → edits).
"""
import argparse, json, pathlib, sys

import geopandas as gpd, numpy as np, pandas as pd, shapely as sh, shapely.affinity

import districts as D, schemes, zoning
from lib import elev, CRS, NET_RATIO, ROOT, UNIT_M2, HH, FLOOR_M, Plan, WORK, read

WORK_FLOORS = 3
FILL = {"soft": (32, 13), "super": (52, 15), "local20": (38, 13), "terrain": (34, 12), "hybrid": (44, 14)}      # нөхөх сууцны урт, өргөн, м: загварын хэв маяг
FILL_SLOPE = 15                # нөхөх сууц тавих дээд налуу, %
NEED_M = 14                    # шинэ гудамжны зурвас
SLOPE_FLOORS = 4               # энгэрийн бүсэд дээд давхар: төлөвлөлтийн сонголт
YARD = .3                      # хашааны ногооны зорилт (хууль ≥ 20 %)
HOME_M = {"tertiary": 25}      # хорооллын гол гудамж: БНбД 30-01-04, Хүснэгт 10 (20–25 м); бусад нь districts.rules


def size(b):
    """Давхар, зориулалт өөрчлөгдсөний дараа талбай, өрхийг дахин бодно (lib.Plan-тай ижил)."""
    res = b.role == "res"; b["gfa"] = b.fp * b.floors; b["gfa_com"] = np.where(res, b.fp * b.com, 0.); b["gfa_res"] = np.where(res, b.fp * (b.floors - b.com), 0.)
    b["hh"] = b.gfa_res * NET_RATIO / UNIT_M2; b["pop"] = b.hh * HH; b["h"] = b.floors * FLOOR_M; return b


def layout(name, src, plan):
    """Загварын өөрийн бүсүүдийг файлд бичнэ."""
    p = Plan(plan, D.SITE); main = p.roads[p.roads.hw.isin(["trunk", "primary", "secondary"])].union_all()
    for old in (D.DIR / name).glob("z*.json"): old.unlink()
    for i, (g, blks, label, kind) in enumerate(schemes.build(plan, read("units").set_index("blk"), elev, main, p.bld.geometry.union_all())):
        D.save(D.DIR / name / f"z{i + 1:02d}.json", {"id": f"z{i + 1:02d}", "no": i + 1, "name": label, "type": kind, "blk": blks, "wkt": g.wkt, "context": D.context(p, g, blks), "model": plan, "set": {}, "state": "zoned", "rev": 0, "why": "", "log": []})


def campus(p, f, src):
    """src хувилбараас сургууль, цэцэрлэг (талбай, барилга, хашаа), 1 га-аас том цэцэрлэгт хүрээлэнг авна; суурийн сургууль, цэцэрлэгийн оронд ногоон. → (нэмэх элемент, эзлэх талбай, гудамж)"""
    v = read("plan_features", path=D.VAR / f"{src}.gpkg"); own = v.role.isin(["school", "kinder", "yard"]) | ((v.role == "park") & (v.geometry.area > 9900)); add = v[own].copy(); add["scen"] = p.scen if hasattr(p, "scen") else f.scen.iloc[0]
    add["lot"] = np.where(add.lot > 0, add.lot + f.lot.max() + 1, add.lot); return add[[c for c in f.columns if c in add]]


def slid(line, dx, dy, ways):
    """Гудамжийг (dx, dy) м шилжүүлж, замд залгаж байсан үзүүрийг нь хамгийн ойр замтай шулуунаар дахин залгана"""
    new = list(sh.affinity.translate(line, dx, dy).coords)
    join = lambda old, end: [sh.shortest_line(ways, sh.Point(end)).coords[0]] if ways.distance(sh.Point(old)) < 1 and ways.distance(sh.Point(end)) > .5 else []
    return sh.LineString([*join(line.coords[0], new[0]), *new, *join(line.coords[-1], new[-1])])


def rect(x, y, length, width, angle): return sh.affinity.translate(sh.affinity.rotate(sh.box(-length / 2, -width / 2, length / 2, width / 2), angle, origin=(0, 0)), x, y)


def moved(add, f, places):
    """Агентын шийдсэн байрлал: off — тухайн цэг дээрх сургууль, цэцэрлэг, хүрээлэнг авч хаяна; school, kinder, park — шинээр тавина."""
    lot = int(max(add.lot.max(), f.lot.max())) + 1000; like = {k: None for k in add.columns} | add[add.kind == "lot"].iloc[0].to_dict()
    for q in places:
        if q["role"] == "off":
            at = sh.Point(q["x"], q["y"]); hit = add[add.geometry.contains(at)]; lots = set(hit.lot[hit.kind.isin(["lot", "bld"]) & (hit.lot > 0)]); area = hit[(hit.kind == "lot") | (hit.role == "park")].geometry.union_all()
            add = add[~(add.lot.isin(lots) | (add.geometry.representative_point().within(area) if not area.is_empty else False))]; continue
        plot = rect(q["x"], q["y"], q["length"], q["width"], q.get("angle", 0)); lot += 1; row = like | {"lot": lot, "com": 0}
        if q["role"] == "park": new = [row | {"kind": "green", "role": "park", "floors": 0, "lot": like["lot"] * 0 - 1, "geometry": plot}]
        else:
            house = rect(q.get("bx", q["x"]), q.get("by", q["y"]), q["blen"], q["bwid"], q.get("angle", 0)); new = [row | {"kind": "lot", "role": q["role"], "floors": q["floors"], "geometry": plot}, row | {"kind": "bld", "role": q["role"], "floors": q["floors"], "geometry": house}, row | {"kind": "green", "role": "yard", "floors": 0, "geometry": plot.buffer(-1).difference(house.buffer(3))}]
        add = gpd.GeoDataFrame(pd.concat([add, gpd.GeoDataFrame(new, geometry="geometry", crs=CRS)[list(add.columns)]], ignore_index=True), geometry="geometry", crs=CRS)
    return add


def edge(p, m):
    """Одоогийн замын зорчих хэсгийн ирмэгээс m метр."""
    w = p.roads.hw.map(lambda h: p.par["roadWidth"].get(h, p.par["scenario"]["land"]["serviceRoadM"]) / 2).to_numpy(); return sh.union_all(sh.buffer(p.roads.geometry.to_numpy(), w + m))


def infill(p, f, s, shut, tops, edits=()):
    """Сул үлдсэн ногоон газарт нэмэлт сууц: гудамжинд ойр, хориггүй, бүх барилгаас давхартаа таарсан зайтай байрлалд том хэмжээнээс нь эхэлж тавина. → барилга, талбай, хашаа"""
    L, W = FILL[p.scen]; free = f[(f.kind == "green") & f.role.isin(["pocket", "slope"]) & (f.geometry.area > 700)].geometry.union_all(); lot = int(f.lot.max()) + 1; new = []
    wall = np.array([*f.geometry[f.kind == "bld"], *p.kept.geometry], object); ways = sh.union_all([*s.geometry, *p.roads.geometry]); strip = sh.union_all(sh.buffer(s.geometry.to_numpy(), s.width.to_numpy() / 2 + 1)); ban = sh.union_all([shut, strip.buffer(2), p.flood.buffer(3), edge(p, 5)])
    line = np.array([*s.geometry, *p.roads.geometry], object); like = {k: v for k, v in f[(f.kind == "bld") & (f.role == "res")].iloc[0].items() if k != "geometry"}; sh.prepare(ways); sh.prepare(ban)
    for piece in sorted(sh.get_parts(free.difference(ban)), key=lambda q: -q.area):
        if piece.area < 500: continue
        x0, y0, x1, y1 = piece.bounds; x, y = np.meshgrid(np.arange(x0 + 4, x1, 5), np.arange(y0 + 4, y1, 5)); q = np.c_[x.ravel(), y.ravel()]; q = q[sh.contains_xy(piece.buffer(-W / 2), *q.T)]
        if not len(q): continue
        gx, gy = elev(q + [8, 0]) - elev(q - [8, 0]), elev(q + [0, 8]) - elev(q - [0, 8]); steep = np.hypot(gx, gy) / 16 * 100; far = sh.distance(ways, sh.points(q)); order = np.argsort(far); order = order[(steep[order] <= FILL_SLOPE) & (far[order] < 50)]
        for size in (1., .8, .62, .5):
            for i in order:
                at = sh.Point(q[i])
                if not piece.contains(at): continue
                if steep[i] > 6: t = np.arctan2(gx[i], -gy[i])      # налууд хаялбарын дагуу, бусад газарт гудамжны дагуу
                else: g = line[int(np.argmin(sh.distance(line, at)))]; m = g.project(at); a, b = g.interpolate(max(0, m - 5)), g.interpolate(min(g.length, m + 5)); t = np.arctan2(b.y - a.y, b.x - a.x)
                box = sh.affinity.translate(sh.affinity.rotate(sh.box(-L * size / 2, -W / 2, L * size / 2, W / 2), t, use_radians=True, origin=(0, 0)), *q[i])
                if not piece.contains(box): continue
                room = float(sh.distance(wall, box).min()); top = min(5 if room >= 25 else 4 if room >= 20 else 3 if room >= 15 else 0, tops(box))
                do = [e[2] for e in edits if np.hypot(e[0] - q[i][0], e[1] - q[i][1]) < 2]; top -= do.count("low")
                if top < 3 or "drop" in do: continue
                yard = max((a for a in sh.get_parts(piece.intersection(box.buffer(11, join_style=2))) if a.geom_type == "Polygon"), key=lambda a: a.intersection(box).area)
                court = sh.MultiPolygon([a for a in sh.get_parts(yard.buffer(-1).difference(box.buffer(2))) if a.geom_type == "Polygon" and a.area > 5])
                if box.area > .5 * yard.area or court.area < .22 * yard.area: continue
                row = like | {"lot": lot, "slope": float(steep[i]), "com": min(do.count("com"), top)}; lot += 1; wall = np.append(wall, box); piece = piece.difference(yard)
                new += [row | {"kind": "bld", "role": "res", "floors": top, "geometry": box}, row | {"kind": "lot", "role": "res", "floors": top, "geometry": yard}, row | {"kind": "green", "role": "court", "floors": 0, "geometry": court}]
    return gpd.GeoDataFrame(new, geometry="geometry", crs=CRS) if new else f.iloc[:0]


def adopt(name, src, plan, edits=(), places=()):
    p = Plan(plan, D.SITE); f = read("plan_features", f"scen='{plan}' AND site='{D.SITE}'", WORK).reset_index(drop=True); zs = D.everyone(name); r = D.rules(plan); log = {}
    b = p.bld; b["row"] = np.flatnonzero((f.kind == "bld").to_numpy()); g = b.geometry
    shapes = [sh.from_wkt(z["wkt"]) for z in zs]; ids = np.array([z["id"] for z in zs]); near = lambda q: ids[np.argmin([sh.distance(q.centroid.to_numpy(), s) for s in shapes], axis=0)]
    b["dz"] = near(g); kind = {z["id"]: z["type"] for z in zs}; res = b.role == "res"; dead = np.zeros(len(b), bool)
    z40 = gpd.read_file(ROOT / "web/public/data/zones2040.geojson").to_crs(CRS); z40["geometry"] = sh.force_2d(z40.geometry.buffer(0).values); free = z40.name.isin(D.AMEND)
    roads = p.roads[p.roads.cls.isin(["arterial", "local", "service"])]; half = roads.hw.map(lambda h: p.par["roadWidth"].get(h, p.par["scenario"]["land"]["serviceRoadM"]) / 2)
    edge = lambda q, m: sh.union_all([a.buffer(h + m) for a, h in zip(q.geometry, half[q.index])]) if len(q) else sh.Polygon()

    def kill(mask, why):
        nonlocal dead
        m = np.asarray(mask) & ~dead; log[why] = log.get(why, 0) + int(m.sum()); dead |= m

    def serve(mask, why):      # сууцыг нам үйлчилгээний барилга болгоно
        m = np.asarray(mask) & ~dead & (b.role == "res").to_numpy() & (b.com < b.floors).to_numpy(); log[why] = log.get(why, 0) + int(m.sum())
        b.loc[m, "floors"] = np.minimum(b.floors[m], WORK_FLOORS); b.loc[m, "com"] = b.floors[m]

    add = moved(campus(p, f, src), f, places); area = add[(add.kind == "lot") | (add.role == "park")]; take = area.union_all()
    kill(~res, "суурийн сургууль, цэцэрлэг: байрыг нь сольсон"); kill(g.intersects(area[area.kind == "lot"].buffer(10).union_all()) | g.intersects(area[area.kind != "lot"].buffer(2).union_all()), "сургууль, цэцэрлэг, хүрээлэнгийн газар")
    kill(res & b.dz.map(kind).isin(["core", "green"]), "хадгалах, ногоон бүс")
    kill(g.intersects(z40[(z40.T_store == 0) & ~free].union_all()), "барилга хориглосон бүс")
    kill(g.intersects(edge(roads[roads.hw.isin(r["mainRoads"])], r["mainM"])), "гол замын 50 м")
    home = {**r["homeM"], **HOME_M}
    road60, road = (sh.union_all([edge(roads[roads.hw == k], m) for k, m in h.items()]) for h in (r["homeM"], home)); plant = sh.union_all(zoning.plants(p)).buffer(json.loads((D.DIR / src / "fit.json").read_text(encoding="utf8"))["plantM"]); dry = z40[(z40.Pop_dens == 0) & ~free].union_all()
    serve(g.intersects(road), "замд ойр: үйлчилгээ"); serve(g.intersects(plant), "үйлдвэрт ойр: үйлчилгээ"); serve(g.intersects(dry), "2040 сууцгүй бүс: үйлчилгээ")
    side = (g.intersects(road60) & (b.role == "res") & (b.com == 0)).to_numpy() & ~dead; b.loc[side, "com"] = 1; log["туслах гудамж дагуу: доод давхар үйлчилгээ"] = int(side.sum())      # БНбД 30-01-04, 2.13
    for q in z40[(z40.T_store > 0) & ~free].itertuples():
        m = (g.intersects(q.geometry) & (b.role == "res") & (b.floors > q.T_store)).to_numpy() & ~dead; log["2040 давхрын хязгаар"] = log.get("2040 давхрын хязгаар", 0) + int(m.sum())
        b.loc[m, "floors"] = int(q.T_store); b.loc[m, "com"] = np.minimum(b.com[m], np.where(b.com[m] > 1, q.T_store, 1))
    hill = (b.dz.map(kind) == "slope").to_numpy() & res.to_numpy() & (b.floors > SLOPE_FLOORS).to_numpy() & ~dead; b.loc[hill, "floors"] = SLOPE_FLOORS; b.loc[hill, "com"] = np.minimum(b.com[hill], 1); log["энгэрийн бүс: давхар бууруулсан"] = int(hill.sum())
    shop = (b.dz.map(kind) == "mixed").to_numpy() & res.to_numpy() & (b.com == 0).to_numpy() & ~dead; b.loc[shop, "com"] = 1; log["холимог бүс: доод давхар үйлчилгээ"] = int(shop.sum())
    for z in zs:      # бүсийн дүрэм (team.py zone): давхрын дээд хязгаар, доод давхрын үйлчилгээ, сууцгүй
        own = (b.dz == z["id"]).to_numpy() & res.to_numpy() & ~dead; t = z["set"]
        if "floorsMax" in t: m = own & (b.floors > t["floorsMax"]).to_numpy(); b.loc[m, "floors"] = t["floorsMax"]; b.loc[m, "com"] = np.minimum(b.com[m], t["floorsMax"])
        if t.get("com"): m = own & (b.com < t["com"]).to_numpy(); b.loc[m, "com"] = np.minimum(b.floors[m], t["com"])
        if t.get("housing") == 0: serve(own, "бүсийн дүрэм: сууцгүй")
    for x, y, do in edits:
        k = int(np.hypot(b.x - x, b.y - y).idxmin())
        if np.hypot(b.x[k] - x, b.y[k] - y) > 2 or b.role[k] != "res": continue
        if do == "drop": kill(b.index == k, "шалгалтаар хассан")
        elif do == "low" and b.floors[k] > 2: b.loc[k, "floors"] -= 1; b.loc[k, "com"] = min(b.com[k], b.floors[k])
        elif do == "up" and b.floors[k] < 5: b.loc[k, "floors"] += 1
        elif do == "com": b.loc[k, "com"] = min(b.com[k] + 1, b.floors[k])
        elif do == "work": serve(b.index == k, "шалгалтаар үйлчилгээ")
    full, low = b, 0
    for _ in range(40):      # зай: давхрыг нэг нэгээр буулгана
        p.bld = size(b[~dead].copy()); T = zoning.pairs(p, 45.); N = zoning.needs(T); at = dict(zip(b.id, b.index)); fire, view = T.d < N.fire, T.d < N.must
        if not (fire | view).any(): break
        done = set()
        for a, c, kept, burn in zip(T.a[fire | view], T.b[fire | view], T.kept[fire | view], fire[fire | view]):
            mine = [at[i] for i in (a, c) if i in at and (b.role[at[i]] == "res")]
            if not mine or done & set(mine): continue
            k = max(mine, key=lambda i: (b.floors[i], -b.fp[i])); small = min(mine, key=lambda i: b.fp[i])
            if burn: kill(b.index == small, "галын зай" + (" (үлдэхтэй)" if kept else "")); done.add(small)
            elif b.floors[k] <= 2: kill(b.index == small, "цонхны зай"); done.add(small)
            else: b.loc[k, "floors"] -= 1; b.loc[k, "com"] = min(b.com[k], b.floors[k]); low += 1; done.add(k)
    log["зайд тааруулж буулгасан давхар"] = low; size(b)
    f.loc[b.row, "floors"], f.loc[b.row, "com"] = b.floors.to_numpy(), b.com.to_numpy()
    gone = b[dead]; empty = f[(f.kind == "lot") & f.lot.isin(gone.lot) & ~f.lot.isin(b.lot[~dead])].index      # барилгагүй болсон талбай бүхэлдээ ногоон
    f.loc[empty, "kind"], f.loc[empty, "role"] = "green", "pocket"; court = f[(f.kind == "green") & (f.role == "court") & f.lot.isin(f.lot[empty])].index
    f = f.drop(index=[*gone.row, *court, *f[(f.role == "yard") | ((f.kind == "lot") & f.role.isin(["school", "kinder"]) & ~f.index.isin(empty))].index]).reset_index(drop=True)
    cut = f.geometry.intersects(take) & (f.kind != "bld"); f.loc[cut, "geometry"] = sh.buffer(f.geometry[cut].difference(take.buffer(.5)).to_numpy(), 0); f = pd.concat([f[(f.geometry.area > 12)], add], ignore_index=True); f = gpd.GeoDataFrame(f, geometry="geometry", crs=CRS)
    homes = set(f.lot[(f.kind == "bld") & (f.role == "res")]); walls = f[f.kind == "bld"]; put = []      # хашаа: ногоон нь талбайн 20 %-д хүрэхгүй бол барилгагүй хэсгээс нөхнө (20 %-ийг зогсоолд үлдээнэ)
    for k, q in f[(f.kind == "lot") & (f.role == "res") & f.lot.isin(homes)].iterrows():
        w = walls[walls.lot == q.lot]; mine = f[(f.kind == "green") & (f.role == "court") & (f.lot == q.lot)]; room = q.geometry.buffer(-1.5).difference(w.buffer(2).union_all()); limit = q.geometry.area * .8 - w.area.sum()
        if not len(mine) or mine.area.sum() >= YARD * q.geometry.area or room.area <= mine.area.sum(): continue
        t = next((room.buffer(-e).buffer(e * .9) for e in (0, .5, 1, 1.5, 2, 3, 4) if room.buffer(-e).buffer(e * .9).area <= max(limit, mine.area.sum())), None)
        if t is not None and t.area > mine.area.sum(): f.loc[mine.index[0], "geometry"] = sh.MultiPolygon([a for a in sh.get_parts(t) if a.geom_type == "Polygon"]) ; put += list(mine.index[1:])
    log["хашааг өргөтгөсөн"] = len(put); f = f.drop(index=put).reset_index(drop=True); low = 0
    block = sh.union_all(sh.buffer(p.streets.geometry.to_numpy(), 7.5)); more = 0
    for k in homes:      # хашаа нь айлдаа хүрэлцэхгүй бол залгаа сул ногооныг талбайд нь нэмнэ, болохгүй бол давхрыг бууруулна
        q = f[(f.kind == "bld") & (f.role == "res") & (f.lot == k)].index; mine = f[(f.kind == "green") & (f.role == "court") & (f.lot == k)].index; plot = f[(f.kind == "lot") & (f.lot == k)].index; yard = f.geometry[mine].area.sum(); want = float((f.geometry[q].area * (f.floors[q] - f.com[q])).sum()) * NET_RATIO / UNIT_M2 * HH * (r["yardMin"] + .1) - yard
        if want > 0 and len(mine) and len(plot) == 1:
            for m in (6, 12, 18, 25):
                near_g = f[(f.kind == "green") & (f.role == "pocket") & (f.geometry.distance(f.geometry[plot[0]]) < 2)]; add_g = near_g.geometry.intersection(f.geometry[plot[0]].buffer(m)).union_all().difference(block); add_g = sh.union_all([a for a in sh.get_parts(add_g.buffer(0)) if a.geom_type == "Polygon" and a.area > 30])
                if add_g.area >= want or m == 25: break
            if not add_g.is_empty:
                for j in near_g.index: f.loc[[j], "geometry"] = sh.buffer(f.geometry[[j]].difference(add_g).to_numpy(), 0)
                f.loc[plot[0], "geometry"] = f.geometry[plot[0]].union(add_g.buffer(1)).difference(f.geometry[(f.kind == "lot") & (f.index != plot[0])].union_all()).buffer(0); f.loc[mine[0], "geometry"] = f.geometry[mine[0]].union(add_g).buffer(0); yard += add_g.area; more += 1
        people = lambda: float((f.geometry[q].area * (f.floors[q] - f.com[q])).sum()) * NET_RATIO / UNIT_M2 * HH
        while people() * (r["yardMin"] + .1) > yard and (f.floors[q] - f.com[q] > 0).any() and f.floors[q].max() > 2: t = (f.floors[q] - f.com[q] / 100).idxmax(); f.loc[t, "floors"] -= 1; f.loc[t, "com"] = min(f.com[t], f.floors[t]); low += 1
    f = f[f.geometry.area > 12].reset_index(drop=True); log["хашаанд сул ногоон нэмсэн"] = more; log["хашаанд тааруулж буулгасан давхар"] = low; f["area"] = f.area.round() if "area" not in f else f.geometry.area.round(1); f["dz"] = near(f.geometry)
    s = p.streets.copy(); s = s.drop(index=[i for x, y, do in edits if do == "cut" for i in s.index[s.distance(sh.Point(x, y)) < 3]]).reset_index(drop=True); log["шийдвэрээр хассан гудамж"] = len(p.streets) - len(s)
    for x, y, do in edits:
        if do.startswith("slide:"):
            for i in s.index[s.distance(sh.Point(x, y)) < 3][:1]: s.loc[i, "geometry"] = slid(s.geometry[i], *map(float, do.split(":")[1:]), sh.union_all([p.roads.geometry.union_all(), *s.geometry.drop(i)])); log["шилжүүлсэн гудамж"] = log.get("шилжүүлсэн гудамж", 0) + 1
    was = sh.union_all(s.geometry.to_numpy()); shutm = sh.union_all([take.buffer(1), *add.geometry[add.kind == "bld"].buffer(r["campus"]["school"]["redM"] + NEED_M / 2 + .5)]); s["geometry"] = s.geometry.difference(shutm); s = s.explode(ignore_index=True)
    ways = p.roads.geometry.union_all(); homes = f[f.kind == "bld"].union_all(); scar = was.intersection(shutm.boundary).buffer(1)      # замаас тасарсан хэсэг, зүсэлтээс үлдсэн барилгагүй мухар хэсгийг хасна
    s = s[(s.length > 15) & ~(s.geometry.intersects(scar) & (s.geometry.distance(homes) > 25))]; link = ways; left = s.geometry
    while len(left) and (hit := left.distance(link) < .5).any(): link = sh.union_all([link, *left[hit]]); left = left[~hit]
    log["тасарсан гудамж"] = len(left); s = s.drop(index=left.index).reset_index(drop=True); s["len"] = s.length.round(1)
    wide = np.minimum(NEED_M, 2 * np.minimum(sh.distance(s.geometry.to_numpy(), f[f.kind == "bld"].union_all()) - 3, sh.distance(s.geometry.to_numpy(), p.kept.geometry.union_all()) - .5)); s["width"] = np.where(s.cls == "access", s.width, np.maximum(s.width, np.floor(wide * 2) / 2))      # хоёр урсгал, хоёр талын явган замын өргөн: барилга саадгүй газарт
    for x, y, do in edits:
        if do.startswith("wide:"): s.loc[s.distance(sh.Point(x, y)) < 3, "width"] = float(do[5:])
    shut = sh.union_all([road60, plant, dry, z40[(z40.T_store == 0) & ~free].union_all(), take.buffer(12), *[sh.from_wkt(z["wkt"]) for z in zs if z["type"] in ("core", "green") or z["set"].get("fill") == 0 or z["set"].get("housing") == 0]]); limits = [(sh.from_wkt(z["wkt"]), z["set"]["floorsMax"]) for z in zs if "floorsMax" in z["set"]]; cap = z40[(z40.T_store > 0) & ~free]; hills = sh.union_all([sh.from_wkt(z["wkt"]) for z in zs if z["type"] == "slope"])
    extra = infill(p, f, s, shut, lambda q: int(min([SLOPE_FLOORS if q.intersects(hills) else 5, *cap.T_store[cap.intersects(q)], *[m for g, m in limits if g.intersects(q)]])), edits); log["сул газарт нэмсэн сууц"] = int((extra.kind == "bld").sum()) if len(extra) else 0
    if len(extra):
        used = extra[extra.kind == "lot"].union_all(); hit = f.geometry.intersects(used) & (f.kind == "green"); f.loc[hit, "geometry"] = sh.buffer(f.geometry[hit].difference(used).to_numpy(), 0)
        f = gpd.GeoDataFrame(pd.concat([f[f.geometry.area > 12], extra], ignore_index=True), geometry="geometry", crs=CRS); f["area"] = f.geometry.area.round(1); f["dz"] = near(f.geometry)
    out = D.VAR / f"{name}.gpkg"; out.unlink(missing_ok=True)
    for layer, q in (("plan_features", f), ("plan_streets", s), ("plan_zones", p.zones)): gpd.GeoDataFrame(q, geometry="geometry", crs=CRS).to_file(out, layer=layer, driver="GPKG")
    out.with_suffix(".json").write_text(json.dumps({"name": name, "plan": plan, "site": D.SITE, "changes": {}, "why": f"бүсчилсэн төлөвлөлт {name}", "zones": {z["id"]: {k: z[k] for k in ("name", "type", "model")} for z in zs}, "notes": [f"{k}: {v}" for k, v in log.items()]}, ensure_ascii=False, indent=1), encoding="utf8")
    return log


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8"); a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("--name", required=True); a.add_argument("--from", dest="src", required=True); a.add_argument("--plan", choices=D.MODELS, required=True); a.add_argument("--dry", help="шууд зургийг үндсэн хавтасны оронд энд бичнэ"); a = a.parse_args()
    if a.dry: D.LIVE = pathlib.Path(a.dry)
    fit = D.DIR / a.name / "fit.json"; old = json.loads(fit.read_text(encoding="utf8")) if fit.exists() else {**json.loads((D.DIR / a.src / "fit.json").read_text(encoding="utf8")), "plan": a.plan, "edits": []}
    D.save(fit, old)
    if not list((D.DIR / a.name).glob("z*.json")): layout(a.name, a.src, a.plan)
    log = adopt(a.name, a.src, a.plan, [tuple(e) for e in old["edits"]], old.get("places", [])); D.finish(a.name)
    zs = D.everyone(a.name); t = lambda k: sum(z["result"][k] for z in zs)
    print(a.name, {k: t(k) for k in ("hh", "bld", "work", "school", "kinder")}, log, " ".join(f"{z['no']}:{z['result']['hh']}/{z['result']['bld']}" for z in zs))
