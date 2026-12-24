"""Шугам сүлжээний коридор: бүх чиглэлийн шугам нэг гудамжинд норм зайтайгаа багтах уу, хаана хамтын хонгил хэрэгтэй вэ.

  python -B planning/corridor.py --plan soft --site A --run <ажил>      # water, prep, heat, power-ын дараа ажиллана

Тооцооны дараалал
  1. Гудамжны ~12 м хэсэг бүрд аль шугамууд давхацсаныг бусад чиглэлийн хадгалсан үр дүнгээс (latest) уншина.
  2. Тэр хэсэгт хоёр талын барилгын суурь хүртэлх зай, нийтийн газрын хил хүртэлх зайг хэмжинэ. Хил: шинэ гудамжинд төлөвлөсөн зурвас,
     одоогийн замд үлдэх нэгж талбар ба шинэ барилгажих талбайн хил. Шугам хувийн талбарт орохгүй.
  3. Шугамуудын байрлах дарааллыг бүгдийг нь туршиж, барилга–шугам, хашлага–шугам, шугам–шугамын норм зайг хангах шийдлийг олно:
       «гадна»       — бүгд зорчих хэсгийн гадна багтана;
       «зорчих хэсэг» — багтах боловч зарим нь зорчих хэсгийн доор орно: норм тэдгээрийг суваг, хонгилд хийхийг шаарддаг;
       «хонгил»      — тусад нь булахад багтахгүй, ус ба дулааныг нэг хонгилд хийвэл багтана;
       «багтахгүй»   — аль нь ч болохгүй: шугамыг өөр гудамжаар тойруулах эсвэл гудамжийг өргөсгөнө.
  4. Босоо чиглэл: хөлдөлтийн гүнээр тавьсан усны шугам бохирын шугамаас доор орох хэсгийг ялгана.
Өөрийн урсгалтай бохир, борооны шугам хонгилд орохгүй. Одоогийн шугамын байрлалыг гаралтад гаргахгүй, зөвхөн уртыг нь тоолно.
"""
import itertools

import geopandas as gpd, numpy as np, shapely as sh

from lib import CRS, Report, ctx, fmt, latest, lim, main, read

NETS = {"W": "ус", "S": "бохир", "R": "борооны ус", "H": "дулаан", "E": "цахилгаан", "C": "холбоо", "T": "хонгил"}
SOURCE = {"water": "W", "sewer": "S", "storm": "R", "heat": "H", "power_10": "E", "power_04": "E"}   # давхарга → шугам
DOMAINS = {"water": ("water", "sewer"), "prep": ("storm",), "heat": ("heat",), "power": ("power_10", "power_04")}
SOL = {"out": "гадна", "lane": "зорчих хэсэг", "tunnel": "хонгил", "none": "багтахгүй", "data": "өгөгдөл зөрсөн"}
CLS = {"perimeter": "Шинэ гол", "collector": "Шинэ гол, цуглуулах", "local": "Дотоод", "inner": "Шинэ дотоод", "link": "Холбоос", "access": "Нэвтрэх", "arterial": "Одоогийн гол зам", "service": "Одоогийн үйлчилгээний зам"}
TOUCH = 1.                                           # замын тэнхлэг барилгаас үүнээс ойр бол шугамын биш, суурь зургийн зөрүү гэж үзнэ, м
REACH = 40.                                          # барилга хайх зай, м
CABLE, WATER_GAP = .1, .7                            # кабель хоорондын зай; зэрэгцээ усны шугам хоорондын зай (ТААМАГЛАЛ, м)

OPTIONS = [("telecom", True, "шинэ гудамж бүрд холбооны сувагчлал байна гэж тооцох"),
           ("soil", "элсэнцэр, жижиг ширхэгтэй элс", "хөлдөлтийн гүнийг сонгох хөрсний төрөл (tn.frost-ийн нэр)"),
           ("lane", 0., "шинэ гудамжны зорчих хэсгийн өргөн, м (0 = тээврийн чиглэлийн хөндлөн огтлолоос)")]


