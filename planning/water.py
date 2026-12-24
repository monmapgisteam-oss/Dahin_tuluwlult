"""Ус хангамж, галын ус, ариутгах татуурга: хэрэглээ → түрэлтийн бүс → холболт → цагираг сүлжээ, голч → гидрант → бохирын уклон, гүн.

  python -B planning/water.py --plan soft --site A [--direct 6 --head 90] [--lpcd 185]

Тооцооны дараалал
  1. Хэрэглээ: хувийн хэрэглээ (нийтийн барилгынх багтсан) × хоног, цагийн жигд бус байдлын коэффициент.
  2. Түрэлтийн бүс: барилга бүрд шаардлагатай түрэлт хүрэхээр газрын өндрөөр бүсэлнэ. Хэрэглэгч дээр нормын дээд хязгаараас хэтэрвэл
     барилгын оруулгад даралт бууруулагч тавина; direct-ээс дээш давхрыг барилгын өргөлтийн насосоор хангана.
     direct, head-ийг өгөөгүй бол хэд хэдэн хослолыг бүтнээр нь тооцож, шугам, станц хамгийн бага хувилбарыг авна.
  3. Сүлжээ: бүс бүрд гудамжаар салаалсан мод → мухар шугамыг цагирагт холбоно → голчийг «хамгийн их цаг» ба «их цаг + гал» хоёр горимд
     хүртэл томруулна (цагираг сүлжээний Тодини–Пилати арга).
  4. Гидрант: барилга бүрд замын дагуу хүрэх зайд нормын тооны гидрант.
  5. Бохир ус: газрын хэвгийг дагасан, өөрийн урсгалтай мод; хамгийн бага уклон, дүүргэлт, гүн. Гүн хэтэрвэл өргөх станц.
Хотын шугамын түрэлт, голч, худгийн ёроолын түвшин мэдэгдэхгүй: шаардлагатай утгыг гаргаж УСУГ-аас асууна.
"""
import math

import geopandas as gpd, numpy as np, shapely as sh
from scipy.sparse import coo_matrix, diags
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.sparse.linalg import spsolve

from existing import candidates, choose
from lib import CRS, Report, csr_matrix, fmt, lim, main

# Гадна голч → дотор голч, мм (полиэтилен PE100, SDR17, 1.0 МПа — үйлдвэрийн стандарт цуваа)
PE = {110: 96.8, 125: 110.2, 160: 141., 200: 176.2, 225: 198.2, 250: 220.4, 280: 246.8, 315: 277.6, 355: 312.8, 400: 352.6, 450: 396.6, 500: 440.6}
SEWER = (200, 250, 300, 350, 400, 450, 500, 600)
MANNING = .013
CLIMB = (30., 80., 200.)                             # бохирын трасс: 1 м өгсөлтийг хэдэн м шугамтай тэнцүүлэх (бүгдийг туршиж урт + станцаар сонгоно)

TRY = ((6, 60), (6, 90), (3, 90), (1, 90))           # (сүлжээний түрэлтээр шууд хангах давхар, сүлжээний хамгийн их түрэлт)
STATION_M, PUMP_M, PRV_M = 400., 35., 5.            # хувилбар харьцуулах жин: станц, барилгын насос, даралт бууруулагчийг шугамын уртад шилжүүлсэн (ТААМАГЛАЛ)

OPTIONS = [("direct", 0, "сүлжээний түрэлтээр шууд хангах давхрын тоо (0 = хослолуудаас сонгоно)"),
           ("head", 0., "сүлжээн дэх хамгийн их түрэлт, м (0 = хослолуудаас сонгоно; хоолойн 1.0 МПа ангилалд ≤ 90)"),
           ("lpcd", 0., "нэг хүний хоногийн ус, л (0 = нормын хязгаарын дундаж)"),
           ("ring", 0., "мухар шугамын зөвшөөрөх урт, м (0 = норм)"),
           ("loss", 8., "бүс доторх түрэлтийн алдагдлын нөөц, м"),
           ("outlet-depth", 3.5, "хотын бохирын холболтын худгийн гүн, м (0 = мэдэгдэхгүй)"),
           ("soil", "элсэнцэр, жижиг ширхэгтэй элс", "хөлдөлтийн гүнийг сонгох хөрсний төрөл (corridor.py-тэй ижил)"),
           ("deep", 7., "бохирын шуудууны хамгийн их гүн, м; үүнээс гүн бол өргөх станц"),
           ("reach", 200., "гидрантаас барилга хүртэл замаар хэмжих зай, м"),
           ("speed", 1.5, "усны хоолой дахь хамгийн их хурд оргил цагт, м/с"),
           ("fire-head", 10., "гал унтраах үеийн хамгийн бага чөлөөт түрэлт, м")]


# ── Цагираг сүлжээний гидравлик ──
def solve(net, e, d, demand, fixed):
    """e — ирмэгүүд, d — дотор голч (м, e-гийн дарааллаар), demand — зангилааны хэрэглээ (м³/с), fixed — {зангилаа: түвшин}.
    → q (a→b эерэг), H (зангилаагаар; сүлжээнд ороогүй нь NaN)"""
    c = lim("wt.hydraulic_formula"); n = c["n"]
    a, b = net.a[e], net.b[e]
    r = c["k"] * (4 / math.pi) ** n * net.len[e] / d ** (2 * n + c["m"])              # h = r·|q|ⁿ
    nodes = np.unique(np.r_[a, b]); at = np.full(net.n, -1); at[nodes] = np.arange(len(nodes))
    m, k = len(e), len(nodes)
    B = coo_matrix((np.r_[np.ones(m), -np.ones(m)], (np.r_[np.arange(m), np.arange(m)], np.r_[at[a], at[b]])), shape=(m, k)).tocsc()
    fix, H = np.zeros(k, bool), np.zeros(k)
    for v, h in fixed.items():
        fix[at[v]] = True; H[at[v]] = h
    Bf, Bu, s = B[:, fix], B[:, ~fix], -demand[nodes][~fix]
    q = np.full(m, 1e-3)
    for _ in range(80):
        h = r * q * np.abs(q) ** (n - 1)
        y = 1 / np.maximum(n * r * np.abs(q) ** (n - 1), 1e-3)
        H[~fix] = spsolve((Bu.T @ diags(y) @ Bu).tocsc(), s - Bu.T @ (q - y * h) - Bu.T @ (y * (Bf @ H[fix])))
        new = q + y * (B @ H - h)
        done = np.abs(new - q).max() < 1e-6; q = new
        if done:
            break
    out = np.full(net.n, np.nan); out[nodes] = H
    return q, out


