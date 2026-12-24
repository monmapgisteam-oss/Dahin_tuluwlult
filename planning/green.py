"""Ногоон байгууламж, нар, дуу шуугиан, хог: нар → хогийн цэг → хашаа, тоглоомын талбай → ногоон баланс → хүртээмж → чимээ → мод, усалгаа

  python -B planning/green.py --plan soft --site A [--join 15] [--parking 0] [--sport 0] [--relief] [--waste-wall 15] [--pickup 1 --bin 1.1] [--noise 72]

Тооцооны дараалал
  1. Нар: фасадын 6 м тутмын цэгт, айлын цонхны төвийн өндөрт, нормын шалгах өдрийн нарны замаар 5 минутын алхмаар. Нар фасадын урд талд, өөр барилга
     (шинэ, үлдэх, хилийн гаднах), газрын гадаргад халхлагдаагүй бол нартай. Барилгыг уртаар нь нэг айлын өргөнтэй хэсгүүдэд хувааж, хэсгийн аль нэг тал
     нормд хүрвэл тэр айл нартай гэж үзнэ (хоёр талдаа цонхтой айл). Хашаа, цэцэрлэг, үлдэх айлын цонхонд мөн адил бодно.
  2. Хогийн цэг: гудамжны дэргэдэх сул газарт, цонх, цэцэрлэгээс нормын зайтай; орц бүрээс барилга тойрсон явган замаар нормын зайд байх цөөн цэг.
  3. Хашаа: хүний тоогоор тоглоом, амралт, спорт, аж ахуйн талбайн хэрэгцээ. Тоглоомын талбайг цонхноос нормын зайтай, хамгийн нартай хэсэгт байрлуулж,
     хашаанд багтаагүйг ойрын цэцэрлэгт нэмнэ.
  4. Ногоон баланс: хашаа, хүрээлэн, жижиг цэцэрлэгээс цэцэрлэгийн эдэлбэр газар, спорт, аж ахуй, ил зогсоолыг хасна. Хамгаалалтын налуу, үерийн зурвас,
     сургуулийн хашааг тусад нь харуулна, амралтын ногоонд тоолохгүй.
  5. Хүртээмж: залгаа хэсгүүдээс нормын хэмжээтэй хүрээлэн олж, явган замын сүлжээгээр барилга бүрээс хүрэх зайг хэмжинэ. Хүрээлэн дутвал аль талбайг
     хүрээлэн болговол хамгийн олон хүн, хамгийн цөөн өрхийн алдагдлаар хамрагдахыг олно.
  6. Дуу шуугиан: гол замаас фасад хүртэл, барилгад халхлагдаагүй хамгийн ойр зайгаар нормын томьёогоор.
  7. Мод, бут, усалгаа: нормын зай, алхмаар; усыг хоёр горимоор.
Тоглоомын талбай, хогийн цэг, мод бол байршлын санал: тохижилтын ажлын зургаар нарийвчилна.
"""
import datetime, math

import geopandas as gpd, numpy as np, pandas as pd, shapely as sh
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree

from lib import CRS, FLOOR_M, Report, csr_matrix, elev, fmt, latest, lim, main, read

LAT = 47.93                                          # төслийн төвийн өргөрөг
STEP = 5.                                            # нарны алхам, минут
FLAT, SILL, DOOR = 6., 1.5, 24.                      # нэг айлын фасадын өргөн; цонхны төв шалнаас; нэг орцонд ногдох барилгын урт, м
CELL = 4.                                            # газрын цэгийн тор, м
FAR = np.array([25, 45, 80, 140, 240, 400, 650, 1000.])      # газрын гадарга нар хаах эсэхийг шалгах зай, м
ROADSIDE, TILT = (5., 14.), .15                      # хогийн цэг: гудамжны тэнхлэгээс зай, м; газрын зөвшөөрөх хазайлт
SOURCE = {"trunk": 0., "primary": 0., "secondary": -3., "tertiary": -6.}      # чимээний эх түвшин: урсгал 2 дахин цөөрөх тутам 3 дБА бага

OPTIONS = [("join", 0., "хүрээлэнг зааглах шинэ гудамжийг явган зам болгож нэгтгэх зай, м (0 = нэгтгэхгүй)"),
           ("parking", -1., "хашаан дахь ил зогсоол, м²/хүн (-1 = норм, 0 = бүгд газар доор)"),
           ("sport", -1., "тусдаа спортын талбай, м²/хүн (-1 = норм, 0 = сургуулийн талбайг хамтран ашиглана)"),
           ("relief", False, "нарны хугацааг багасгах зөвшөөрөл авсан гэж үзэх"),
           ("waste-wall", 0., "хогийн цэгээс барилгын хана хүртэлх зай, м (0 = норм)"),
           ("pickup", 0., "хог ачих завсар, хоног (0 = хувилбаруудаас сонгоно)"),
           ("bin", 0., "савны багтаамж, м³ (0 = хувилбаруудаас сонгоно)"),
           ("noise", 0., "төв гудамжны тэнхлэгээс 7.5 м дэх хэмжсэн түвшин, дБА (0 = гурван таамгаар)")]


def nth(n):
    """[2, 3] → [0, 1, 0, 1, 2]"""
    return np.arange(n.sum()) - np.repeat(np.cumsum(n) - n, n)


# ── Нар, сүүдэр ──
def sun(day, cut):
    """«сар-өдөр»-ийн нарны өндөр, азимут (рад) STEP минут тутам, алхам (цаг). cut — мандсаны дараа, жаргахын өмнө тооцохгүй хугацаа, цаг"""
    g = 2 * math.pi * (datetime.date(2025, *map(int, day.split("-"))).timetuple().tm_yday - .5) / 365
    decl = (.006918 - .399912 * math.cos(g) + .070257 * math.sin(g) - .006758 * math.cos(2 * g) + .000907 * math.sin(2 * g)
            - .002697 * math.cos(3 * g) + .00148 * math.sin(3 * g))                    # Спенсерийн томьёо
    lat = math.radians(LAT); half = math.degrees(math.acos(-math.tan(lat) * math.tan(decl))) / 15 - cut
    n = round(120 * half / STEP); dt = 2 * half / n
    H = np.radians(15 * ((np.arange(n) + .5) * dt - half))                            # үд = 0
    alt = np.arcsin(math.sin(lat) * math.sin(decl) + math.cos(lat) * math.cos(decl) * np.cos(H))
    return alt, math.pi + np.arctan2(np.sin(H), np.cos(H) * math.sin(lat) - math.tan(decl) * math.cos(lat)), dt


def rings(geoms):
    """Полигоны гадна ирмэгүүд, цагийн зүүний эсрэг. → эхлэл, төгсгөл, хэддүгээр полигон"""
    parts, own = sh.get_parts(np.asarray(geoms, object), return_index=True)
    c, i = sh.get_coordinates(sh.get_exterior_ring(sh.orient_polygons(sh.simplify(sh.force_2d(parts), .3))), return_index=True)
    ok = i[1:] == i[:-1]
    return c[:-1][ok], c[1:][ok], own[i[:-1][ok]]


def facade(geoms):
    """FLAT м тутмын фасадын цэг. → цэг, гадагш нормаль, хэддүгээр барилга, ногдох урт"""
    p, q, own = rings(geoms); L = np.linalg.norm(q - p, axis=1); ok = L > 1; p, q, own, L = p[ok], q[ok], own[ok], L[ok]
    n = np.maximum(1, np.round(L / FLAT)).astype(int); e = np.repeat(np.arange(len(p)), n); d = (q - p) / L[:, None]
    return p[e] + (q - p)[e] * ((nth(n) + .5) / n[e])[:, None], np.c_[d[:, 1], -d[:, 0]][e], own[e], (L / n)[e]