# ── Норм ──
def rules():
    """→ барилгын сууринаас (D), хашлагаас (K), шугам хооронд (P[a][b]) байх зай, м"""
    b, m = lim("co.dist_building"), lim("co.dist_network")
    D = {k: b[v]["foundation"] for k, v in ROW.items()}
    K = {k: b[v]["kerb"] for k, v in ROW.items()}
    P = {a: {c: m[ROW[a]].get(ROW[c], m[ROW[c]].get(ROW[a], 0.)) for c in ROW} for a in ROW}
    return D, K, P


ROW = {"W": "water", "S": "sewer", "R": "storm", "H": "heat_channel", "E": "power", "C": "telecom", "T": "tunnel"}


def widths(dn, many, cables, two):
    """Шугам бүрийн эзлэх өргөн, м (гадна гадаргаар). dn — голч мм, many — нэг гудамжаар явах усны шугамын тоо, cables — кабелийн тоо, two — 10 ба 0.4 кВ хамт."""
    w = {k: dn[k] / 1000 for k in "SR"}; w["W"] = many * dn["W"] / 1000 + (many - 1) * WATER_GAP
    pair = 2 * (dn["H"] / 1000 + .1)                                 # өгөх, буцах хоолой, 50 мм дулаалгатай
    w["H"] = pair + .2 + .3 + .2                                     # хоолойн завсар, хананы зай, сувгийн хана
    w["E"] = CABLE * (cables + 1) + np.where(two, CABLE * 2, 0.); w["C"] = np.full(len(cables), .3)
    side = lim("tn.gap")["wall_mm"] / 1000
    w["T"] = lim("tn.walk")["both"] + 2 * side + (dn["H"] / 1000 + .1) + dn["W"] / 1000 + .5   # хоёр хананд дулаан, ус; хана 25 см
    return w


# ── Багтаах ──
def pack(perm, w, D, P, start):
    """Шугамуудыг perm дарааллаар хананаас эхлэн шахаж байрлуулна. start — хамгийн багадаа эхлэх байр. → сүүлчийнх нь дуусах байр, эхлэл бүрийн жагсаалт"""
    ends, pos = [], []
    for i, k in enumerate(perm):
        x = np.maximum(start, D[k])
        for j in range(i):
            x = np.maximum(x, ends[j] + P[perm[j]][k])
        pos.append(x); ends.append(x + w[k])
    return ends[-1], pos


def side(items, w, D, K, P, red, room):
    """Нэг талын зурваст (ханаас хашлага хүртэл room м, эхний red м нь гудамжны зурвасаас гадуур) items бүгд багтах уу."""
    if not items:
        return np.ones(len(room), bool)
    ok = np.zeros(len(room), bool)
    for perm in itertools.permutations(items):
        end, _ = pack(perm, w, D, P, red)
        ok |= end + K[perm[-1]] <= room + 1e-6
    return ok


def middle(items, w, D, P, near, lane, far):
    """Зорчих хэсгийн доор (lane м өргөн; ханаас near, far м-т эхэлж дуусна) items багтах уу."""
    ok = np.zeros(len(lane), bool)
    for perm in itertools.permutations(items):
        end = pack(perm, w, {k: D[k] for k in perm}, P, near)[0]
        # баруун талын барилга хүртэлх зай: зүүн тийш шахсан байрлал баруун талд хамгийн их зай үлдээнэ
        x, good = near, np.ones(len(lane), bool)
        for k, p in zip(perm, pack(perm, w, D, P, near)[1]):
            good &= p + w[k] <= near + lane + far - D[k] + 1e-6
        ok |= good & (end <= near + lane + 1e-6)
    return ok


