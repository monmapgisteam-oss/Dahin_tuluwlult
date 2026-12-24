"""Бие даасан шалгалт: бусад хэрэгслийн хадгалсан үр дүнг эх өгөгдөл, геометрээс нь дахин бодож тулгана.

  python -B planning/check.py --plan soft --site A --run <ажил>

Юуг шалгадаг вэ
1 Хүн ам, өрх: барилгын геометрээс дахин бодсон тоо хэрэгслүүдийн хэрэглэсэнтэй таарах эсэх.
2 Дүгнэлт: хэмжсэн утга, хязгаараас дахин гаргасан дүгнэлт бичсэнтэй ижил эсэх; хязгаар нь нормын сангийн утгатай ижил эсэх.
3 Урт: сүлжээний геометрийн урт тоо хэмжээний хүснэгттэй таарах эсэх.
4 Холбогдол: сүлжээний хэсэг бүр эх үүсвэр эсвэл гаргах цэгтэй холбогдсон эсэх.
5 Байрлал: цэгэн байгууламж барилга дотор, үерийн зурваст ороогүй, хоорондоо давхцаагүй эсэх.
Хэрэгслийн алдааг илрүүлэх зорилготой. Шийдэл зөв, хангалттай гэсэн магадлал биш."""
import itertools

import geopandas as gpd, numpy as np, pandas as pd, shapely as sh
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from lib import BAD, CRS, HH, NET_RATIO, NODATA, NONORM, OK, UNIT_M2, Report, _OPS, fmt, latest, main, norms, read

DOMAINS = ("zoning", "transport", "prep", "water", "heat", "power", "corridor", "social", "green", "clearance", "cost")
# Сүлжээний давхарга → (тоо хэмжээний түлхүүрийн эхлэл, холбогдох ёстой цэгэн давхаргууд)
NETS = {"water": ("water_dn", ("water_source", "water_station")), "sewer": ("sewer_dn", ("sewer_out",)), "storm": ("storm_dn", ("storm_out",)),
        "heat": ("heat_dn", ("heat_source",)), "power_10": ("mv_", ("power_source",))}
# Газар эзэлдэг цэгэн байгууламж → хоёр төвийн хоорондох хамгийн бага зайны тооцоонд авах радиус, м
SPOTS = {"substation": 4., "water_station": 4., "sewer_pump": 3., "heat_point": 3., "waste_site": 3., "bus_stop_new": 3., "hydrant": .5}


def layers(d):
    f = d["_file"].with_suffix(".geojson")
    if not f.exists():
        return {}
    g = gpd.read_file(f).to_crs(CRS)
    return {k: x.dropna(axis=1, how="all") for k, x in g.groupby("k")}


def loose(lines, points, tol=1.5):
    """Эх үүсвэрийн цэгтэй холбогдоогүй хэсгүүдийн урт, м."""
    g = lines.geometry.to_numpy()
    i, j = sh.STRtree(g).query(g, predicate="dwithin", distance=.3)
    n, lab = connected_components(coo_matrix((np.ones(len(i)), (i, j)), shape=(len(g), len(g))), directed=False)
    near = sh.distance(g[:, None], np.asarray(points.geometry)[None]).min(1) < tol
    ok = np.isin(lab, np.unique(lab[near]))
    return float(sh.length(g[~ok]).sum()), int(len(set(lab[~ok])))