def today(b):
    """Одоогийн барилга → полигон, дээврийн түвшин"""
    low = FLOOR_M * b.floors.to_numpy(); h = np.where(b.h_dsm >= .6 * low, b.h_dsm, low)      # гадаргын загварт илт намхан гарсан бол давхраар нь
    return b.geometry.to_numpy(), elev(sh.get_coordinates(sh.centroid(b.geometry.to_numpy()))) + h


class City:
    """Нар, чимээг халхлах барилгууд, дээврийн түвшинтэй."""

    def __init__(self, *groups):
        self.geoms, self.roof = sh.force_2d(np.concatenate([g for g, _ in groups])), np.concatenate([np.asarray(r, float) for _, r in groups])
        self.p, self.q, self.own = rings(self.geoms); self.tree = sh.STRtree(self.geoms)

    def lit(self, P, z, N, S, roof=None, tally=None):
        """[алхам, цэг] — нартай эсэх. N — фасадын нормаль (газрын цэгт None). Цацраг барилгад орох ирмэг дээрээ хамгийн нам тул түүнийг дээвэртэй
        харьцуулна. tally өгвөл барилга бүрийн сүүдэрлэсэн (алхам, цэг)-ийн тоог нэмнэ."""
        roof, d0, out = (self.roof if roof is None else roof)[self.own], self.q - self.p, np.zeros((len(S[0]), len(P)), bool)
        for k, (alt, az) in enumerate(zip(*S[:2])):
            u = np.array([math.sin(az), math.cos(az)]); v = np.array([u[1], -u[0]])
            i = np.arange(len(P)) if N is None else np.flatnonzero(N @ u > 1e-6)
            s = P[i] @ v; o = np.argsort(s); i, s = i[o], s[o]
            s1, s2 = self.p @ v, self.q @ v; e = np.flatnonzero(s2 > s1 + 1e-9)        # цэг рүү харсан ирмэг
            lo = np.searchsorted(s, s1[e]); n = np.searchsorted(s, s2[e]) - lo; j = nth(n) + np.repeat(lo, n); e = np.repeat(e, n)
            d = (self.p[e] + d0[e] * ((s[j] - s1[e]) / (s2[e] - s1[e]))[:, None] - P[i[j]]) @ u
            hit = (d > .05) & (z[i[j]] + d * math.tan(alt) < roof[e])
            ok = np.ones(len(i), bool); ok[j[hit]] = False; out[k, i] = ok
            if tally is not None: np.add.at(tally, self.own[e[hit]], 1)
        return out

    def touch(self, P, N):
        """Хөрш барилгад залгасан ханан дээрх цэг"""
        out = np.zeros(len(P), bool); out[self.tree.query(sh.points(P + .4 * N), predicate="intersects")[0]] = True
        return out

    def gap(self, geoms):
        """Хамгийн ойрын барилгын хана хүртэлх зай, м (барилгатай давхцвал 0)"""
        return self.tree.query_nearest(geoms, return_distance=True, all_matches=False)[1]


def hill(xy, z, S):
    """Газрын гадаргад нар халхлагдсан эсэх [алхам, цэг]"""
    out = np.zeros((len(S[0]), len(xy)), bool)
    for k, (alt, az) in enumerate(zip(*S[:2])):
        at = elev((xy[:, None] + FAR[:, None] * [math.sin(az), math.cos(az)]).reshape(-1, 2)).reshape(len(xy), -1)
        out[k] = np.nan_to_num((at - z[:, None]) / FAR, nan=-1).max(1) > math.tan(alt)
    return out


def runs(lit, dt):
    """→ нийт цаг, тасралтгүй хамгийн урт, нэг завсарлагатай хоёр хэсгийн нийлбэр"""
    cur = prev = best = two = np.zeros(lit.shape[1])
    for s in lit:
        prev = np.where(~s & (cur > 0), cur, prev); cur = np.where(s, cur + 1, 0)
        best, two = np.maximum(best, cur), np.maximum(two, cur + prev)
    return lit.sum(0) * dt, best * dt, two * dt


def axis(geoms):
    """Барилгын төв, тууш тэнхлэг, урт, өргөн"""
    c = sh.get_coordinates(sh.get_exterior_ring(sh.oriented_envelope(np.asarray(geoms, object)))).reshape(-1, 5, 2)
    a, b = c[:, 1] - c[:, 0], c[:, 2] - c[:, 1]; la, lb = np.linalg.norm(a, axis=1), np.linalg.norm(b, axis=1); L = np.maximum(la, lb)
    return c[:, :4].mean(1), np.where((la > lb)[:, None], a, b) / L[:, None], L, np.minimum(la, lb)


def grid(geoms, step):
    """Полигонууд доторх торын цэг. → цэг, хэддүгээр полигон"""
    g = np.asarray(geoms, object); x0, y0, x1, y1 = sh.total_bounds(g)
    X, Y = np.meshgrid(np.arange(x0 + step / 2, x1, step), np.arange(y0 + step / 2, y1, step)); xy = np.c_[X.ravel(), Y.ravel()]
    i, j = sh.STRtree(sh.points(xy)).query(g, predicate="contains")
    return xy[j], i