def wall_to_wall(items, w, D, P):
    """Хоёр хананы хоорондох хамгийн бага шаардлагатай өргөн ба түүнийг өгөх дараалал."""
    best, order = np.full(len(w[items[0]]), np.inf), np.zeros(len(w[items[0]]), int)
    perms = list(itertools.permutations(items))
    for i, perm in enumerate(perms):
        end, pos = pack(perm, w, D, P, 0.)
        need = np.maximum.reduce([p + w[k] + D[k] for k, p in zip(perm, pos)])
        order = np.where(need < best - 1e-9, i, order); best = np.minimum(best, need)
    return best, [perms[i] for i in order]


def fit(items, w, D, K, P, g):
    """items-ийг байрлуулах шийдэл: → (багтсан эсэх, зорчих хэсгийн доор ил орох шугамын хамгийн бага тоо, аль нь). g: хэмжээсүүд."""
    n = len(g["left"]); subs = [s for r in range(len(items) + 1) for s in itertools.combinations(items, r)]
    L = {s: side(s, w, D, K, P, g["redL"], g["left"] - g["lane"] / 2) for s in subs}
    Rr = {s: side(s, w, D, K, P, g["redR"], g["right"] - g["lane"] / 2) for s in subs}
    M = {s: middle(s, w, D, P, g["left"] - g["lane"] / 2, g["lane"], g["right"] - g["lane"] / 2) if s else np.ones(n, bool) for s in subs}
    best, which = np.full(n, 99), np.empty(n, object); which[:] = ""
    open_ = lambda s: len(s) - ("H" in s) - ("T" in s)                              # дулааны суваг, хонгил зорчих хэсгийн доор байж болно
    for m in sorted(subs, key=lambda s: (open_(s), len(s), sum("SRWCEHT".index(k) for k in s))):      # тэнцүү бол бохир, борооны шугамыг голд оруулна
        rest, c = [k for k in items if k not in m], open_(m)
        if not (M[m] & (best > c)).any():
            continue
        for r in range(len(rest) + 1):
            for a in itertools.combinations(rest, r):
                b = tuple(k for k in rest if k not in a)
                ok = M[m] & L[a] & Rr[b] & (best > c)
                best[ok] = c; which[ok] = "".join(k for k in m if k not in "HT")
    return best < 99, best, which


# ── Өгөгдөл ──
def lines(run, plan):
    """Бусад чиглэлийн шугамууд → {шугам: GeoDataFrame}, дутуу чиглэлүүд"""
    out, miss = [], []
    for d, ks in DOMAINS.items():
        r = latest(run, plan.key, d)
        f = r and r["_file"].with_suffix(".geojson")
        if not f or not f.exists():
            miss.append(d); continue
        g = gpd.read_file(f)
        out.append(g[g.k.isin(ks) & g.geom_type.isin(["LineString", "MultiLineString"])].to_crs(CRS))
    import pandas as pd
    return (pd.concat(out, ignore_index=True) if out else None), miss


def presence(net, G):
    """Ирмэг бүрээр аль шугам, ямар голчтой өнгөрөхийг тогтооно (дундаж ба 1/4, 3/4 цэг бүгд шугамаас ≤ 0.6 м)."""
    A, B = net.xy[net.a], net.xy[net.b]
    on = {k: np.zeros(len(net.len), bool) for k in NETS}; dn = {k: np.zeros(len(net.len)) for k in NETS}; depth = {k: np.full(len(net.len), np.nan) for k in "SR"}
    n = {k: np.zeros(len(net.len), int) for k in SOURCE}                                # давхцах шугамын тоо
    for layer, k in SOURCE.items():
        g = G[G.k == layer]
        if not len(g):
            continue
        t = sh.STRtree(g.geometry.to_numpy()); hit = None
        for f in (.25, .5, .75):
            i, j = t.query(sh.points(A * (1 - f) + B * f), predicate="dwithin", distance=.6)
            s = np.zeros(len(net.len), bool); s[i] = True; hit = s if hit is None else hit & s
            if f == .5: mi, mj = i, j
        ok = hit[mi]; mi, mj = mi[ok], mj[ok]
        on[k] |= hit; np.add.at(n[layer], mi, 1)
        if "dn" in g: np.maximum.at(dn[k], mi, g.dn.to_numpy(float)[mj])
        if k in depth and "depth" in g: np.fmin.at(depth[k], mi, g.depth.to_numpy(float)[mj])
    return on, dn, depth, n


