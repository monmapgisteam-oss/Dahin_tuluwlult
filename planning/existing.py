"""Одоогийн шугам сүлжээ: гол шугамыг ялгах, шинэ хорооллын холбогдох цэгийн нэр дэвшигчийг гаргах.

  python -B planning/existing.py --plan soft --site A          # ус, бохир, дулааны нэр дэвшигч цэгүүд + зураг

Эх өгөгдөлд голч кодоор (тайлалгүй) байгаа тул шугамын «ач холбогдол»-ыг сүлжээний бүтцээр тогтооно: сүлжээний дурын хоёр
цэгийг холбосон богино замын хэдэн хувь тухайн хоолойгоор дамжихыг тооцож, эрэмбийн хувь (0–100) болгоно. ≥ 90 = гол шугам.
Энэ нь БАГТААМЖИЙН БАТАЛГАА БИШ: үлдэгдэл хүчин чадлыг зөвхөн эзэмшигч байгууллагын техникийн нөхцөл (ТУ) тогтооно.
"""
import functools, sys

import geopandas as gpd, numpy as np, shapely as sh
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

from lib import CRS, ROOT, ctx, elev

KIND = {"water": ("water_line", "Цэвэр ус", "УСУГ"), "sewer": ("sewer_line", "Бохир ус", "УСУГ"), "heat": ("heat_line", "Дулаан", "УБДС")}


@functools.lru_cache(None)
def mains(kind, samples=400):
    """Одоогийн шугамын хэсгүүд: imp — ач холбогдлын эрэмбийн хувь, km — холбогдсон сүлжээнийх нь нийт урт."""
    g = ctx(KIND[kind][0])
    if g is None:
        return None
    parts = sh.get_parts(sh.union_all(sh.set_precision(g.geometry.to_numpy(), .05)))
    parts = parts[sh.length(parts) > .05]
    m, L = len(parts), sh.length(parts)
    e = np.r_[sh.get_coordinates(sh.get_point(parts, 0)), sh.get_coordinates(sh.get_point(parts, -1))]
    near = cKDTree(e).query_pairs(.6, output_type="ndarray")         # зураглалын ≤0.6 м зай завсрыг холбоно
    k, lab = connected_components(csr_matrix((np.ones(len(near)), near.T), shape=(2 * m, 2 * m)), directed=False)
    a, b = lab[:m], lab[m:]
    G = csr_matrix((np.r_[L, L], (np.r_[a, b], np.r_[b, a])), shape=(k, k))
    edge = {}
    for i in np.argsort(-L):                                         # давхар ирмэгээс богиныг нь авна
        edge[(min(a[i], b[i]), max(a[i], b[i]))] = i
    nc, comp = connected_components(G, directed=False)
    km = np.bincount(comp[a], weights=L, minlength=nc) / 1000
    src = np.random.default_rng(1).choice(k, min(samples, k), replace=False)
    d, pre = dijkstra(G, indices=src, return_predecessors=True)
    use = np.zeros(m)
    for r in range(len(src)):
        fin = np.isfinite(d[r]); w = fin.astype(float)
        for v in np.argsort(-np.where(fin, d[r], -1.)):
            q = pre[r][v]
            if q >= 0:
                use[edge[(min(v, q), max(v, q))]] += w[v]; w[q] += w[v]
    o = np.argsort(np.argsort(use)); cum = np.cumsum(L[np.argsort(use)]) / L.sum() * 100       # уртаар жигнэсэн эрэмбэ
    return gpd.GeoDataFrame({"imp": cum[o].round(1), "km": km[comp[a]].round(1), "len": L.round(1)}, geometry=parts, crs=CRS)


def candidates(plan, kind, imp=90, near=18., reach=120., gap=70.):
    """Гудамжны сүлжээний аль зангилаанд одоогийн гол шугамтай холбогдож болох вэ.
    → [{node, imp, km, d, z, street}] — ойр (gap м) цэгүүдээс хамгийн ач холбогдолтойг нь үлдээнэ."""
    m = mains(kind)
    if m is None:
        return []
    net = plan.net
    m = m[(m.imp >= imp) & (m.km >= 1)]
    ok = np.flatnonzero(sh.intersects(plan.boundary.buffer(reach), sh.points(net.xy)))
    pts = sh.points(net.xy[ok])
    i, j = sh.STRtree(m.geometry.to_numpy()).query(pts, predicate="dwithin", distance=near)
    if not len(i):
        return []
    best = {}
    for p, q in zip(i, j):
        if p not in best or m.imp.iloc[q] > m.imp.iloc[best[p]]:
            best[p] = q
    out = []
    for p, q in sorted(best.items(), key=lambda t: (-m.imp.iloc[t[1]], sh.distance(pts[t[0]], m.geometry.iloc[t[1]]))):
        n = int(ok[p])
        if all(np.hypot(*(net.xy[n] - net.xy[c["node"]])) > gap for c in out):
            out.append({"node": n, "imp": float(m.imp.iloc[q]), "km": float(m.km.iloc[q]), "d": float(sh.distance(pts[p], m.geometry.iloc[q])), "z": float(net.z[n])})
    return out