def chains(net, e, stops):
    """Ирмэгүүдийг уулзвар, салаа, төгсгөл хоорондын хэсгүүдэд бүлэглэнэ → хэсгийн дугаар (e-гийн дарааллаар)."""
    a, b = net.a[e], net.b[e]
    deg = np.bincount(np.r_[a, b], minlength=net.n); deg[list(stops)] = 9
    first = {}; i, j = [], []
    for k in range(len(e)):
        for v in (a[k], b[k]):
            if deg[v] == 2:
                if v in first: i.append(first[v]); j.append(k)
                else: first[v] = k
    return connected_components(csr_matrix((np.ones(len(i)), (i, j)), shape=(len(e), len(e))), directed=False)[1]


def size(net, e, src, peak, need, fire, qf, room, dmin, hf, speed):
    """Голч сонгох: бага голчоос эхэлж, хамгийн их алдагдалтай зам дахь хамгийн эгц налуутай хэсгийг томруулна.
    need — шаардлагатай түвшин (зангилаа, NaN = хэрэглэгчгүй), fire — гидрантын зангилаанууд, qf — нэг галын зарцуулалт, room — H0 − max(need).
    → голч (гадна, мм), q оргил цагт, H0 (холболт дээрх шаардлагатай түвшин), алдагдал, галын үеийн хамгийн бага чөлөөт түрэлт"""
    seg = chains(net, e, [*src]); ns = seg.max() + 1
    names = [k for k in PE if PE[k] >= dmin]
    lvl = np.zeros(ns, int)
    inner = np.array([PE[k] for k in names]) / 1000
    users = np.flatnonzero(np.isfinite(need)); top = need[users].max(); H0 = top + room
    nodes = np.unique(np.r_[net.a[e], net.b[e]])

    def run(extra=None):
        dem = peak.copy()
        if extra is not None: dem[extra] += qf
        return solve(net, e, inner[lvl[seg]], dem, {s: H0 for s in src})

    def widen(q, H, bad):
        """bad зангилаанаас урсгал сөрж эх хүртэл явахад тааралдах хамгийн эгц хэсгийг нэг шат томруулна."""
        at = {}
        for k in range(len(e)):
            u, v = (net.a[e[k]], net.b[e[k]]) if q[k] > 0 else (net.b[e[k]], net.a[e[k]])
            if v not in at or abs(q[k]) > abs(q[at[v][0]]): at[v] = (k, u)
        v, path, seen = bad, [], set()
        while v in at and v not in src and v not in seen:
            seen.add(v); k, u = at[v]; path.append(k); v = u
        g = sorted(path, key=lambda k: -abs(H[net.a[e[k]]] - H[net.b[e[k]]]) / net.len[e[k]])
        for k in g:
            if lvl[seg[k]] < len(names) - 1:
                lvl[seg[k]] += 1; return True
        return False
    hot = []
    for _ in range(400):
        q, H = run()
        fast = np.unique(seg[4 * np.abs(q) / math.pi / inner[lvl[seg]] ** 2 > speed]); fast = fast[lvl[fast] < len(names) - 1]
        if len(fast):
            lvl[fast] += 1; continue
        bad = users[np.argmin(H[users] - need[users])]
        if H[bad] < need[bad] - 1e-6:
            if not widen(q, H, bad): break
            continue
        worst = None
        for f in (hot or fire):
            q1, H1 = run(f); gap = H1[nodes] - net.z[nodes] - hf; k = int(gap.argmin())
            if worst is None or gap[k] < worst[0]: worst = (gap[k], f, q1, H1, nodes[k])
        if worst is None:
            break
        if worst[0] < -1e-6:
            hot = [worst[1]]
            if not widen(worst[2], worst[3], worst[4]): break
            continue
        if not hot:
            break
        hot = []                                                                      # бүх гидрантаар дахин шалгана
    q, H = run()
    low = min((float((run(f)[1][nodes] - net.z[nodes]).min()) for f in fire), default=np.inf)
    slack = max(0., min(float((H[users] - need[users]).min()), low - hf))               # хоёр горимд хоёуланд нь илүү түрэлтийг буулгана
    return np.array(names)[lvl[seg]], q, H0 - slack, float(H0 - H[users].min()), low - slack


# ── Нормын хүснэгтээс ──
def k_hour(pop):
    t = lim("wt.k_hour")
    return float(np.interp(math.log(max(pop, 100)), np.log(np.array(t["pop"], float)), t["beta_max"])) * np.mean(t["alpha_max"])


def fire_flow(plan, pop):
    """→ (нэг галын зарцуулалт л/с, нэгэн зэрэг гарах галын тоо, тодорхойлсон барилга)"""
    town = next(r for r in lim("wt.fire_flow")["rows"] if pop <= r["pop_max"])
    best = (town["q_ge3"], "хүн амын тоогоор")
    for b in plan.bld.itertuples():
        rows = [r for r in lim("wt.fire_flow_building")["rows"] if r["type"] == ("res" if b.role == "res" else "public") and b.floors <= r["floors_max"]]
        q = next((q for v, q in zip(rows[0]["vol_max_m3"], rows[0]["q"]) if b.fp * b.h <= v and q), None) if rows else None
        if q and q > best[0]: best = (q, f"{b.id}, {fmt(b.fp * b.h)} м³")
    return best[0], town["fires"], best[1]