def clear(net, e, geoms):
    """Ирмэг бүрийн хоёр талд geoms хүртэлх зай, м (REACH-ээс хол бол REACH)."""
    A, B = net.xy[net.a[e]], net.xy[net.b[e]]
    u = (B - A) / np.linalg.norm(B - A, axis=1)[:, None]; nrm = np.c_[-u[:, 1], u[:, 0]]
    ax = sh.linestrings(np.stack([A, B], 1)); t = sh.STRtree(geoms); out = []
    for s in (1, -1):
        rect = sh.polygons(np.stack([A, B, B + s * REACH * nrm, A + s * REACH * nrm], 1))
        i, j = t.query(rect, predicate="intersects")
        d = np.full(len(e), REACH); np.minimum.at(d, i, sh.distance(ax[i], sh.intersection(rect[i], geoms[j])))
        out.append(d)
    return out


def lane_width(plan, run, net, e, fixed):
    """Зорчих хэсгийн өргөн: шинэ гудамжинд тээврийн чиглэлийн огтлол, одоогийн замд params.json-ийн ангилал."""
    rw = plan.par["roadWidth"]; hw = plan.roads.hw.to_numpy(object)
    r = latest(run, plan.key, "transport"); by = {}
    f = r and r["_file"].with_suffix(".geojson")
    if f and f.exists():
        g = gpd.read_file(f); g = g[g.k == "street_class"]
        if "lane" in g: by = g[g.lane.notna()].groupby("cls").lane.median().to_dict()
    old = np.array([rw.get(hw[s], 6.) if not n else 0. for s, n in zip(net.sid[e], net.new[e])], float)
    new = np.array([fixed or by.get(c, 6.) for c in net.cls[e]], float)
    return np.where(net.new[e], new, old), by