class Homes:
    """Айл бүр: барилга × давхар × FLAT м өргөн хэсэг, хоёр талдаа цонхтой; аль нэг талын цонх нормд хүрвэл нартай."""

    def __init__(self, plan, city):
        b = plan.bld; self.at = np.flatnonzero(b.role == "res"); r = self.res = b.iloc[self.at].reset_index(drop=True); self.city = city
        self.P, self.N, own, self.w = facade(r.geometry); mid, ax, L, _ = axis(r.geometry); self.top = nf = (r.floors - r.com).to_numpy(int)
        ns = np.maximum(1, np.round(L / FLAT)).astype(int); per = ns * nf; self.bld = np.repeat(np.arange(len(r)), per)
        self.level, self.hh = nth(per) // ns[self.bld], (r.hh.to_numpy() / per)[self.bld]
        col = np.clip(((((self.P - mid[own]) * ax[own]).sum(1) / L[own] + .5) * ns[own]).astype(int), 0, ns[own] - 1)
        i = self.i = np.repeat(np.arange(len(own)), nf[own]); f = nth(nf[own]); self.own = own             # цонх бүр: фасадын цэг, давхар, айл
        self.flat = (np.cumsum(per) - per)[own[i]] + f * ns[own[i]] + col[i]; self.z = (r.z + FLOOR_M * r.com + SILL).to_numpy()[own[i]] + FLOOR_M * f
        self.blind = city.touch(self.P, self.N); self.low = self.level == 0

    def test(self, S, need, extra=None, total=False, m=None, roof=None, tally=None, alone=False):
        """Айл бүр need цаг нартай эсэх, илүү нартай талынх нь цаг. extra — нэг завсарлага зөвшөөрөх бол нэмэх цаг; total — нийлбэр цагаар; m — зөвхөн эдгээр цонх;
        alone — эргэн тойрон барилгагүй байсан бол"""
        m = np.arange(len(self.i)) if m is None else m; i = self.i[m]
        if alone: lit = ((self.N @ [np.sin(S[1]), np.cos(S[1])]).T > 1e-6)[:, i]
        else: lit = self.city.lit(self.P[i], self.z[m], self.N[i], S, roof, tally) & ~hill(self.res[["x", "y"]].to_numpy(), self.res.z.to_numpy() + SILL, S)[:, self.own[i]]
        whole, best, two = runs(lit & ~self.blind[i], S[2]); h = whole if total else best
        good = (h >= need) | (two >= (np.inf if extra is None or total else need + extra))
        ok, hours = np.zeros(len(self.bld), bool), np.zeros(len(self.bld)); np.logical_or.at(ok, self.flat[m], good); np.maximum.at(hours, self.flat[m], h)
        return ok, hours

    def count(self, bad):
        """Айлын тэмдэг → барилга бүрийн өрх"""
        return np.bincount(self.bld, self.hh * bad, len(self.res))

    def fixes(self, plan, S, need, extra, ok):
        """Нар хүрэлцэхгүй айлыг цөөлөх хувилбарууд: [нэр, өөрчлөх барилга, алдах өрх, нар хүрэлцэхгүй үлдэх өрх, барилга]"""
        b, m, tally = plan.bld, np.flatnonzero(~ok[self.flat]), np.zeros(len(self.city.geoms), int); self.test(S, need, extra, m=m, tally=tally)
        block, dark = tally[:len(b)] >= 60 / STEP, self.count(~ok); every = (b.fp > 0).to_numpy()
        rows = [["Төлөвлөснөөр", 0, 0., dark.sum(), int((dark > 0).sum())], ["Нар хүрэлцэхгүй хэсгийг үйлчилгээ, нийтийн өрөө болгох", int((dark > 0).sum()), dark.sum(), 0., 0]]
        for name, who, k in (("Сүүдэрлэж буй барилгыг 1 давхраар намсгах", block, 1), ("Сүүдэрлэж буй барилгыг 2 давхраар намсгах", block, 2), ("Бүх барилгыг 1 давхраар намсгах", every, 1)):
            down = np.where(who, np.minimum(k, b.floors - 1), 0); roof = self.city.roof.copy(); roof[:len(b)] -= FLOOR_M * down
            left = ~(ok | self.test(S, need, extra, m=m, roof=roof)[0]); gone = self.level >= (self.top - down[self.at])[self.bld]; still = self.count(left & ~gone)
            rows.append([name, int((down > 0).sum()), self.count(gone).sum(), still.sum(), int((still > 1e-6).sum())])
        return rows


def classrooms(plan, city, S):
    """Сургууль, цэцэрлэгийн доод давхар: илүү нартай тууш талынхаа талаас доошгүй хэсэгт тасралтгүй хэдэн цаг нартай вэ (бүлэг, бага ангийн өрөөг тэнд байрлуулна)"""
    b = plan.bld[plan.bld.role != "res"].reset_index(drop=True); P, N, own, _ = facade(b.geometry); ax = axis(b.geometry)[1]
    side = N[:, 0] * ax[own, 1] - N[:, 1] * ax[own, 0]; z = (b.z + SILL).to_numpy()
    best = runs(city.lit(P, z[own], N, S) & ~hill(b[["x", "y"]].to_numpy(), z, S)[:, own], S[2])[1]
    return b, np.array([max(np.median(best[(own == k) & (d * side > .7)]) for d in (-1, 1)) for k in range(len(b))])


def neighbours(plan, city, before, S):
    """Үлдэх айл өрхийн барилга: хамгийн нартай цонхны тасралтгүй цаг, төлөвлөлтөөс өмнө ба дараа"""
    k = plan.kept[plan.kept.hh > 0].reset_index(drop=True); P, N, own, _ = facade(k.geometry); z = elev(sh.get_coordinates(sh.centroid(k.geometry.to_numpy())))[own] + SILL; out = []
    for c in (before, city):
        h = np.zeros(len(k)); np.maximum.at(h, own, runs(c.lit(P, z, N, S) & ~c.touch(P, N), S[2])[1]); out.append(h)
    return k, *out


def sunlight(plan, R, city, before, relief):
    M, hr = lim("gr.sun_method")["dates"], lim("gr.sun_high_rise"); day = lambda k: sun(k, lim("gr.sun_edge_h")); feb, mar = day(M["housing_south_of_48"]), day(M["half_year_shade"][0])
    minus, need = lim("gr.sun_reduction")["reduction_h"], lim("gr.sun_housing_h"); extra = hr["extra_h"] if plan.bld.floors.max() >= hr["floors_min"] else None
    H = Homes(plan, city); n = H.hh.sum(); base = need - minus * relief; north = next(r for r in lim("gr.sun_hours")["rows"] if r["lat_min_deg"] == 48)["hours_min"]
    whole = lim("gr.sun_housing_h_plan"); R.H = H
    tests = [(f"БНбД 23-04-07, 3.6: 2-р сарын 22-нд тасралтгүй {fmt(need)} цаг", feb, need, False), (f"Мөн, {fmt(minus)} цагаар багасгасан (зөвшөөрөлтэй бол)", feb, need - minus, False),
             (f"48°-аас хойших бүсийнхээр: 3-р сарын 22-нд тасралтгүй {fmt(north)} цаг", mar, north, False), (f"БНбД 30-01-04, 9.19: 3-р сарын 22-нд нийлбэр {fmt(whole)} цаг", mar, whole, True),
             (f"БНбД 30-01-04, 9.19-ийг 2-р сарын 22-нд хэрэглэвэл: нийлбэр {fmt(whole)} цаг", feb, whole, True)]
    got = [H.test(S, h, extra, total) for _, S, h, total in tests]; dark = [H.count(~ok) for ok, _ in got]
    R.table("sun_rules", "Нарны тусгал: заалт бүрээр хүрэлцэхгүй айл", ["Заалт, шалгах өдөр", "Өрх", "Нийт өрхийн %", "Барилга"], [[t[0], d.sum(), d.sum() / n * 100, int((d > 0).sum())] for t, d in zip(tests, dark)])
    ok, hours = got[1 if relief else 0]; bad = dark[1 if relief else 0]; can = H.test(feb, base, extra, alone=True)[0]; turn = H.count(~ok & ~can)
    low = np.full(len(H.res), np.inf); np.minimum.at(low, H.bld[H.low], hours[H.low]); R.fix = H.fixes(plan, feb, base, extra, ok)
    R.table("sun_fix", "Нар хүрэлцэхгүй айлыг цөөлөх хувилбарууд", ["Хувилбар", "Өөрчлөх барилга", "Алдах өрх", "Нар хүрэлцэхгүй үлдэх өрх", "Барилга"], R.fix)
    R.kpi("sun_bad", "Нар хүрэлцэхгүй айл", bad.sum(), "өрх", f"нийт өрхийн {fmt(bad.sum() / n * 100)} %, {int((bad > 0).sum())} барилгад; {fmt(turn.sum())} нь эргэн тойрон барилгагүй байсан ч хүрэлцэхгүй (булан, хойд тал)")
    note = ("нэг завсарлагатай бол нийлбэр " + fmt(base + extra) + " цаг; " if extra else "") + "хоёр талдаа цонхтой айлын аль нэг тал"
    R.check(f"Нарны тусгал тасралтгүй {fmt(base)} цагт хүрэхгүй айл", bad.sum(), "<=", "gr.sun_reduction" if relief else "gr.sun_housing_h", limit=0, unit="өрх", where=H.res.id[bad > 0], total=len(H.res), note=note)
    R.check(f"Нарны нийлбэр {fmt(whole)} цагт хүрэхгүй айл, 3-р сарын 22-нд", dark[3].sum(), "<=", "gr.sun_housing_h_plan", limit=0, unit="өрх", where=H.res.id[dark[3] > 0], total=len(H.res), note="заалт өдрийг нэрлээгүй: хаврын эхний өдрөөр авав")
    b, h = classrooms(plan, city, feb); short = b.id[h < lim("gr.sun_school_h")]
    R.check("Сургууль, цэцэрлэгийн үндсэн өрөөний тасралтгүй нар, хамгийн бага", h.min(), ">=", "gr.sun_school_h", where=short, total=len(b), note="илүү нартай тууш талын доод давхрын дунд утга")
    k, was, now = neighbours(plan, city, before, feb); lost = (was >= need) & (now < need)
    R.check("Шинэ барилгын сүүдрээр нар нь нормоос доош орох үлдэх айлын барилга", int(lost.sum()), "<=", "gr.sun_neighbour", limit=0, unit="барилга", where=k.bid[lost].astype(str), total=len(k), note=f"одоо {fmt(need)} цагаас доош {int((was < need).sum())} барилга бий")
    R.kpi("sun_neighbour", "Нар нь нормоос доош орох үлдэх айлын барилга", int(lost.sum()), "ш", f"{fmt(float(k.hh[lost].sum()))} өрх")
    R.assume("flat", "Нэг айлын фасадын өргөн, хоёр талдаа цонхтой", FLAT, "м", "сууцны дотоод төлөвлөлт байхгүй; зөвхөн нэг талдаа цонхтой айл төлөвлөвөл хойд талынх нь нормд хүрэхгүй"); R.assume("sill", "Цонхны төв, давхрын шалнаас", SILL, "м", "ажлын зургаар нягтална")
    if relief: R.ask(f"Нарны хугацааг {fmt(minus)} цагаар багасгахыг зөвшөөрөх үү?", "эрүүл ахуйн байгууллага, экспертиз", "БНбД 23-04-07, 3.6-ийн Тайлбар 2: хот байгуулалтын төвөгтэй нөхцөлд зөвшөөрнө")
    R.ask(f"Нарны аль заалтаар экспертиз хийх вэ: БНбД 23-04-07 (тасралтгүй {fmt(need)} цаг, {fmt(dark[0].sum())} өрх хүрэхгүй) уу, БНбД 30-01-04-ийн 9.19 (нийлбэр {fmt(whole)} цаг, {fmt(dark[3].sum())} өрх) уу?", "барилгын экспертиз", "хоёр норм хоёулаа хүчинтэй, шаардлага нь зөрнө")
    R.layer("sun", gpd.GeoDataFrame({"bld": np.r_[H.res.id, b.id], "hours": np.r_[low, h], "bad": np.r_[bad, np.zeros(len(b))], "ok": np.r_[bad < 1e-6, h >= lim("gr.sun_school_h")]}, geometry=np.r_[H.res.representative_point().to_numpy(), b.representative_point().to_numpy()], crs=CRS))
    R.say(f"{fmt(n)} шинэ айлын {fmt(bad.sum())} нь ({fmt(bad.sum() / n * 100)} %) 2-р сарын 22-нд нормын {fmt(base)} цаг тасралтгүй нар авахгүй; эдгээр нь {int((bad > 0).sum())} барилгад, ихэвчлэн {'буланд' if turn.sum() > bad.sum() / 2 else 'өмнөд барилгын сүүдэрт'} байна.")
    return feb, mar, bad