def choose(plan, kind, targets, w=None, up=None, penalty=300., most=4, imp=90, need=None, tries=6, net=None):
    """Холболтын цэгүүдийг сонгоно: шинэ шугамын нийт жин (урт) + цэг бүрийн нэмэлт зардал (penalty, м) хамгийн бага байхаар нэг нэгээр нэмнэ.
    need(cand) → bool — нэмэлт шүүлт; net — нэмэлт ирмэгтэй граф (Net.downhill). Алхам бүрд хэрэглэгчдэд ойр tries нэр дэвшигчийг бүтэн модоор шалгана. → (сонгосон нэр дэвшигчид, Tree)"""
    net = net or plan.net; g = net.graph(w, up)
    targets = np.unique(targets)
    cand = [c for c in candidates(plan, kind, imp) if need is None or need(c)]
    if not cand:
        return [], None
    D = dijkstra(g, indices=[c["node"] for c in cand])[:, targets]
    ok = np.isfinite(D).all(1); cand = [c for c, o in zip(cand, ok) if o]; D = D[ok]
    near, best, chosen = np.full(len(targets), np.inf), None, []
    while len(chosen) < most and len(chosen) < len(cand):
        rank = [i for i in np.argsort(np.minimum(D, near).sum(1)) if cand[i] not in chosen][:tries]
        trial = [(t.cost(w, up), i, t) for i in rank for t in [net.tree([c["node"] for c in chosen] + [cand[i]["node"]], targets, w, up)]]
        L, i, t = min(trial, key=lambda x: x[0])
        if best is not None and best.cost(w, up) - L < penalty:
            break
        chosen.append(cand[i]); near = np.minimum(near, D[i]); best = t
    return chosen, best


def main():
    import argparse
    from lib import PLANS, SITES, Plan
    sys.stdout.reconfigure(encoding="utf8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--plan", choices=PLANS, default="soft"); p.add_argument("--site", choices=SITES, default="A")
    a = p.parse_args()
    plan = Plan(a.plan, a.site)
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(1, 3, figsize=(48, 17))
    x0, y0, x1, y1 = plan.boundary.bounds
    for A, (k, (_, title, owner)) in zip(ax, KIND.items()):
        m, c = mains(k), candidates(plan, k)
        print(f"\n{title} — эзэмшигч {owner}; гол шугамтай залгаа {len(c)} цэг")
        for i, q in enumerate(c, 1):
            print(f"  {i}. зангилаа {q['node']} · ач холбогдол {q['imp']:.0f}% · сүлжээ {q['km']:.0f} км · зай {q['d']:.0f} м · газрын түвшин {q['z']:.0f} м")
        plan.streets.plot(ax=A, color="#c4c4c4", lw=1.2); plan.bld.plot(ax=A, color="#e8d9b5")
        gpd.GeoSeries([plan.boundary]).boundary.plot(ax=A, color="k")
        m[m.imp < 90].plot(ax=A, color="#9db7d5", lw=.8); m[m.imp >= 90].plot(ax=A, color="#b91c1c", lw=3)
        for i, q in enumerate(c, 1):
            A.annotate(str(i), plan.net.xy[q["node"]], fontsize=20, weight="bold", ha="center", bbox={"boxstyle": "circle", "fc": "#fde047"})
        A.set_xlim(x0 - 250, x1 + 250); A.set_ylim(y0 - 250, y1 + 150); A.set_title(title, fontsize=30); A.set_axis_off()
    f = ROOT / "data/existing.png"
    plt.tight_layout(); plt.savefig(f, dpi=40)
    print(f"\nзураг: {f.relative_to(ROOT).as_posix()}")


if __name__ == "__main__":
    main()