# ── Тооцоо ──
def build(plan, run, telecom=True, soil="элсэнцэр, жижиг ширхэгтэй элс", lane=0.):
    R = Report(plan, "corridor", "Шугам сүлжээний коридор, хамтын хонгил", {"telecom": telecom, "soil": soil, "lane": lane})
    net = plan.net
    G, miss = lines(run, plan)
    if G is None:
        raise ValueError(f"{run}/{plan.key}: water, prep, heat, power-ын үр дүн алга. Эхлээд тэдгээрийг ажиллуулна")
    on, dn, depth, n = presence(net, G)
    on["C"] = net.new & np.any([on[k] for k in "WSRHE"], 0) if telecom else on["C"]
    e = np.flatnonzero(np.any([on[k] for k in "WSRHE"], 0) & (net.len > 1))
    D, K, P = rules()
    lots = read("parcels"); lots = lots[~lots.pid.isin(plan.land["gone"]["p"])]
    left, right = clear(net, e, np.r_[plan.bld.geometry.to_numpy(), plan.kept.geometry.to_numpy()])
    pubL, pubR = clear(net, e, np.r_[lots.geometry.to_numpy(), plan.lots.geometry.to_numpy()])      # одоогийн замын хоёр талын хашаа, шинэ талбайн хил
    lw, by = lane_width(plan, run, net, e, lane)
    half = plan.streets.width.to_numpy()[np.where(net.new[e], net.sid[e], 0)] / 2
    pubL, pubR = np.where(net.new[e], half, pubL), np.where(net.new[e], half, pubR)
    lw = np.minimum(lw, 2 * np.maximum(1.5, np.minimum(pubL, pubR)))                                    # зорчих хэсэг нийтийн газраас хэтрэхгүй
    g = {"left": left, "right": right, "lane": lw, "redL": np.maximum(0, left - pubL), "redR": np.maximum(0, right - pubR)}
    w = widths({k: v[e] for k, v in dn.items()}, np.maximum(1, n["water"][e]), n["power_10"][e] + n["power_04"][e], (n["power_10"][e] > 0) & (n["power_04"][e] > 0))
    code = np.array(["".join(k for k in "WSRHEC" if on[k][i]) for i in e])
    sol, need, which, order = np.empty(len(e), object), np.zeros(len(e)), np.empty(len(e), object), np.empty(len(e), object)
    for c in np.unique(code):
        m = np.flatnonzero(code == c); gm = {k: v[m] for k, v in g.items()}; wm = {k: v[m] for k, v in w.items()}; items = tuple(c)
        ok, k, q = fit(items, wm, D, K, P, gm)
        need[m], order[m] = (lambda a: (a[0], ["–".join(x) for x in a[1]]))(wall_to_wall(items, wm, D, P))
        s = np.where(ok & (k == 0), "out", np.where(ok, "lane", "none")).astype(object)
        if "H" in items and "W" in items and not ok.all():
            t = tuple(k for k in items if k not in "WHC") + ("T",)
            s[~ok & fit(t, wm, D, K, P, gm)[0]] = "tunnel"
        s[(s == "none") & ((np.minimum(gm["left"], gm["right"]) < TOUCH) | (np.maximum(pubL, pubR)[m] <= 0))] = "data"       # тэнхлэг нь барилга, эсвэл нэгж талбар дээгүүр
        sol[m], which[m] = s, q
    L = net.len[e]; have = np.minimum(left, pubL) + np.minimum(right, pubR); km = lambda x: float(L[x].sum() / 1000)
    count = np.array([len(c.replace("C", "")) for c in code])

    report(plan, R, net, e, L, km, code, count, sol, need, have, which, order, miss, by, telecom)
    vertical(plan, R, net, e, L, on, dn, depth, soil)
    existing(plan, R, net, e, L)
    layer(plan, R, net, e, code, sol, need, have, which)
    return R