def single(R, info, fire, dn, pop):
    """Ганц шугамаар тэжээгдэх хэсэг: хүн, шугамын урт, аваарийн нөөц ус (БНбД 40-02-16, 11.5)."""
    one = [info[k]["one"] for k in info if info[k]["one"]["pop"] > 0]
    n, L = sum(o["pop"] for o in one), max((o["len"] for o in one), default=0.)
    R.kpi("one_feed", "Ганц шугамаар тэжээгдэх хүн", round(n), "хүн", f"ганц шугамын урт {fmt(L)} м хүртэл" if one else "бүх хэсэг хоёр замаар тэжээгдэнэ")
    x = lim("wt.reservoir_emergency"); free = x["exempt"]
    if not one or L <= free["single_line_max_m"] and n <= free["pop_max"]:
        return
    t = lim("wt.repair_time"); cat = next(r["category"] for r in lim("wt.category")["rows"] if r["pop_min"] < pop <= (r["pop_max"] or 1e12))
    h = max(t["min_h"], next(r["depth_gt_2m_h"] for r in t["rows"] if dn <= (r["dn_max_mm"] or 1e9)) * t["factor"][cat])
    v = sum(o["day"] for o in one) / 24 * x["share_of_avg_hour"] * h + fire
    R.kpi("reserve", "Хоёр дахь шугамгүй бол аваарийн нөөц ус", v, "м³", f"засварын {fmt(h)} цаг, цагийн дундаж хэрэглээний {fmt(x['share_of_avg_hour'] * 100)} %, галын ус (БНбД 40-02-16, 11.5)")
    R.ask(f"{fmt(round(n))} хүн ганц шугамаар тэжээгдэж байна. Хоёр дахь шугам татах уу, {fmt(v)} м³ нөөц сав барих уу?", "УСУГ", "Нэг шугамаар тэжээгдэх үед норм аваарийн эзлэхүүн шаарддаг (БНбД 40-02-16, 11.5)")


# ── Ус хангамж ──
def zones(z, need, hmax, room):
    """Дээд барилгаас доош: бүсийн түвшин = хамгийн их шаардлага + алдагдал; түрэлт нь hmax-аас хэтрэхгүй барилга бүгд энэ бүсэд. → бүсийн дугаар (0 = доод), түвшин"""
    zone, tops = np.full(len(z), -1), []
    while (left := zone < 0).any():
        top = need[left].max() + room
        zone[left & (z >= min(top - hmax, z[left].max()))] = len(tops); tops.append(top)
    n = len(tops)
    return n - 1 - zone, tops[::-1]


def prv_head():
    """Үүнээс их түрэлттэй барилгын оруулгад даралт бууруулагч: гадна сүлжээний дээд хязгаар ба барилга доторх доод тоноглолын даралтын аль бага нь, м."""
    return min(lim("wt.head_max"), lim("wt.house_static")["max_mpa"] * 101.97)


def feed(plan, net, targets, built, top, w, hmin, hmax):
    """Бүсийг тэжээх: газрын түвшин нь тохирох хотын гол шугам, эсвэл төлөвлөсөн хөрш бүсийн сүлжээ. → (эх зангилаанууд, мод, хаанаас, хөрш бүс)"""
    cand, tree = choose(plan, "water", targets, w, need=lambda c: hmin <= top - c["z"] <= hmax)
    best = None
    for k, use in built.items():
        near = np.unique(np.r_[net.a[use], net.b[use]])
        d, _, root = dijkstra(net.graph(w), indices=near, min_only=True, return_predecessors=True)
        t = targets[np.argmin(d[targets])]
        if best is None or d[t] < best[0]: best = (d[t], int(root[t]), k)
    if best:
        t2 = net.tree([best[1]], targets, w)
        if tree is None or t2.cost(w) + STATION_M < tree.cost(w):
            return [best[1]], t2, None, best[2]
    if tree is None:                                                                  # тохирох түвшний холболт алга: ойрын гол шугам + өргөх станц
        cand, tree = choose(plan, "water", targets, w)
        return [c["node"] for c in cand], tree, "хотын шугам, өргөх станцтай", None
    return [c["node"] for c in cand], tree, "хотын шугам", None


def network(plan, node, peak, direct, head, ring, loss, dmin):
    """Нэг хослолын (direct давхар, head м) бүтэн сүлжээ. → бүс бүрийн мэдээлэл"""
    net, b = plan.net, plan.bld
    z, fl = b.z.to_numpy(), b.floors.to_numpy()
    h = lim("wt.head_min"); hmin = h["first_floor_m"]
    need = z + hmin + h["per_floor_m"] * (np.minimum(fl, direct) - 1)
    zone, tops = zones(z, need, head, loss)
    built, info = {}, {}
    for k in sorted(range(len(tops)), key=lambda k: -peak[zone == k].sum()):           # том бүсээс эхэлж хотын шугамд холбоно
        t = np.unique(node[zone == k])
        w = net.len * np.where(np.maximum(net.z[net.a], net.z[net.b]) > tops[k] - hmin - loss, 20., 1.)      # бүсийн түрэлт хүрэхгүй өндөрлөгөөр шугам татахгүй
        src, tr, how, parent = feed(plan, net, t, built, tops[k], w, hmin, head)
        use = np.zeros(len(net.len), bool); use[tr.e[tr.nodes]] = True
        use, dead = net.loop(use, src, ring, w0=w)
        built[k] = use
        info[k] = {"k": k, "zone": zone == k, "src": src, "parent": parent, "how": how or ("доод бүсээс өргөх станцаар" if parent < k else "дээд бүсээс даралт бууруулж"), "top": tops[k], "use": use}
    km = sum(net.len[i["use"]].sum() for i in info.values()) / 1000
    stations = sum(("станц" in i["how"]) or i["parent"] is not None for i in info.values())
    house = int((fl > direct).sum()); prv = int(sum((i["top"] - z[i["zone"]] > prv_head()).sum() for i in info.values()))
    return {"direct": direct, "head": head, "need": need, "info": info, "km": km, "stations": stations, "pumps": house, "prv": prv,
            "index": km + (stations * STATION_M + house * PUMP_M + prv * PRV_M) / 1000}