# ── Газрын хуваарилалт, хог, хашаа ──
def carve(space, seed, need):
    """space дотроос seed-ийг тойрсон need м² талбай"""
    lo, hi = 0., 250.
    if space.area <= need: return space
    for _ in range(22):
        r = (lo + hi) / 2; lo, hi = (lo, r) if space.intersection(seed.buffer(r)).area > need else (r, hi)
    return space.intersection(seed.buffer(hi))


def doors(plan, res):
    """Орц: барилгын уртын DOOR м тутамд нэг, гудамж руу харсан тууш талд. → цэг, хэддүгээр барилга"""
    mid, ax, L, W = axis(res.geometry); n = np.maximum(1, np.round(L / DOOR)).astype(int); b = np.repeat(np.arange(len(res)), n)
    at = mid[b] + ax[b] * (((nth(n) + .5) / n[b] - .5) * L[b])[:, None]; out = np.c_[ax[:, 1], -ax[:, 0]][b] * (W[b] / 2 + 1)[:, None]
    two = np.stack([at + out, at - out]); d = plan.net.nearest(two.reshape(-1, 2))[1].reshape(2, -1)
    return two[d.argmin(0), np.arange(len(b))], b


def footpaths(city, D, reach):
    """Орцнуудыг тойрсон CELL м торон дээрх явган зам: барилгыг тойрно. → нүдний цэг, граф, орц бүрийн нүд"""
    x0, y0, x1, y1 = *(D.min(0) - reach), *(D.max(0) + reach); nx, ny = int((x1 - x0) / CELL) + 1, int((y1 - y0) / CELL) + 1
    X, Y = np.meshgrid(x0 + CELL * np.arange(nx), y0 + CELL * np.arange(ny)); C = np.c_[X.ravel(), Y.ravel()]; free = np.ones(len(C), bool)
    free[city.tree.query(sh.points(C), predicate="intersects")[0]] = False; id_ = np.arange(len(C)).reshape(ny, nx); e = []
    for a, b, d in ((id_[:, :-1], id_[:, 1:], 1), (id_[:-1], id_[1:], 1), (id_[:-1, :-1], id_[1:, 1:], 2 ** .5), (id_[:-1, 1:], id_[1:, :-1], 2 ** .5)):
        ok = free[a] & free[b]; e.append(np.c_[a[ok], b[ok], np.full(ok.sum(), d * CELL)])
    a, b, d = np.concatenate(e).T; a, b = a.astype(int), b.astype(int); f = np.flatnonzero(free)
    return C, free, csr_matrix((np.r_[d, d], (np.r_[a, b], np.r_[b, a])), shape=(len(C),) * 2), f[cKDTree(C[f]).query(D)[1]]


def collect(plan, city, land, D, people, wall, away, reach, tries, avoid):
    """Хогийн цэгийн байр: гудамжны дэргэдэх, төлөвлөх талбайн, цэцэрлэгт хүрээлэн, сургууль, цэцэрлэгийн хашаанаас бусад тэгшхэн сул газар. Барилгаас wall м (tries — туршиж
    үзэх бусад зай), цэцэрлэгээс away м-ээс хол; орц бүрээс reach м-ийн дотор. → {зай: (цэг, орц бүрийн цэг, явах зай)}"""
    C, free, g, at = footpaths(city, D, reach); axes = np.r_[plan.streets.geometry.to_numpy(), plan.roads.geometry[plan.roads.cls != "walk"].to_numpy()]
    near, road = city.gap(sh.points(C)), sh.STRtree(axes).query_nearest(sh.points(C), return_distance=True, all_matches=False)[1]
    kids = sh.union_all(plan.bld.geometry[plan.bld.role == "kinder"].to_numpy()); shut = sh.union_all(np.r_[land.geometry[land.role.isin(["park", "kinder", "yard"])].to_numpy(), avoid])
    ok = free & (near >= min(wall, *tries)) & (road >= ROADSIDE[0]) & (road <= ROADSIDE[1]); k = np.flatnonzero(ok); p = sh.points(C[k])
    tilt = np.hypot(elev(C[k] + [CELL, 0]) - elev(C[k] - [CELL, 0]), elev(C[k] + [0, CELL]) - elev(C[k] - [0, CELL])) / (2 * CELL)
    k = k[sh.contains(sh.union_all(plan.zones.geometry.to_numpy()), p) & ~sh.intersects(plan.flood, p) & ~sh.intersects(shut, p) & (sh.distance(p, kids) >= away) & (tilt <= TILT)]
    k = k[np.lexsort((-near[k], *np.floor(C[k] / 12).T))]; k = k[np.unique(np.floor(C[k] / 12), axis=0, return_index=True)[1]]                            # 12 м нүд бүрээс барилгаас хамгийн хол нэг цэг
    far = np.vstack([dijkstra(g, indices=k[i:i + 128], limit=reach)[:, at] for i in range(0, len(k), 128)]).T; out = {}
    for d in (wall, *tries):
        M = np.where(near[k] >= d, far, np.inf); H = np.isfinite(M); left, got = H.any(1), []
        while left.any():
            got.append(int((H[left] * np.maximum(people[left, None], 1e-3)).sum(0).argmax()))      # хүнгүй (үйлчилгээний) барилгын орц ч цэгтэй байна
            left &= ~H[:, got[-1]]
        for j in list(got):                                                            # хожим илүүдсэн цэгийг хасна
            if (H[:, [x for x in got if x != j]].any(1) == H.any(1)).all(): got.remove(j)
        w = M[:, got]; out[d] = (C[k[got]], np.where(np.isfinite(w.min(1)), w.argmin(1), -1), w.min(1))
    return out