def report(plan, R, net, e, L, km, code, count, sol, need, have, which, order, miss, by, telecom):
    tot = km(np.ones(len(e), bool))
    is_ = lambda s: sol == s
    R.kpi("km", "Шугамтай гудамж", tot, "км", f"шинэ гудамжаар {fmt(km(net.new[e]))} км, одоогийн замаар {fmt(km(~net.new[e]))} км")
    R.kpi("dense", "Дөрөв ба түүнээс олон төрлийн шугамтай", km(count >= 4), "км")
    R.kpi("out", "Зорчих хэсгийн гадна багтах", km(is_("out")), "км"); R.kpi("lane", "Зарим шугам нь зорчих хэсгийн доор орох", km(is_("lane")), "км")
    R.kpi("tunnel", "Хамтын хонгилоор шийдэгдэх", km(is_("tunnel")), "км"); R.kpi("none", "Норм зайгаар багтахгүй", km(is_("none")), "км")
    if is_("data").any():
        R.kpi("data", "Замын тэнхлэг барилга, нэгж талбар дээгүүр гарсан", km(is_("data")), "км", "суурь зургийн зөрүү; дүгнэлтэд оруулаагүй")
        R.ask(f"Одоогийн замын {fmt(km(is_('data')))} км хэсэгт замын тэнхлэг барилга эсвэл нэгж талбарын зурагтай давхцаж байна. Бодит өргөн, газрын эзэмшлийг хэмжиж тогтооно уу.", "геодези, зураг зүйн баг", "эдгээр хэсэгт шугам багтах эсэхийг дүгнээгүй")
    ids = [f"{'шинэ' if n else 'одоогийн'} гудамж {s + 1}" for n, s in zip(net.new[e], net.sid[e])]
    bad = sorted({i for i, x in zip(ids, is_("none")) if x})
    R.check("Норм зайгаар багтахгүй гудамж", km(is_("none")), "<=", "co.dist_building", limit=0., unit="км", where=bad, total=len(set(ids)),
            note="барилгын суурь, хашлага, бусад шугам хүртэлх зайг хамгийн сайн дарааллаар ч хангахгүй")
    R.check("Зорчих хэсгийн доор суваггүй булсан шугамтай гудамж", 0., "<=", "co.under_carriageway", limit=0., unit="км", total=len(set(ids)),
            note=f"зорчих хэсгийн доор орох {fmt(km(is_('lane')))} км-ийг бүгдийг сувагт тавихаар төлөвлөв")
    rows = []
    for c in ("perimeter", "collector", "local", "inner", "link", "access", "arterial", "service"):
        m = (net.cls[e] == c)
        if m.any():
            rows.append([CLS[c],
                         km(m), np.median(have[m]), np.median(need[m]), np.quantile(need[m], .9)] + [km(m & is_(s)) for s in SOL])
    R.table("classes", "Гудамжны ангиллаар", ["Гудамж", "Шугамтай, км", "Нийтийн газрын өргөн, дунд утга, м", "Барилга хооронд шаардах өргөн, дунд утга, м", "Шаардлагатай өргөн, 90 %, м"] + [f"{v}, км" for v in SOL.values()], rows)
    top = sorted(set(code), key=lambda c: -km(code == c))[:8]
    typ = lambda c: max(set(order[code == c]), key=list(order[code == c]).count)
    R.table("sections", "Давтамж ихтэй огтлол: барилгаас барилга хүртэл байрлах хамгийн нягт дараалал", ["Шугамууд", "Урт, км", "Дараалал", "Шаардлагатай өргөн, м"],
            [[" · ".join(NETS[k] for k in c), km(code == c), " – ".join(NETS[k] for k in typ(c).split("–")), np.median(need[code == c])] for c in top])
    low = is_("lane"); rows = [[NETS[k].capitalize(), float(L[low & np.array([k in x for x in which])].sum() / 1000)] for k in "SRWEC"]
    if low.any(): R.table("under", "Зорчих хэсгийн доор орох шугам", ["Шугам", "Урт, км"], [r for r in rows if r[1] > 0])
    R.assume("cable", "Нэг шуудуу дахь кабель хоорондын зай", CABLE, "м", "нэг гудамжаар явах кабелийн тоогоор шуудууны өргөнийг бодов")
    R.assume("water_gap", "Зэрэгцээ хоёр усны шугам хоорондын зай", WATER_GAP, "м", "хоёр түрэлтийн бүсийн шугам нэг гудамжаар явах хэсэгт")
    R.assume("channel", "Дулааны сувгийн өргөн", 2 * (.2 + .1) + .7, "м", "200 мм голчтой хос хоолойд; хоолой хоорондын зай, хана нийлээд 0.7 м")
    if telecom: R.assume("telecom", "Холбооны сувагчлал", .3, "м", "шинэ гудамж бүрд нэг; холбооны төлөвлөлт хийгдээгүй")
    if not by: R.assume("lane", "Шинэ гудамжны зорчих хэсгийн өргөн", 6., "м", "тээврийн чиглэлийн хөндлөн огтлол уншигдаагүй")
    if miss: R.ask(f"Дараах чиглэлийн шугам тооцоонд ороогүй: {', '.join(miss)}.", "ерөнхий төлөвлөгч", "эдгээрийг ажиллуулаад коридорыг дахин тооцно")
    if is_("tunnel").any():
        n = int(np.ceil(km(is_("tunnel")) * 1000 / lim("tn.exit"))) + 1
        R.qty("tunnel", "Хамтын хонгил", km(is_("tunnel")) * 1000, "м"); R.kpi("exits", "Хонгилын ослын гарц", n, "ш", f"{fmt(lim('tn.exit'))} м тутам")
        R.ask("Хамтын хонгилыг хэн эзэмшиж, ашиглах вэ (УСУГ, УБДС, УБЦТС хамтран)?", "нийслэлийн инженерийн дэд бүтцийн газар", "хонгилд ус, дулааныг хамт хийх тул ашиглалтын хариуцлагыг төслийн өмнө шийднэ")
    R.qty("channel_lane", "Зорчих хэсгийн доорх суваг, ханцуйвчтай хэсэг", km(is_("lane")) * 1000, "м")
    fix = []
    if is_("none").any():
        c = net.cls[e][is_("none")]; worst = max(set(c), key=lambda x: L[is_("none")][c == x].sum()); m = is_("none") & (net.cls[e] == worst)
        fix.append(["Норм зайгаар багтахгүй гудамж", f"«{CLS.get(worst, worst)}» ангиллын гудамжны зурвасыг эсвэл барилгын ухралтыг {fmt(float(np.quantile(np.maximum(0, need - have)[m], .9)))} м-ээр нэмэх, эсвэл салаа шугамыг хашаагаар тойруулах",
                    f"python -B planning/variant.py --params {plan.scen}", f"{fmt(km(m))} км хэсэг норм зайд орно"])
    if is_("lane").any():
        fix.append(["Зорчих хэсгийн доорх шугам", "ногоон зурвас бүхий огтлол сонгох эсвэл сувагт хийх", f"python -B planning/transport.py --plan {plan.scen} --site {plan.site}", "суваг, хонгилын урт багасна"])
    if fix: R.table("levers", "Засах арга", ["Зөрчил", "Юуг өөрчлөх", "Команд", "Хүлээгдэх үр дүн"], fix)
    R.say(f"Инженерийн шугам {fmt(tot)} км гудамжаар явна; {fmt(km(count >= 4))} км-т нь дөрөв ба түүнээс олон төрлийн шугам давхцана.")
    R.say(f"Норм зайгаар {fmt(km(is_('out')))} км-т бүх шугам зорчих хэсгийн гадна багтана, {fmt(km(is_('lane')))} км-т зарим нь зорчих хэсгийн доор суваг шаардана, "
          f"{fmt(km(is_('tunnel')))} км-т хамтын хонгил, {fmt(km(is_('none')))} км-т багтахгүй.")