def build(p, run):
    R = Report(p, "check", "Бие даасан шалгалт")
    D = {d: r for d in DOMAINS if (r := latest(run, p.key, d))}
    L = {d: layers(r) for d, r in D.items()}
    flat = {k: g for x in L.values() for k, g in x.items()}
    faults = []

    # 1 Хүн ам: Plan ангиар биш, эх давхаргаас шууд
    f = p.bld if p.variant else read("plan_features", f"scen='{p.scen}' AND site='{p.site}' AND kind='bld' AND role='res'")
    pop = float(f["pop"].sum()) if p.variant else float((f.geometry.area * (f.floors - f.com)).sum() * NET_RATIO / UNIT_M2 * HH)
    R.check("Шинэ хүн амын тоо: хэрэгслүүдийн хэрэглэсэн ба геометрээс дахин бодсоны зөрүү", abs(p.pop / pop - 1) * 100, "<=", limit=.5, unit="%", note=f"{fmt(round(p.pop))} ба {fmt(round(pop))} хүн")

    # 2 Дүгнэлт ба хязгаар
    wrong, off, n = [], [], 0
    for d, r in D.items():
        for c in r["checks"]:
            n += 1
            cl = norms.clause(c["clause"]) if c["clause"] else None
            v = NONORM if cl and cl["grade"] == "В" else NODATA if c["value"] is None or c["limit"] is None else OK if _OPS[c["op"]](c["value"], c["limit"]) else BAD
            if v != c["verdict"]:
                wrong.append(f"{d}: {c['title']}")
            if cl and isinstance(cl["value"], (int, float)) and isinstance(c["limit"], (int, float)) and c["limit"] and abs(cl["value"] - c["limit"]) > 1e-6:      # 0: зөрчлийн тоо
                off.append(f"{d}: {c['title']} (хэрэглэсэн {c['limit']}, заалт {cl['value']})")
    R.check("Дүгнэлт нь утга, хязгаартайгаа таарахгүй шалгуур", len(wrong), "<=", limit=0, unit="ш", where=wrong, total=n)
    R.check("Хязгаар нь заалтын утгаас өөр шалгуур", len(off), "<=", limit=0, unit="ш", where=off, total=n, note="Засварласан хязгаар бол тайлбар нь тухайн шалгуурын тэмдэглэлд байх ёстой")
    stale = [r["title"] for d, r in D.items() if not r["summary"] or not r["checks"] and d != "cost"]
    R.check("Дүгнэлт эсвэл шалгуургүй чиглэл", len(stale), "<=", limit=0, unit="ш", where=stale, total=len(D))

    # 3, 4 Сүлжээ
    for k, (q, src) in NETS.items():
        dom = next((d for d in L if k in L[d]), None)
        if not dom:
            continue
        g = L[dom][k]; name = {"water": "Усны", "sewer": "Бохирын", "storm": "Борооны усны", "heat": "Дулааны", "power_10": "10 кВ-ын"}[k]
        real = float(g.length.sum()); told = sum(x["amount"] or 0 for x in D[dom]["quantities"] if x["key"].startswith(q) and x["unit"] == "м")
        diff = abs(told / real - 1) * 100 if told else None
        R.check(f"{name} шугамын урт: тоо хэмжээ ба геометрийн зөрүү", diff, "<=", limit=3, unit="%", note=f"геометр {real:,.0f} м, хүснэгт {told:,.0f} м")
        pts = [L[dom][s] for s in src if s in L[dom]]
        if pts:
            m, c = loose(g, pd.concat(pts))
            R.check(f"{name} сүлжээнээс тасарсан хэсэг", m, "<=", limit=1, unit="м", note=f"{c} хэсэг" if c else "")

    # 5 Байрлал
    block = np.r_[p.bld.geometry.to_numpy(), p.kept.geometry.to_numpy()]
    tree, spots = sh.STRtree(block), {k: flat[k] for k in SPOTS if k in flat}
    inside, wet = [], []
    for k, g in spots.items():
        c = g.geometry.centroid.to_numpy()
        hit = set(tree.query(c, predicate="within")[0])
        if k != "heat_point":                                        # дулааны дэд төв барилгын доор байж болно
            inside += [f"{k} {i + 1}" for i in sorted(hit)]
        if k not in ("hydrant", "bus_stop_new"):
            wet += [f"{k} {i + 1}" for i in np.flatnonzero(sh.intersects(p.flood, c))]
    total = sum(len(g) for g in spots.values())
    R.check("Барилга дотор байрласан байгууламж", len(inside), "<=", limit=0, unit="ш", where=inside, total=total)
    R.check("Үерийн зурваст байрласан байгууламж", len(wet), "<=", limit=0, unit="ш", where=wet, total=total)
    clash = []
    for (a, ga), (b, gb) in itertools.combinations(spots.items(), 2):
        if "heat_point" in (a, b):
            continue
        i, j = sh.STRtree(gb.geometry.centroid.to_numpy()).query(ga.geometry.centroid.to_numpy(), predicate="dwithin", distance=SPOTS[a] + SPOTS[b])
        clash += [f"{a} {x + 1} – {b} {y + 1}" for x, y in zip(i, j)]
    R.check("Өөр чиглэлийн байгууламж давхцсан", len(clash), "<=", limit=0, unit="хос", where=clash, note=f"Байгууламжийн төв хоорондын зайгаар")
    far = [f"{k}" for k, g in flat.items() if k not in ("social_school", "water", "water_source", "heat", "heat_source", "power_10", "power_source", "sewer", "sewer_out", "storm", "storm_out", "corridor", "street_class")
           and not sh.dwithin(g.geometry.to_numpy(), p.boundary, 150.).all()]
    R.check("Төслийн хилээс 150 м-ээс хол гарсан давхарга", len(far), "<=", limit=0, unit="ш", where=far, total=len(flat))

    bad = [c for c in R.d["checks"] if c["verdict"] == BAD]
    R.kpi("domains", "Шалгасан чиглэл", len(D), "ш"); R.kpi("checks", "Дахин бодсон шалгуур", n, "ш"); R.kpi("pop", "Шинэ хүн ам, геометрээс", round(pop), "хүн")
    R.kpi("faults", "Илэрсэн зөрүү", len(bad), "ш")
    R.say(f"{len(D)} чиглэлийн {n} шалгуур, {len(flat)} давхаргыг эх өгөгдлөөс дахин бодож тулгав: " + (f"{len(bad)} зөрүү илэрлээ." if bad else "зөрүү илрээгүй."))
    R.say("Энэ нь тооцооны алдаа хайсан шалгалт. Шийдлийн чанар, нормын тайлбарыг мэргэжлийн инженер, магадлал шалгана.")
    return R


if __name__ == "__main__":
    main("check", __doc__, build)