def sunniest(room, want, xy, hours):
    """room доторх want м² талбайн байр: наранд хамгийн удаан, овор нь дугуй шиг. → полигон"""
    parts = [q for q in sh.get_parts(room) if q.area > 20]; big = [q for q in parts if q.area >= want] or sorted(parts, key=lambda q: -q.area)[:1]; best = None
    for q in big:
        p = xy[m := sh.contains_xy(q, xy)]; n = max(1, round(min(want, q.area) / CELL ** 2))
        if len(p) < n: p, h = np.array([q.representative_point().coords[0]]), np.zeros(1); n = 1
        else: h = hours[m]
        d, j = cKDTree(p).query(p, k=n); d, j = d.reshape(len(p), n), j.reshape(len(p), n)
        s = h[j].mean(1) - d[:, -1] / math.sqrt(want / math.pi); t = int(s.argmax())
        if best is None or s[t] > best[0]: best = (s[t], q, p[t])
    return carve(best[1], sh.Point(best[2]), want) if best else None


def yards(plan, city, land, xy, own, hours, need, sites):
    """Орон сууцны талбай бүрийн хашаа, тоглоомын талбай; хашаанд багтаагүйг ойрын хүрээлэнд нэмнэ. → хашааны хүснэгт, тоглоомын талбайнууд"""
    res = plan.bld[plan.bld.role == "res"]; pop = res.groupby("lot")["pop"].sum(); home = res.dissolve("lot").geometry
    court = land[land.role == "court"]; public = land.index[land.role.isin(["park", "pocket"])]; play, rows, later = [], [], {}
    bins = sh.buffer(sh.points(sites), need["bin"]); at = sh.points(xy)

    def room(space):
        walls = city.geoms[city.tree.query(space, predicate="dwithin", distance=need["play_m"])]
        return space.difference(sh.union_all(np.r_[sh.buffer(walls, need["play_m"]), bins[sh.intersects(bins, space)]]))
    for lot, n in pop.items():
        if n <= 0: continue                                                          # үйлчилгээний талбай: оршин суугчгүй
        mine = court.index[court.lot == lot]; space = sh.union_all(court.geometry[mine].to_numpy()) if len(mine) else sh.Point()
        want = 1.02 * need["play"] * n; m = np.isin(own, mine); q = sunniest(room(space), want, xy[m], hours[m]) if len(mine) else None
        if q is not None and (not (s := sh.contains_xy(q, xy)).any() or hours[s].mean() < need["sun"]): q = None      # хашаанд нар хүрэлцэхгүй бол цэцэрлэгт
        got = q.area if q is not None else 0.
        if q is not None: play.append({"lot": lot, "where": "хашаанд", "m2": got, "geometry": q})
        if want - got > 1:
            i = public[int(np.argmin(sh.distance(land.geometry[public].to_numpy(), home[lot])))]; later[i] = later.get(i, 0) + want - got
        rows.append({"lot": lot, "pop": n, "court": space.area, "m2": space.area / n, "need": need["yard"], "play": got / n, "ok": bool(space.area >= need["yard"] * n and got >= want - 1),
                     "geometry": space if len(mine) else home[lot].centroid})
    for i, want in list(later.items()):                                                  # ойрын хүрээлэнд багтаагүйг дараагийн ойрынд
        order = sorted(public, key=lambda k: land.geometry[k].distance(land.geometry[i])); cap = lambda k: .5 * room(land.geometry[k]).area
        later[i] = 0
        for k in order[:12]:
            take = min(want, max(0., cap(k) - later.get(k, 0))); later[k] = later.get(k, 0) + take; want -= take
            if want < 1: break
    for i, want in later.items():
        if want < 1: continue
        m = own == i; q = sunniest(room(land.geometry[i]), min(want, .5 * land.geometry[i].area), xy[m], hours[m])
        if q is not None: play.append({"lot": -1, "where": "цэцэрлэгт хүрээлэнд", "m2": q.area, "geometry": q})
    return gpd.GeoDataFrame(rows, geometry="geometry", crs=CRS), gpd.GeoDataFrame(play, geometry="geometry", crs=CRS)


def land(plan):
    """Ногоон газрын хуваарилалт: цэцэрлэг бүрийн эдэлбэр газрыг (нормын м²/хүүхэд) ойрын хүрээлэн, хашаанаас гаргаж «kinder» болгоно."""
    g = plan.green[["role", "lot", "geometry"]].copy(); add, rows = [], lim("so.kinder_plot")["rows"]
    for k in plan.bld[plan.bld.role == "kinder"].itertuples():
        left = next((r["m2_per_place"] for r in rows if k.seats <= r["places_max"]), rows[-1]["m2_per_place"]) * k.seats - k.fp; mine = g.index[(g.lot == k.lot) & g.role.isin(["park", "court", "pocket"])]
        for i in sorted(mine, key=lambda i: g.geometry[i].distance(k.geometry)):
            take = carve(g.geometry[i], k.geometry, left); left -= take.area; add.append({"role": "kinder", "lot": k.lot, "geometry": take}); g.loc[i, "geometry"] = g.geometry[i].difference(take)
            if left < 1: break
    g = gpd.GeoDataFrame([*g.to_dict("records"), *add], geometry="geometry", crs=CRS); g["area"] = g.area
    return g[g.area > 1].reset_index(drop=True)


def gardens(plan, L, join):
    """Залгаа (эсвэл join м хүртэл зайтай, одоогийн замаар таслагдаагүй) хүрээлэн, жижиг цэцэрлэгүүдийг нэг ногоон газар гэж үзнэ. → полигон, бүлэг, бүлгийн талбай"""
    a = L.geometry[L.role.isin(["park", "pocket"])].to_numpy(); i, j = sh.STRtree(a).query(a, predicate="dwithin", distance=max(join, 1.5)); road = sh.STRtree(plan.roads.geometry[plan.roads.cls != "walk"].to_numpy())
    link = sh.shortest_line(a[i], a[j]); ok = np.ones(len(i), bool); ok[road.query(link, predicate="intersects")[0]] = False
    lab = connected_components(csr_matrix((np.ones(ok.sum()), (i[ok], j[ok])), shape=(len(a),) * 2), directed=False)[1]
    return a, lab, np.bincount(lab, sh.area(a))