COVER = 1.0


def vertical(plan, R, net, e, L, on, dn, depth, soil):
    """Усны шугам хөлдөлтийн гүнээс доош, бохирын шугамаас дээш байх ёстой: хоёр шаардлага зөрчилдөх хэсэг."""
    f = lim("tn.frost")[soil]; bottom = f + lim("tn.water_depth")
    R.assume("frost", "Хөрсний хөлдөлтийн гүн", f, "м", f"«{soil}»; талбайн геологийн дүгнэлтээр солино")
    R.kpi("water_depth", "Усны хоолойн суулгах гүн", bottom, "м", "хөлдөлтийн гүн дээр нормын нөөц нэмсэн")
    m = on["W"][e] & on["S"][e] & np.isfinite(depth["S"][e])
    if not m.any():
        return
    low = m & (depth["S"][e] - dn["S"][e] / 1000 < bottom)
    # Ийм хэсэгт усыг дулаалгатай хоолойгоор бохирын дээгүүр тавина: бохирын оройгоос дээш усны хоолой, хөрсний хучлага багтах ёстой
    tight = low & (depth["S"][e] - dn["S"][e] / 1000 - dn["W"][e] / 1000 < COVER); R.qty("water_insulated", "Бохирын дээгүүр тавих дулаалгатай усны хоолой", float(L[low].sum()), "м"); R.assume("cover", "Дулаалгатай усны хоолойн дээрх хөрсний хучлага, хамгийн бага", COVER, "м", "машины ачаалал, дулаалгын зузааныг тооцсон таамаг; дулааны тооцоогоор баталгаажуулна")
    R.check("Бохирын шугамаас доогуур орох усны шугам", float(L[tight].sum() / 1000), "<=", "tn.water_above", limit=0., unit="км", where=[f"зангилаа {i}" for i in net.a[e][tight][:60]], total=int(m.sum()),
            note=f"{fmt(float(L[low].sum() / 1000))} км-т усыг дулаалгатай хоолойгоор бохирын дээгүүр тавихаар төлөвлөв")
    R.ask(f"Усны шугам хөлдөлтөөс хамгаалж {fmt(bottom)} м гүнд, бохирынх түүнээс дээр орж байна ({fmt(float(L[low].sum() / 1000))} км). Усыг дулаалгатай хоолойгоор бага гүнд тавих уу, бохирыг гүнзгийрүүлэх үү?", "УСУГ, техникийн нөхцөл",
          "Норм усыг бохироос дээр байхыг шаарддаг; бага гүнд тавихыг хөлдөлтийн хамгаалалттай бол зөвшөөрдөг")