def hydrants(plan, net, on, b_node, b_len, times, reach):
    """Барилга бүрийг замын дагуу reach м-ийн дотор times гидрант хамарна (шуналтай хамралт). on — гидрант тавьж болох зангилаа. → зангилаа, хамралт"""
    wall = sh.STRtree(np.r_[plan.bld.geometry.to_numpy(), plan.kept.geometry.to_numpy()])
    p = sh.points(net.xy[on])
    _, dw = wall.query_nearest(p, return_distance=True, all_matches=False)
    on = on[(dw >= lim("wt.hydrant_position")["wall_min_m"]) & ~sh.intersects(plan.flood, p)]
    u, inv = np.unique(b_node, return_inverse=True)
    D = dijkstra(net.graph(), indices=u, limit=reach + 1)[inv][:, on] + b_len[:, None] <= reach
    left, got = np.minimum(times, D.sum(1)).astype(int), []
    while (left > 0).any():
        gain = D[left > 0].sum(0); gain[got] = -1
        got.append(int(gain.argmax())); left[D[:, got[-1]] & (left > 0)] -= 1
    return on[got], D[:, got].sum(1)


# ── Бохир ус ──
def part_full(q, d, s, fill):
    """Маннинг: q (м³/с) урсах үеийн дүүргэлт h/D, хурд. Багтаамж хүрэхгүй бол (None, None)."""
    f = np.linspace(.02, fill, 60); th = 2 * np.arccos(1 - 2 * f)
    A, Rh = d * d / 8 * (th - np.sin(th)), d / 4 * (1 - np.sin(th) / th)
    v = Rh ** (2 / 3) * s ** .5 / MANNING
    if q > (A * v)[-1]: return None, None
    x = float(np.interp(q, A * v, f))
    return x, float(np.interp(x, f, v))


def k_gen(q_ls):
    t = lim("sw.k_gen")
    return float(np.interp(math.log(max(q_ls, t["q_ls"][0])), np.log(np.array(t["q_ls"], float)), t["k_max"]))


def least(D):
    """Хамгийн бага уклон: нормын хүснэгт; хүснэгтэд байхгүй том голчид зөвшөөрөх дүүргэлтийн үед хамгийн бага хурд гарах уклон."""
    t = {r["dn_mm"]: r["slope_min"] for r in lim("sw.min_slope")["rows"]}
    if D in t: return t[D]
    v, f = cleaning(D); th = 2 * math.acos(1 - 2 * f)
    return (v * MANNING / (D / 4000 * (1 - math.sin(th) / th)) ** (2 / 3)) ** 2


def cleaning(D):
    """→ (өөрөө цэвэрлэгдэх хамгийн бага хурд, тухайн үеийн дүүргэлт)"""
    r = next(r for r in lim("sw.min_velocity")["rows"] if D <= (r["dn_max_mm"] or 1e9))
    return r["v_min"], r["at_fill"]


def shallow(soil):
    """Бохирын ёроолын хамгийн бага гүн: хөлдөлтийн гүнээс норм хэмжээгээр дээш, хучилт нь багагүй."""
    d = lim("sw.depth_min")
    return max(lim("tn.frost")[soil] - d["above_zero_dn_le_500_m"], d["cover_min_m"] + SEWER[0] / 1000)


def sewer(plan, node, q_day, net, climb, dmin, dmax):
    """Нэг трассын бүрэн тооцоо. q_day — барилга бүрийн хоногийн хаягдал ус, м³. Зангилаа c-ийн утга = c → parent[c] хоолой."""
    dz = net.z[net.b] - net.z[net.a]
    w, up = net.len + climb * np.maximum(0, -dz), net.len + climb * np.maximum(0, dz)    # a→b алхам = ус b→a урсана
    out, tr = choose(plan, "sewer", node, w, up, imp=80, net=net)
    if tr is None: return None
    acc = tr.flow(np.bincount(node, q_day, net.n)) / 86.4                                # дундаж, л/с
    vmax, fills, smin = lim("sw.max_velocity"), lim("sw.fill")["rows"], {D: least(D) for D in SEWER}
    fill_of = lambda dn: next(r["fill_max"] for r in fills if dn <= r["dn_max_mm"])
    n = net.n; inv = np.full(n, np.inf); dn, slope, fill, v = (np.zeros(n) for _ in range(4)); pumps, drops = [], []
    for c in reversed(tr.order):
        inv[c] = min(inv[c], net.z[c] - dmin)
        p = tr.parent[c]
        if p < 0: continue
        if net.z[c] - inv[c] > dmax:                                                     # хэт гүн: өргөх станц
            pumps.append((c, net.z[c] - dmin - inv[c])); inv[c] = net.z[c] - dmin
        L, qp = net.len[tr.e[c]], acc[c] * k_gen(acc[c]) / 1000
        lo = max([dn[k] for k in tr.kids[c]], default=SEWER[0])
        for D in [x for x in SEWER if x >= lo]:
            s = max(smin[D], (inv[c] - (net.z[p] - dmin)) / L)
            f, vel = part_full(qp, D / 1000, s, fill_of(D))
            if f is None: continue
            if vel > vmax:                                                               # эгц газар: уклоныг барьж, худагт унагана
                s = s * (vmax / vel) ** 2; f, vel = part_full(qp, D / 1000, s, fill_of(D))
                if f is None: continue
            break
        dn[c], slope[c], fill[c], v[c] = D, s, f or 1., vel or 0.
        end = inv[c] - s * L
        if end > net.z[p] - dmin + .5: drops.append((p, end - (net.z[p] - dmin)))
        inv[p] = min(inv[p], end)
    return {"net": net, "out": out, "tree": tr, "q": acc, "dn": dn.astype(int), "slope": slope, "fill": fill, "v": v, "inv": inv, "depth": net.z - inv, "pumps": pumps, "drops": drops,
            "climb": climb, "index": tr.length + STATION_M * len(pumps)}