def reach(plan, res, G, least):
    """least м²-ээс том ногоон газар хүртэл барилга бүрээс явган замаар, м (байхгүй бол inf)"""
    a, lab, area = G; big = np.flatnonzero(area >= least); node, hook = plan.walk.hook(res.geometry)[:2]
    if not len(big): return np.full(len(res), np.inf), 0
    near = np.unique(sh.STRtree(sh.points(plan.walk.xy)).query(a[np.isin(lab, big)], predicate="dwithin", distance=12.)[1])
    return plan.walk.dist(near)[node] + (hook if np.ndim(hook) and np.asarray(hook).dtype != object else sh.length(hook)), len(big)


def stations(plan, run, gap=12.):
    """Цахилгааны агентын байрлуулсан дэд станцын орчим: хогийн цэг тавихгүй газар"""
    d = latest(run, plan.key, "power") if run else None; f = d and d["_file"].with_suffix(".geojson")
    if not (f and f.exists()): return np.zeros(0, object)
    g = gpd.read_file(f); return sh.buffer(g[g.k == "substation"].to_crs(CRS).geometry.to_numpy(), gap)


# ── Дуу шуугиан ──
def loud(plan, city, far=250.):
    """Фасадын цэг бүрд гол замаас ирэх чимээ, эх түвшинтэй харьцуулахад, дБА: 15·lg(r / 7.5)-аар сулрана (БНбД 23-05-10, 7.7), барилгад халхлагдсан цэгийг тооцохгүй"""
    P, N, own, w = facade(plan.bld.geometry); r = plan.roads[plan.roads.hw.isin(SOURCE)]; out = np.full(len(P), -99.)
    if not len(r): return own, w, out
    q, k = sh.get_coordinates(sh.segmentize(r.geometry.to_numpy(), 15.), return_index=True); src = r.hw.map(SOURCE).to_numpy()[k]; near = cKDTree(q).query_ball_point(P, far)
    i = np.repeat(np.arange(len(P)), [len(x) for x in near]); j = np.concatenate([np.asarray(x, int) for x in near]) if len(i) else np.zeros(0, int); d = q[j] - P[i]; ok = (d * N[i]).sum(1) > .1; i, j, d = i[ok], j[ok], np.linalg.norm(d[ok], axis=1)
    level = src[j] - 15 * np.log10(np.maximum(d, 7.5) / 7.5); o = np.lexsort((-level, i)); i, j, level = i[o], j[o], level[o]; free = np.ones(len(i), bool)
    free[city.tree.query(sh.linestrings(np.stack([P[i] + .5 * N[i], q[j]], 1)), predicate="intersects")[0]] = False; np.maximum.at(out, i[free], level[free])
    return own, w, out