def existing(plan, R, net, e, L):
    """Төлөвлөсөн шугамтай нэг гудамжаар явж буй одоогийн шугамын урт (байрлалыг гаргахгүй)."""
    mid = sh.points((net.xy[net.a[e]] + net.xy[net.b[e]]) / 2); rows = []
    for k, title in (("water_line", "Цэвэр ус"), ("sewer_line", "Бохир ус"), ("heat_line", "Дулаан")):
        g = ctx(k)
        if g is None:
            continue
        hit = np.zeros(len(e), bool); hit[sh.STRtree(g.geometry.to_numpy()).query(mid, predicate="dwithin", distance=5.)[0]] = True
        rows.append([title, float(L[hit].sum() / 1000)])
    if rows:
        R.table("existing", "Одоогийн шугамтай давхцаж яваа гудамж", ["Одоогийн шугам", "Урт, км"], rows)
        R.ask("Төлөвлөсөн шугамтай нэг гудамжинд явж буй одоогийн шугамыг ({}) солих уу, хэвээр ашиглах уу?".format(", ".join(f"{t.lower()} {fmt(v)} км" for t, v in rows)), "УСУГ, УБДС",
              "Хэвээр үлдвэл зайн тооцоонд нэмэгдэнэ; бодит байрлал, гүнийг ажлын өмнө хэмжүүлнэ")


def layer(plan, R, net, e, code, sol, need, have, which):
    """Ижил шийдэл, ижил бүрэлдэхүүнтэй залгаа хэсгүүдийг нэг шугам болгоно."""
    seg = sh.linestrings(np.stack([net.xy[net.a[e]], net.xy[net.b[e]]], 1)); rows = []
    key = np.array([f"{s}|{c}" for s, c in zip(sol, code)])
    for k in np.unique(key):
        m = np.flatnonzero(key == k); s, c = k.split("|")
        for part in sh.get_parts(sh.line_merge(sh.multilinestrings(seg[m]))):
            i = m[sh.dwithin(part, sh.points((net.xy[net.a[e[m]]] + net.xy[net.b[e[m]]]) / 2), .05)]
            rows.append({"sol": s, "label": SOL[s], "nets": " · ".join(NETS[x] for x in c), "n": len(c.replace("C", "")), "need": float(need[i].max()), "have": float(have[i].min()),
                         "under": " · ".join(NETS[x] for x in max(set(which[i]), key=list(which[i]).count)) if s == "lane" else None, "len": float(part.length), "geometry": part})
    R.layer("corridor", gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS))


if __name__ == "__main__":
    main("corridor", __doc__, build, OPTIONS)