def build(plan, direct=0, head=0., lpcd=0., ring=0., loss=8., outlet_depth=3.5, soil="элсэнцэр, жижиг ширхэгтэй элс", deep=7., reach=200., speed=1.5, fire_head=10.):
    R = Report(plan, "water", "Ус хангамж, галын ус, ариутгах татуурга", {"direct": direct, "head": head, "lpcd": lpcd, "ring": ring, "loss": loss, "outlet_depth": outlet_depth,
                                                                                    "soil": soil, "deep": deep, "reach": reach, "speed": speed, "fire_head": fire_head})
    net, b = plan.net, plan.bld
    node, hook = net.hook(b.geometry); hl = sh.length(hook)
    ring, dmin = ring or lim("wt.ring"), lim("wt.min_dn")
    supply(plan, R, net, b, node, hl, direct, head, lpcd, ring, loss, dmin, reach, fire_head, speed)
    drainage(plan, R, b, node, hl, outlet_depth, soil, deep)
    R.layer("water_house", gpd.GeoDataFrame({"id": b.id, "len": hl}, geometry=hook, crs=CRS))
    return R


def supply(plan, R, net, b, node, hl, direct, head, lpcd, ring, loss, dmin, reach, hf, speed):
    # 1 — хэрэглээ
    lo, hi = lim("wt.lpcd")["central_hot"]
    lpcd = lpcd or (lo + hi) / 2
    kd, extra = max(lim("wt.k_day")["max"]), np.mean(lim("wt.unaccounted")) / 100
    day = b["pop"].to_numpy() * lpcd / 1000 * (1 + extra)                              # м³/хоног, дундаж; нийтийн барилгынх нормоороо үүнд багтсан
    kh = k_hour(plan.pop); peak = day * kd * kh / 86400                                # м³/с
    lawn = plan.green[plan.green.role.isin(["park", "court", "yard"])].area.sum()
    irr = lawn * np.mean(lim("wt.irrigation")["lawn_l_m2"]) / 1000
    R.day, R.k_day = day, kd
    R.assume("lpcd", "Нэг хүний хоногийн дундаж хэрэглээ", lpcd, "л", f"нормын {fmt(lo)}–{fmt(hi)} л-ийн хүрээнээс; УСУГ-ын бодит хэрэглээгээр нягтална")
    R.kpi("q_day", "Хоногийн дундаж хэрэглээ", day.sum(), "м³/хоног"); R.kpi("q_daymax", "Хамгийн их хоногийн хэрэглээ", day.sum() * kd, "м³/хоног")
    R.kpi("q_peak", "Хамгийн их цагийн зарцуулалт", peak.sum() * 1000, "л/с")
    qf, fires, why = fire_flow(plan, plan.pop)
    vol = qf * fires * lim("wt.fire_duration") * 3.6
    R.kpi("fire", "Гадна гал унтраах зарцуулалт, нэг гал", qf, "л/с", f"{why}; нэгэн зэрэг {fires} гал"); R.kpi("fire_volume", "Галын усны нөөц", vol, "м³")
    R.kpi("irrigation", "Ногоон байгууламжийн усалгаа, нэг удаа", irr, "м³", f"{fmt(lawn / 1e4)} га")

    # 2, 3 — бүсчлэл, сүлжээ: хослолуудыг бүтнээр нь тооцож сонгоно
    alts = [network(plan, node, peak, d, h, ring, loss, dmin) for d, h in ([(direct or 6, head or 60.)] if direct or head else TRY)]
    N = min(alts, key=lambda n: n["index"]); info, need, order = N["info"], N["need"], []
    R.table("options", "Түрэлтийн бүсийн хувилбарууд", ["Шууд хангах давхар", "Сүлжээний их түрэлт, м", "Бүс", "Шугам, км", "Станц", "Барилгын насос", "Даралт бууруулагч", "Сонгосон"],
            [[a["direct"], a["head"], len(a["info"]), a["km"], a["stations"], a["pumps"], a["prv"], "✓" if a is N else ""] for a in alts])

    def visit(k):                                                                      # захын бүсээс эх рүү: зарцуулалт хөрш бүсээр дамжина
        for c in info:
            if info[c]["parent"] == k: visit(c)
        order.append(k)
    for k in [k for k in info if info[k]["parent"] is None]: visit(k)
    pipes, rows, passed = [], [], {}
    h, t = lim("wt.head_min"), lim("wt.hydrant_count"); times = t["q_ge_15_ls"] if qf >= 15 else t["q_lt_15_ls"]
    for k in order:
        I = info[k]; m, src, use = I["zone"], I["src"], I["use"]
        e = np.flatnonzero(use); on = np.unique(np.r_[net.a[e], net.b[e]])
        dem = np.bincount(node[m], peak[m], net.n); nd = np.full(net.n, np.nan); np.fmax.at(nd, node[m], need[m])
        for c in [c for c in info if info[c]["parent"] == k]:                          # хөрш бүсийн станцын оруулга
            s = info[c]["src"][0]; dem[s] += passed[c]; nd[s] = np.fmax(nd[s], net.z[s] + h["first_floor_m"])
        hyd, cov = hydrants(plan, net, on, node[m], hl[m], times, reach)
        dn, q, H0, dh, low = size(net, e, src, dem, nd, hyd, qf / 1000, max(1., I["top"] - np.nanmax(nd)), dmin, hf, speed)
        passed[k] = dem.sum(); _, far, tip = net.core(use, src, tips=True)
        one = far[node[m]] - tip[node[m]] > ring                                       # хүрэх замдаа зөвшөөрөх уртаас их ганц шугамтай барилга
        I["one"] = {"pop": float(b["pop"].to_numpy()[m][one].sum()), "day": float(day[m][one].sum()), "len": float((far - tip)[node[m]][one].max(initial=0.))}
        tip = tip[np.isfinite(tip)]
        I["out"] = {n: float(abs((q * ((net.a[e] == n) * 1. - (net.b[e] == n))).sum()) * 1000) for n in src}
        I |= {"H0": H0, "hyd": hyd, "cov": cov, "low": low, "far": tip.max(), "far_n": int((tip > ring).sum()), "km": net.len[e].sum() / 1000}
        seg = chains(net, e, src)
        for s in range(seg.max() + 1):
            i = np.flatnonzero(seg == s); L = net.len[e[i]]
            pipes.append({"dn": int(dn[i[0]]), "q": float(np.abs(q[i]).max() * 1000), "zone": k + 1, "len": float(L.sum()), "new": bool((L * net.new[e[i]]).sum() > L.sum() / 2),
                          "geometry": sh.line_merge(sh.multilinestrings(sh.linestrings(np.stack([net.xy[net.a[e[i]]], net.xy[net.b[e[i]]]], 1))))})
        zb = b.z[m]
        rows.append([k + 1, int(m.sum()), zb.min(), zb.max(), dem.sum() * 1000, I["how"], H0, float(H0 - net.z[src].mean()), dh, H0 - zb.min(), low, I["km"]])
    W = gpd.GeoDataFrame(pipes, geometry="geometry", crs=CRS); W["v"] = 4 * W.q / 1000 / math.pi / (W.dn.map(PE) / 1000) ** 2
    R.table("zones", "Түрэлтийн бүс", ["Бүс", "Барилга", "Газрын доод түвшин, м", "Газрын дээд түвшин, м", "Оргил зарцуулалт, л/с", "Тэжээл", "Шаардлагатай түвшин, м", "Холболтын цэг дээрх түрэлт, м",
                                               "Сүлжээний алдагдал, м", "Хамгийн их түрэлт, м", "Галын үеийн доод түрэлт, м", "Шугам, км"], sorted(rows))
    hyd = np.unique(np.concatenate([info[k]["hyd"] for k in info]))
    cov = np.zeros(len(b), int)
    for k in info: cov[info[k]["zone"]] = info[k]["cov"]
    stations = [k for k in info if "станц" in info[k]["how"]]
    R.kpi("zones", "Түрэлтийн бүс", len(info), "бүс", f"{N['direct']} давхар хүртэл сүлжээний түрэлтээр; сүлжээний их түрэлт {fmt(N['head'])} м")
    R.kpi("water_km", "Усны шугам", W.len.sum() / 1000, "км", f"үүнээс шинэ гудамжаар {fmt(W.len[W.new].sum() / 1000)} км, одоогийн замаар {fmt(W.len[~W.new].sum() / 1000)} км")
    R.kpi("water_house_km", "Барилгын холболт", hl.sum() / 1000, "км"); R.kpi("water_dn", "Хамгийн том голч", int(W.dn.max()), "мм")
    R.kpi("stations", "Өргөх насосны станц", len(stations), "ш"); R.kpi("hydrants", "Гидрант", len(hyd), "ш")
    R.kpi("house_pumps", "Өргөлтийн насостой барилга", N["pumps"], "ш"); R.kpi("house_prv", "Даралт бууруулагчтай барилга", N["prv"], "ш")

    single(R, info, vol, int(W.dn.max()), plan.pop)

    # Нормын шалгалт
    top, most = lim("wt.head_max"), max(r[9] for r in rows)
    hot = sum(int((info[k]["H0"] - b.z.to_numpy()[info[k]["zone"]] > top).sum()) for k in info)
    R.kpi("head_over", f"Гадна шугамын түрэлт {fmt(top)} м-ээс их барилга", hot, "ш", f"сүлжээний их түрэлт {fmt(most)} м")
    if hot: R.ask(f"{hot} барилгын өмнө гадна шугамын түрэлт {fmt(top)} м-ээс их, хамгийн ихдээ {fmt(most)} м. Барилгын оруулгад даралт бууруулагч тавихыг зөвшөөрөх үү, түрэлтийн бүсийг нэмэх үү?", "УСУГ, усны инженер",
                  f"БНбД 40-02-16, 4.32 нь {fmt(top)} м-ээс хэтрүүлэхгүй гэдэг, тайлбар 2 нь даралт тохируулагч эсвэл бүсчлэлийг зөвшөөрдөг; бүс нэмбэл шугам, станц нэмэгдэнэ")
    R.check("Их түрэлттэй атлаа бууруулагчгүй барилга", 0, "<=", "wt.zoning", limit=0, unit="ш", total=len(b),
            note=f"сүлжээний их түрэлт {fmt(max(r[9] for r in rows))} м; {fmt(prv_head())} м-ээс (барилга доторх 0.45 МПа, БНбД 40-05-16, 5.5.9) их {N['prv']} барилгын оруулгад даралт бууруулагч төлөвлөв")
    R.check("Галын үеийн хамгийн бага чөлөөт түрэлт", min(r[10] for r in rows), ">=", "wt.head_fire", note=f"нормд тоо байхгүй; {fmt(hf)} м гэж таамаглаж голчийг сонгов")
    R.check("Мухар шугамын урт", max(info[k]["far"] for k in info), "<=", "wt.ring", where=[f"бүс {k + 1}" for k in info if info[k]["far_n"]], note="цагирагт холбох гудамж байхгүй салаа" if any(info[k]["far_n"] for k in info) else "")
    R.check("Гидрантын хамралт: барилга бүрд ногдох тоо", int(cov.min()), ">=", limit=times, cid="wt.hydrant_count", unit="ш", where=b.id[cov < times], total=len(b), note=f"замын дагуу {fmt(reach)} м дотор (зайн тоо нормд байхгүй, таамаг)")
    R.check("Галын шугамын голч", int(min(PE[d] for d in W.dn)), ">=", "wt.min_dn", unit="мм")
    R.kpi("water_v", "Хоолой дахь хамгийн их хурд, оргил цагт", W.v.max(), "м/с", "гадна сүлжээнд нормын хязгаар алга")
    R.assume("speed", "Усны хоолой дахь хамгийн их хурд, оргил цагт", speed, "м/с", "гадна сүлжээнд нормын хязгаар алга; насостой системд 1.2 м/с-ээс их бол гидравлик цохилтыг шалгана (БНбД 40-02-16, 10.28)")
    R.assume("fire_head", "Гал унтраах үеийн хамгийн бага чөлөөт түрэлт", hf, "м", "БНбД 40-02-16, 4.10 өөр баримт руу ишилсэн, тэнд тоо байхгүй")
    R.assume("reach", "Гидрантаас барилга хүртэл замаар хэмжих зай", reach, "м", "10.16 дахь ишлэл эвдэрсэн; галын усан сангаас автонасосоор үйлчлэх 200 м-тэй (11.29) адилтгав")
    R.ask(f"Гидрантаас барилга хүртэлх зай {fmt(reach)} м, галын үеийн доод түрэлт {fmt(hf)} м, нэгэн зэрэг {fires} гал гэж авсныг зөвшөөрөх үү?", "Онцгой байдлын байгууллага", "БНбД 40-02-16-д эдгээр тоо алга эсвэл галын байгууллагаар тогтоолгохыг заасан")

    most = max(r[9] for r in rows if r[1]); far = max(info[k]["far"] for k in info)
    R.world("Нэг хүний хоногийн хэрэглээ", lpcd, "л", "b.water.ub_demand", "Мөн, 2017 он", "Улаанбаатарын бодит хэрэглээ тоолуур, даралтын зохицуулалтаар буурсан; нормын тоо үүнээс их тул шугам, станц нөөцтэй гарна")
    R.world("Сүлжээний хамгийн их даралт", most * 9.81, "кПа", "b.water.edmonton_pressure", "Сүлжээн дэх дээд даралт", "Даралт ихсэх тусам алдагдал, хагарал нэмэгдэнэ")
    R.world("Мухар шугамын хамгийн их урт", far, "м", "b.water.edmonton_net", "Хоёр дахь тэжээл", "Хүйтэн хотод үүнээс урт мухар салаад хоёр дахь тэжээл шаарддаг")
    R.table("demand", "Нэг хүний хэрэглээ өөр байвал", ["Хэрэглээ, л/хүн·хоног", "Хоногийн дундаж, м³", "Хамгийн их хоног, м³", "Оргил цаг, л/с"],
            [[x, day.sum() * x / lpcd, day.sum() * kd * x / lpcd, peak.sum() * 1000 * x / lpcd] for x in sorted({100., 140., 160., float(lpcd)})])
    for dn, g in W.groupby("dn"): R.qty(f"water_dn{dn}", f"Усны шугам PE {dn}", g.len.sum(), "м", new=float(g.len[g.new].sum()))
    R.qty("water_house", "Барилгын усны холболт", hl.sum(), "м"); R.qty("hydrant", "Гидрант", len(hyd), "ш"); R.qty("water_station", "Өргөх насосны станц", len(stations), "ш")
    R.qty("house_pump", "Барилгын өргөлтийн насос", N["pumps"], "ш"); R.qty("house_prv", "Барилгын даралт бууруулагч", N["prv"], "ш")
    src = [(n, k) for k in info if info[k]["parent"] is None for n in info[k]["src"]]
    for n, k in src:
        R.ask(f"Усны шугамын холболт ({fmt(net.z[n])} м түвшинд, {k + 1}-р бүс): оргил цагт {fmt(info[k]['out'][n])} л/с, гал унтраах үед нэмж {fmt(qf)} л/с зарцуулалт, {fmt(info[k]['H0'] - net.z[n])} м чөлөөт түрэлт гарах уу?",
              "УСУГ, техникийн нөхцөл", "Хотын шугамын голч, түрэлт, үлдэгдэл хүчин чадал мэдэгдэхгүй")
    R.layer("water", W)
    R.layer("hydrant", gpd.GeoDataFrame({"no": [f"Г{i + 1}" for i in range(len(hyd))]}, geometry=sh.points(net.xy[hyd]), crs=CRS))
    R.layer("water_source", gpd.GeoDataFrame({"zone": [k + 1 for _, k in src], "q": [info[k]["out"][n] for n, k in src], "H": [info[k]["H0"] for _, k in src]}, geometry=sh.points(net.xy[[n for n, _ in src]]), crs=CRS))
    st = [(info[k]["src"][0], k) for k in stations]
    if st: R.layer("water_station", gpd.GeoDataFrame({"zone": [k + 1 for _, k in st], "q": [passed[k] * 1000 for _, k in st], "H": [info[k]["H0"] for _, k in st]}, geometry=sh.points(net.xy[[n for n, _ in st]]), crs=CRS))
    R.say(f"{fmt(plan.pop)} хүнд хоногт дунджаар {fmt(day.sum())} м³, хамгийн их хоногт {fmt(day.sum() * kd)} м³ ус хэрэгтэй; оргил цагт {fmt(peak.sum() * 1000)} л/с.")
    R.say(f"Барилгын газрын түвшин {fmt(b.z.min())}–{fmt(b.z.max())} м тул {len(info)} түрэлтийн бүс, {W.len.sum() / 1000:.1f} км цагираг сүлжээ, {len(hyd)} гидрант төлөвлөв.")