# ── Мод ──
def street_trees(plan, city, gap, wall):
    """Шинэ гудамжны хоёр талд gap м тутам; барилгаас wall м, бусад гудамжны зорчих хэсгээс хол. → цэг"""
    s = plan.streets; axes = np.r_[s.geometry.to_numpy(), plan.roads.geometry[plan.roads.cls != "walk"].to_numpy()]; xy, half = [], []
    for g, w in zip(s.geometry, s.width):
        for side in (1, -1):
            line = sh.offset_curve(g, side * (w / 2 - 1.)); n = int(line.length // gap)
            if n: xy += [c for c in sh.get_coordinates(sh.line_interpolate_point(line, (np.arange(n) + .5) * gap))]; half += [w / 2 - 1.] * n
    xy, half = np.array(xy).reshape(-1, 2), np.array(half); p = sh.points(xy)
    return xy[(city.gap(p) >= wall) & (sh.STRtree(axes).query_nearest(p, return_distance=True, all_matches=False)[1] >= half - .3)]


def build(plan, run=None, join=0., parking=-1., sport=-1., relief=False, waste_wall=0., pickup=0., bin=0., noise=0.):
    R = Report(plan, "green", "Ногоон байгууламж, нар, чимээ, хог", {"join": join, "parking": parking, "sport": sport, "relief": relief, "waste-wall": waste_wall, "pickup": pickup, "bin": bin, "noise": noise})
    c = read("ctx_buildings"); c = c[~c.inside.astype(bool)]; out, kept = (c.geometry.to_numpy(), elev(sh.get_coordinates(sh.centroid(c.geometry.to_numpy()))) + c.h.to_numpy()), today(plan.kept)
    city, before = City((plan.bld.geometry.to_numpy(), plan.bld.z + plan.bld.h), kept, out), City(kept, today(plan.gone["b"]), out); feb, _, bad = sunlight(plan, R, city, before, relief)
    res = plan.bld[plan.bld.role == "res"].reset_index(drop=True); pop, hh = res["pop"].to_numpy(), res.hh.sum(); L = land(plan)
    # Газрын нар
    use = L[L.role.isin(["court", "park", "pocket", "yard", "kinder"])]; xy, i = grid(use.geometry, CELL); own = use.index.to_numpy()[i]; mid = sh.get_coordinates(use.representative_point().to_numpy())
    hours = runs(city.lit(xy, elev(xy) + .1, None, feb) & ~hill(mid, elev(mid) + .1, feb)[:, i], feb[2])[1]
    # Хог
    wd = {r["to"]: r for r in lim("gr.waste_dist")["rows"]}; wall = waste_wall or float(wd["house_wall"]["m_min"]); walk = float(wd["farthest_entrance"]["m_max"]); D, b = doors(plan, res); ppl = (pop / np.bincount(b))[b]
    W = collect(plan, city, L, D, ppl, wall, float(wd["kindergarten"]["m_min"]), walk, () if waste_wall else (15., 10.), stations(plan, run)); miss = {d: ppl[a < 0].sum() / ppl.sum() * 100 for d, (_, a, _) in W.items()}
    q, a, far = W[wall]; day, full = lim("gr.waste_day_m3"), lim("gr.waste_fill_max") / 100; sizes = [bin] if bin else [.75, 1.1]; every = [pickup] if pickup else [1., 2., float(lim("gr.waste_storage_days"))]; load = np.bincount(a[a >= 0], ppl[a >= 0], len(q))
    bins = lambda T, V: np.maximum(lim("gr.waste_sort_types")["min"], np.ceil(load * day * T / (V * full))).astype(int)
    R.table("bins", "Хогийн савны хувилбар", ["Ачих завсар, хоног", "Савны багтаамж, м³", "Сав нийт", "Нэг цэгт хамгийн олон сав", "Долоо хоногт ачих удаа"], [[T, V, int(bins(T, V).sum()), int(bins(T, V).max(initial=0)), 7 / T] for T in every for V in sizes]); T, V = pickup or 1., bin or 1.1; box = bins(T, V)
    R.table("waste", "Хогийн цэгийн зай", ["Барилгын хана хүртэл, м", "Цэг", f"{fmt(walk)} м-т хүрэхгүй хүн, %", "Орцноос хамгийн хол, м"], [[d, len(x), miss[d], float(np.where(np.isfinite(f), f, 0).max())] for d, (x, _, f) in W.items()])
    R.kpi("waste_sites", "Хогийн цэг", len(q), "ш", f"сууцны хананаас {fmt(wall)} м, {int(box.sum())} сав ({fmt(V)} м³, {fmt(T)} хоног тутам ачна)"); R.kpi("waste", "Хоногийн хог", plan.pop * lim("gr.waste_day_kg") / 1000, "т", f"{fmt(plan.pop * day)} м³")
    R.check(f"Хогийн цэг {fmt(walk)} м дотор байхгүй хүн", miss[wall], "<=", "gr.waste_walk_max", limit=0, unit="%", where=np.unique(res.id.to_numpy()[b[a < 0]]), total=len(res), note=f"сууцны хананаас {fmt(wall)} м зай барихад")
    # Хашаа, тоглоом
    A = {r["key"]: r["m2_per_person"] for r in lim("gr.yard_areas")["rows"]}; A["parking"] = A["parking"] if parking < 0 else parking; A["sport"] = A["sport"] if sport < 0 else sport; need = {"play": A["play"], "play_m": float(lim("gr.yard_play_dist")), "bin": float(wd["play_sport_rest"]["m_min"]), "yard": sum(A.values()), "sun": lim("gr.sun_playground")["rows"][0]["hours_min"]}
    Y, Q = yards(plan, city, L, xy, own, hours, need, q); Y["ok"] = Y.m2 >= need["yard"]; keep = [("Нормоор бүгд хашаанд", sum(A.values())), ("Ил зогсоолгүй (газар доор)", sum(A.values()) - A["parking"]), ("Ил зогсоолгүй, спортын талбайг сургуультай хамтран", sum(A.values()) - A["parking"] - A["sport"])]
    R.table("yards", "Хашааны талбайн хувилбар", ["Хувилбар", "Хэрэгцээ, м²/хүн", "Хүрэлцэхгүй хороолол", "Нийт хороолол"], [[t, v, int((Y.m2 < v).sum()), len(Y)] for t, v in keep]); R.kpi("yard", "Хашааны талбай, дундаж", Y.court.sum() / Y["pop"].sum(), "м²/хүн", f"норм нэг хүнд тоглоом, амралт, спорт, аж ахуй, зогсоолд нийт {fmt(need['yard'])} м²")
    R.check("Хашааны талбай, хамгийн бага", float(Y.m2.min()), ">=", "gr.yard_areas", limit=need["yard"], unit="м²/хүн", where=Y.lot[~Y.ok].astype(str), total=len(Y)); play = float(Q.m2.sum()) if len(Q) else 0.
    R.check("Хүүхдийн тоглоомын талбай", play / plan.pop, ">=", "gr.yard_play", unit="м²/хүн", note=f"барилгаас {fmt(need['play_m'])} м, хогийн цэгээс {fmt(need['bin'])} м зайтай; хашаанд {fmt(float(Q.m2[Q['where'] == 'хашаанд'].sum()) if len(Q) else 0)} м², үлдсэн нь цэцэрлэгт")
    lit = np.array([hours[sh.contains_xy(g, xy)].mean() if sh.contains_xy(g, xy).any() else 0. for g in Q.geometry]) if len(Q) else np.zeros(0); least = lim("gr.sun_playground")["rows"][0]["hours_min"]
    R.check("Нар хүрэлцэхгүй тоглоомын талбай", int((lit < least).sum()), "<=", "gr.sun_playground", limit=0, unit="ш", where=np.arange(1, len(Q) + 1)[lit < least], total=len(Q), note=f"2-р сарын 22-нд тасралтгүй {fmt(least)} цаг")
    # Ногоон баланс
    S = L.groupby("role").area.sum(); s = lambda *r: float(sum(S.get(x, 0.) for x in r)); hard = plan.pop * (A["service"] + A["parking"] + A["sport"]); soft = max(0., s("court", "park", "pocket") - hard); ha = plan.zones.area.sum(); planted = s("court", "park", "pocket", "corridor", "slope") - hard
    R.table("balance", "Ногоон газрын баланс", ["Төрөл", "Талбай, га", "м²/хүн", "Амралтын ногоонд тооцсон"], [[n, s(r) / 1e4, s(r) / plan.pop, y] for r, n, y in (("park", "Цэцэрлэгт хүрээлэн", "тийм"), ("pocket", "Жижиг цэцэрлэг", "тийм"), ("court", "Хашаа", "хатуу талбайг хассан"), ("kinder", "Цэцэрлэгийн эдэлбэр газар", "үгүй"), ("yard", "Сургуулийн хашаа", "үгүй"), ("corridor", "Үерийн зурвас", "үгүй"), ("slope", "Хамгаалалтын налуу", "үгүй"))] + [["Спорт, аж ахуй, зогсоолын хатуу талбай", -hard / 1e4, -hard / plan.pop, "хассан"]])
    R.kpi("green", "Амралтын ногоон газар", soft / plan.pop, "м²/хүн", f"{fmt(soft / 1e4)} га; цэцэрлэгийн газар, спорт, зогсоол ороогүй"); R.check("Нэг хүнд ногдох ногоон газар", soft / plan.pop, ">=", "gr.green_district", unit="м²/хүн", note="уур амьсгалын IIА дэд бүсийн доод хэмжээ; ерөнхий 6 м²")
    R.check("Цэцэрлэгжүүлсэн газрын хувь", planted / ha * 100, ">=", "gr.green_share", unit="%", note=f"төлөвлөх {fmt(ha / 1e4)} га-д; үерийн зурвас, налуутай нь")
    # Хүртээмж
    big, rad = float(lim("gr.park_micro_ha")) * 1e4, float(lim("gr.park_micro_radius")); rows = []
    for x in sorted({0., 15., 25., join}):
        G = gardens(plan, L, x); d, n = reach(plan, res, G, big); e, m = reach(plan, res, G, 5000.); rows.append([x, G[2].max() / 1e4, n, pop[d <= rad].sum() / pop.sum() * 100, m, pop[e <= 300].sum() / pop.sum() * 100])
        if x == join: dist, near, count, small = d, e, n, rows[-1][5]
    R.table("parks", "Хүрээлэнг нэгтгэх хувилбар", ["Гудамжаар зааглагдсан хэсгийг нэгтгэх зай, м", "Хамгийн том хүрээлэн, га", "1 га-аас том хүрээлэн", "500 м дотор хүрэх хүн, %", "0.5 га-аас том", "300 м дотор хүрэх хүн, %"], rows); over = dist > rad
    R.check("1 га-аас том цэцэрлэгт хүрээлэн 500 м дотор байхгүй хүн", pop[over].sum() / pop.sum() * 100, "<=", "gr.park_micro_radius", limit=0, unit="%", where=res.id[over], total=len(res), note=f"{count} хүрээлэн хангана; явган замаар хэмжсэн")
    # Чимээ
    fo, fw, lv = loud(plan, city); guess = [noise] if noise else [70., 74., 78.]; base = guess[len(guess) // 2]; role = plan.bld.role.to_numpy(); hb = plan.bld.hh.to_numpy() * (role == "res"); total = np.bincount(fo, fw, len(plan.bld)); limit = float(lim("gr.noise_day")); top = np.full(len(plan.bld), -99.); np.maximum.at(top, fo, lv)
    over = lambda x, l: hb * np.bincount(fo, fw * (lv + x > l), len(plan.bld)) / total
    R.table("noise", "Гол замын чимээ, фасадад", ["Замын тэнхлэгээс 7.5 м дэх түвшин, дБА", f"{fmt(limit)} дБА-аас их фасадтай өрх", "65 дБА-аас их фасадтай өрх", "Хамгийн чимээтэй фасад, дБА", "Сургууль, цэцэрлэг хэтэрсэн"], [[x, float(over(x, limit).sum()), float(over(x, 65).sum()), float(top.max() + x), int(((role != "res") & (top + x > lim("gr.noise_school"))).sum())] for x in guess])
    R.assume("noise", "Төв гудамжны эх түвшин, тэнхлэгээс 7.5 м-т", base, "дБА", "хэмжилт хийгээгүй; хоёрдогч зам 3, туслах зам 6 дБА бага гэж үзэв"); o = over(base, limit)
    R.check("Өдрийн чимээний нормоос их фасадтай өрх", float(o.sum()), "<=", "gr.noise_day", limit=0, unit="өрх", where=plan.bld.id[(role == "res") & (top + base > limit)], total=int((role == "res").sum()), note=f"фасадад {fmt(limit)} дБА; эх түвшин таамаг")
    # Мод, усалгаа
    gap = R.assume("tree_gap", "Гудамжны модны алхам", 5., "м", "норм 3–6 м"); per = R.assume("tree_ha", "Хүрээлэн, хашаанд 1 га-д тарих мод", 120., "ш", "нягт бүлэг биш, задгай зүлэгтэй хольсон"); crown = R.assume("crown", "Насанд хүрсэн модны титмийн диаметр", 4., "м", "хайлаас, гацуур, хуурай нөхцөлд")
    tr = street_trees(plan, city, gap, float(lim("gr.tree_building"))); trees = len(tr) + soft / 1e4 * per; canopy = trees * math.pi * crown ** 2 / 4 / ha * 100; wet = [soft * l / 1000 / t for l, t in zip(lim("gr.irrigation_green"), reversed(lim("gr.irrigation_interval")["days_between"]))]; person = [plan.pop * x / 1000 for x in lim("gr.irrigation_person")]
    R.kpi("trees", "Тарих мод", int(trees), "ш", f"шинэ гудамжинд {len(tr)}, хүрээлэн, хашаанд {int(trees - len(tr))}"); R.kpi("irrigation", "Усалгааны ус, зуны хоногт", wet[1], "м³/хоног", f"талбайгаар {fmt(wet[0])}–{fmt(wet[1])}; хүн амаар тооцвол {fmt(person[0])}–{fmt(person[1])} (нормын нөгөө арга)")
    # Дэлхийн жишиг
    public = s("park", "pocket"); R.world("Нэг сууцад ногдох нийтийн ногоон", public / hh, "м²/сууц", "b.green.hammarby", "нийтийн ногоон газрын зорилт"); R.world("Нэг сууцад ногдох хашаа", s("court") / hh, "м²/сууц", "b.green.hammarby", "хашааны талбайн зорилт")
    mid = np.median(np.repeat(near, np.maximum(1, np.round(pop / 10).astype(int)))); R.world("0.5 га-аас том ногоон газар хүртэл алхах зай, дундаж айл", mid if np.isfinite(mid) else None, "м", "b.green.rule330300", "хамгийн ойрын нийтийн ногоон газар хүрэх зай", f"Айлуудын {fmt(small)} % нь 300 м дотор"); R.world("Модны титмийн бүрхэц, насанд хүрсний дараа", canopy, "%", "b.green.rule330300", "титмийн бүрхэцийн доод хувь"); R.world("Нэг хүний хоногийн хог, нормоор", lim("gr.waste_day_kg") * 1000, "г", "b.green.ub_waste", "Орон сууцны хог, өвөл", "Норм Улаанбаатарын хэмжилтээс өндөр: савны тоо нөөцтэй")
    # Тоо хэмжээ, давхарга
    R.qty("tree", "Мод", trees, "ш"); R.qty("lawn", "Зүлэг, цэцэрлэгжүүлэлт", soft, "м²"); R.qty("play", "Тоглоомын талбай", play, "м²"); R.qty("waste_site", "Хогийн цэг", len(q), "ш"); R.qty("waste_bin", f"Хогийн сав {fmt(V)} м³", int(box.sum()), "ш"); R.qty("hard", "Спорт, аж ахуй, ил зогсоолын хатуу талбай", hard, "м²")
    m = L[L.role == "court"]; share = np.array([(hours[own == i] >= least).mean() * 100 if (own == i).any() else 0. for i in m.index]); avg = np.array([hours[own == i].mean() if (own == i).any() else 0. for i in m.index])
    R.layer("sun_yard", gpd.GeoDataFrame({"hours": avg, "share": share, "ok": share >= 50}, geometry=m.geometry.to_numpy(), crs=CRS)); R.kpi("sun_yard", "Нар хангалттай тусдаг хашаа", 100 * float((share >= 50).mean()) if len(m) else 0., "%", f"талаас илүү хэсэг нь 2-р сарын 22-нд {fmt(least)} цаг тасралтгүй нартай")
    R.layer("yard", gpd.GeoDataFrame({"lot": Y.lot, "m2pp": Y.m2, "ok": Y.ok}, geometry=Y.geometry, crs=CRS)); R.layer("waste_site", gpd.GeoDataFrame({"people": np.round(load).astype(int), "containers": box}, geometry=sh.points(q), crs=CRS))
    if len(Q): R.layer("play", gpd.GeoDataFrame({"m2": Q.m2, "hours": lit}, geometry=Q.geometry, crs=CRS))
    x = np.flatnonzero(dist > rad); R.layer("green_gap", gpd.GeoDataFrame({"bld": res.id.to_numpy()[x], "dist": np.where(np.isfinite(dist[x]), dist[x], np.nan)}, geometry=res.representative_point().to_numpy()[x], crs=CRS))
    x = np.flatnonzero(top + base > limit); R.layer("noise", gpd.GeoDataFrame({"bld": plan.bld.id.to_numpy()[x], "dba": top[x] + base}, geometry=plan.bld.representative_point().to_numpy()[x], crs=CRS))
    R.say(f"Нэг хүнд {fmt(soft / plan.pop)} м² амралтын ногоон газар ногдоно (норм {fmt(lim('gr.green_district'))}). {int((~Y.ok).sum())} хорооллын хашаанд тоглоом, спорт, зогсоол бүгд багтахгүй; зогсоолыг газар доор оруулбал {int((Y.m2 < keep[1][1]).sum())} болно.")
    R.say(f"1 га-аас том хүрээлэнд 500 м дотор {fmt(pop[dist <= rad].sum() / pop.sum() * 100)} % нь хүрнэ. {len(q)} хогийн цэг нормын зайгаар айлуудын {fmt(100 - miss[wall])} %-д хүрнэ.")
    R.ask("Гол замын чимээг өдөр, шөнө хэмжүүлэх үү?", "захиалагч, эрүүл ахуйн лаборатори", "норм төлөвлөлтийн баримтад дуу чимээнээс хамгаалах хэсэг заавал шаардана; одоогийн тоо таамагт суурилсан"); R.ask("Усалгаанд цэвэршүүлсэн саарал ус, борооны ус ашиглах уу?", "УСУГ, захиалагч", f"зуны хоногт {fmt(wet[1])} м³ ундны ус хэмнэнэ")
    if miss[wall] > 0 and len(W) > 1: R.ask(f"Хогийн цэгийг сууцны хананаас {fmt(min(W))} м-т байрлуулахыг зөвшөөрөх үү, эсвэл газар доорх сав хэрэглэх үү?", "эрүүл ахуй, хот тохижилтын байгууллага", f"{fmt(wall)} м зайд айлуудын {fmt(miss[wall])} % нь {fmt(walk)} м-т цэггүй үлдэнэ; {fmt(min(W))} м-т {fmt(miss[min(W)])} %")
    return R


if __name__ == "__main__":
    main("green", __doc__, build, OPTIONS)