def drainage(plan, R, b, node, hl, outlet_depth, soil, deep):
    g = plan.net.downhill([c["node"] for c in candidates(plan, "sewer", 80)])           # усалгаанаас бусад хэрэглэсэн ус бүгд бохирт орно
    dmin = shallow(soil)
    S = min((s for s in (sewer(plan, node, R.day, g, c, dmin, deep) for c in CLIMB) if s), key=lambda s: s["index"], default=None)
    if S is None:
        R.check("Бохирын холболт", None, "<=", note="ойр орчинд хотын бохирын гол шугам алга"); return
    net, tr, dep = S["net"], S["tree"], S["depth"]
    n = tr.nodes; e = tr.e[n]; L = net.len[e]; off = net.cls[e] == "off"
    G = tr.segments(dn=S["dn"], off=np.where(tr.e >= 0, net.cls[tr.e] == "off", False))
    G["q"] = S["q"][G.n0] * [k_gen(x) for x in S["q"][G.n0]]; G["depth"] = np.maximum(dep[G.n0], dep[G.n1]); G["slope"] = S["slope"][G.n0]
    out = [c["node"] for c in S["out"]]
    sp = lim("sw.manhole_spacing")["rows"]; step = lambda d: next(r["spacing_m"] for r in sp if d <= r["dn_max_mm"])
    wells = int(sum(math.ceil(r.len / step(r.dn)) for r in G.itertuples()) + len(out))
    R.kpi("sewer_day", "Хаягдал ус, хоногийн дундаж", R.day.sum(), "м³/хоног")
    R.kpi("sewer_km", "Бохирын шугам", L.sum() / 1000, "км", f"үүнээс гудамжнаас гадуур, ногоон зурвасаар {fmt(L[off].sum())} м" if off.any() else "")
    R.kpi("sewer_dn", "Хамгийн том голч", int(S["dn"][n].max()), "мм"); R.kpi("sewer_depth", "Хамгийн их гүн", dep[n].max(), "м")
    R.kpi("sewer_pumps", "Бохирын өргөх станц", len(S["pumps"]), "ш"); R.kpi("manholes", "Хяналтын худаг", wells, "ш")
    fills = lim("sw.fill")["rows"]; most = np.array([next(r["fill_max"] for r in fills if d <= r["dn_max_mm"]) for d in S["dn"][n]])
    R.check("Хоолойн дүүргэлт, зөвшөөрөгдөхөд харьцуулсан", (S["fill"][n] / most).max(), "<=", "sw.fill", limit=1., unit="харьцаа")
    R.check("Бохирын урсгалын хурд", S["v"][n].max(), "<=", "sw.max_velocity")
    R.check("Бохирын уклон, хамгийн багад харьцуулсан", (S["slope"][n] / [least(d) for d in S["dn"][n]]).min(), ">=", "sw.min_slope", limit=1., unit="харьцаа", note="200 мм-ээс том голчид хамгийн бага хурд гарах уклонтой жишив")
    R.check("Бохирын ёроолын хамгийн бага гүн", dep[n].min(), ">=", "sw.depth_min", limit=round(dmin, 2), unit="м", note="хөлдөлтийн гүнээс 0.3 м дээш")
    slow = float(L[S["v"][n] < [cleaning(d)[0] for d in S["dn"][n]]].sum())
    R.assume("frost", "Хөрсний хөлдөлтийн гүн", lim("tn.frost")[soil], "м", f"«{soil}» гэж үзэв; инженер-геологийн дүгнэлтээр солино"); R.assume("deep", "Бохирын шуудууны хамгийн их гүн", deep, "м", "нормд тоо байхгүй (БНбД 40-01-14, 6.2.5): хөрс, ажлын аргаар тогтооно")
    R.assume("manning", "Хоолойн барзгаршлын коэффициент", MANNING, "", "БНбД 40-01-14 томьёо, коэффициент заагаагүй")
    R.kpi("sewer_slow", "Өөрөө цэвэрлэгдэх хурд хүрэхгүй хэсэг", slow / L.sum() * 100, "%", "эхний, бага урсгалтай салаа: хамгийн бага уклоноор тавьж, угаалгын горимтой ашиглана")
    for d, r in G.groupby("dn"): R.qty(f"sewer_dn{d}", f"Бохирын шугам DN{d}", r.len.sum(), "м")
    R.qty("sewer_dig", "Бохирын шуудууны дундаж гүн", float(((dep[n] + dep[tr.parent[n]]) / 2 * L).sum() / L.sum()), "м"); R.qty("sewer_house", "Барилгын бохирын холболт", hl.sum(), "м")
    R.qty("manhole", "Хяналтын худаг", wells, "ш"); R.qty("sewer_pump", "Бохирын өргөх станц", len(S["pumps"]), "ш")
    R.assume("outlet_depth", "Хотын бохирын худгийн гүн", outlet_depth, "м", "ёроолын түвшний өгөгдөл байхгүй")
    for r in out:
        q, d = float(S["q"][r]), float(dep[r])
        R.ask(f"Бохирын холболт ({fmt(net.z[r])} м түвшинд): {fmt(q * k_gen(q))} л/с хамгийн их урсгал, хоолойн ёроол {fmt(net.z[r] - d)} м-т ({fmt(d)} м гүнд) орно. Хотын худгийн ёроолын түвшин, үлдэгдэл хүчин чадал хүрэх үү?",
              "УСУГ, техникийн нөхцөл", f"Худгийн гүнийг {fmt(outlet_depth)} м гэж таамаглав" + ("; түүнээс гүн орж байгаа тул холболтын худгийг гүнзгийрүүлэх эсвэл өргөх станц нэмнэ" if d > outlet_depth else ""))
    if off.any(): R.ask(f"Бохирын {fmt(L[off].sum())} м шугамыг гудамжнаас гадуур, ногоон зурвасаар тавих уу (өргөх станцыг цөөлнө)?", "төлөвлөгч, УСУГ", "Засвар хийх зурвас (сервитут) үлдээх шаардлагатай")
    R.layer("sewer", G.drop(columns=["n0", "n1"]))
    R.layer("sewer_out", gpd.GeoDataFrame({"q": [float(S["q"][r] * k_gen(S["q"][r])) for r in out], "depth": dep[out]}, geometry=sh.points(net.xy[out]), crs=CRS))
    if S["pumps"]:
        at, lift = map(list, zip(*S["pumps"]))
        R.layer("sewer_pump", gpd.GeoDataFrame({"lift": np.array(lift, float), "q": [float(S["q"][c] * k_gen(S["q"][c])) for c in at]}, geometry=sh.points(net.xy[at]), crs=CRS))
    R.say(f"Бохир усыг {len(out)} цэгээр хотын шугамд өөрийн урсгалаар оруулна: {L.sum() / 1000:.1f} км шугам, хамгийн гүн нь {dep[n].max():.1f} м, " + (f"{len(S['pumps'])} өргөх станц." if S["pumps"] else "өргөх станц шаардлагагүй."))


if __name__ == "__main__":
    main("water", __doc__, build, OPTIONS)
