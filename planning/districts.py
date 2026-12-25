"""Бүсчилсэн төлөвлөлт: үлдэх барилгаас эхэлж бүс тогтоогоод, бүс бүрийг өөрийн дүрмээр тусад нь төлөвлөнө.

  python -B planning/districts.py zones --name busN                 # 18 бүс: үлдэх барилга, газрын нөхцөл, зориулалт, эхний дүрэм
  python -B planning/districts.py show  --name busN [--zone z06]    # бүсийн нөхцөл, одоогийн дүрэм, сүүлийн үр дүн
  python -B planning/districts.py draw  --name busN --zone z06 [--model terrain] [--type slope] [--set floorsHigh=4 parkShare=0.2 com=all housing=0 school=1] --why "…"
  python -B planning/districts.py derive --name bus2-super --from busN --plan super   # ижил 18 бүс, өөр загварын блок, барилгаар
  python -B planning/districts.py make  --name busN                 # бүх бүсийг нэгтгэж туршилтын хувилбар болгоно
  python -B planning/districts.py net   --name busN --domain water --run plan-2 --by up-water   # нэг чиглэлийн хэрэгслийг ажиллуулж шугамыг 05-ын зурагт гаргана

draw нь зөвхөн тэр бүсийг зурж, шалгаж, «05 Хувилбар»-ын зурагт шууд гаргана (web/public/live). Дүрэм нь outputs/agents/districts/<нэр>/<бүс>.json-д хадгалагдана.
make-ийн дараа аль ч хэрэгсэлд --plan <загвар> --site A --variant <нэр> гэж өгнө. Үндсэн 5 загвар хөндөгдөхгүй.

Уялдуулах дүрэм (бүх бүсэд): үлдэх барилгаас галын зай; үлдэх сууцанд ойртох тусам давхар буурна; үлдэх үйлдвэрийн зурваст сууцгүй, зөвхөн үйлчилгээ;
шинэ блок ойролцоох үлдэх барилгуудын чиглэлийг, налууд хаялбарыг дагана; одоогийн зам хэвээр.
Нормын хатуу хязгаар (RULES): гол гудамжаас 50 м, орон сууцны талбай гол, туслах гудамжнаас 60–80 м; гудамжны налуу ≤ 7 %; хана замаас ≥ 5 м; сургууль, цэцэрлэг улаан
шугамаас ≥ 25 м, тусдаа талбайтай; талбай ≤ 0.9 га, хашаа ≥ 20 %; 2040 оны бүсийн зориулалт, давхрын хязгаар. Тусгай зориулалтын бүс (AMEND) нь бүсчлэлд өөрчлөлт оруулахыг шаардана.
"""
import argparse, datetime, json, os, pathlib, subprocess, sys, time

import numpy as np, shapely as sh, shapely.affinity
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

import zoning
from lib import CRS, NET_RATIO, P, ROOT, RUNS, UNIT_M2, HH, Plan, lim, read
import geopandas as gpd

DIR, LIVE, VAR = RUNS / "districts", ROOT / "web/public/live", RUNS / "variants"
SITE = "A"
MODELS = ("soft", "super", "local20", "terrain", "hybrid")
AMEND = ["Тусгай зориулалтын бүс"]                    # 2040 оны бүсчлэлд өөрчлөлт оруулна гэж үзсэн бүс: шийдвэрийг хот гаргана
# Төрөл: нэр, өнгө, эхний дүрэм. Зай нь давхартаа таарна: 4 давхарт 20 м, 5 давхарт 25 м (гудамж + хоёр талын ухралт, хашаа).
F4 = dict(ringGap=10, altGap=20, rowGap=20); F5 = dict(ringGap=12, altGap=25, rowGap=25)
TYPES = {
    "core":   ("Хадгалж сайжруулах бүс", "#94a3b8", "soft", dict(floorsHigh=2, floorsMid=2, floorsLow=2, housing=0, parkShare=0.5, **F4)),
    "infill": ("Нөхөн барилгажуулах бүс", "#5b8bd0", "soft", dict(blockW=62, blockH=56, street=14, setback=3, floorsHigh=5, floorsMid=4, floorsLow=4, parkShare=0.1, **F5)),
    "mixed":  ("Холимог үйлчилгээний бүс", "#d2683a", "soft", dict(blockW=66, blockH=62, street=17, setback=4, floorsHigh=5, floorsMid=5, floorsLow=4, com="all", parkShare=0.1, **F5)),
    "buffer": ("Үйлдвэрээс шилжих бүс", "#8a7a5c", "soft", dict(blockW=70, blockH=58, street=14, setback=3, floorsHigh=4, floorsMid=4, floorsLow=3, parkShare=0.15, **F4)),
    "social": ("Нийгмийн үйлчилгээний бүс", "#e0a030", "soft", dict(blockW=76, blockH=64, street=14, setback=3, floorsHigh=4, floorsMid=4, floorsLow=3, parkShare=0.2, school=1, **F4)),
    "new":    ("Шинэ орон сууцны бүс", "#7a5bc0", "soft", dict(blockW=76, blockH=66, street=17, setback=4, floorsHigh=5, floorsMid=5, floorsLow=4, parkShare=0.12, school=1, **F5)),
    "slope":  ("Налуугийн нам давхрын бүс", "#2f9e8f", "terrain", dict(blockW=100, blockH=52, street=12, setback=4, floorsHigh=4, floorsMid=3, floorsLow=3, lowRiseFloors=3, parkShare=0.12, **F4)),
    "green":  ("Ногоон, амралтын бүс", "#3f9b63", "terrain", dict(blockW=100, blockH=52, street=12, setback=4, floorsHigh=3, floorsMid=3, floorsLow=3, lowRiseFloors=2, parkShare=0.5, **F4)),
}
# Бүс: хэсгүүд (units.blk), нэр. Хил нь одоогийн зам, үерийн зурвас, үлдэх хорооллын хэв шинжээр.
ZONES = [
    ([1, 2, 3, 4, 5, 6, 7], "Баруун хойд", "infill"), ([8, 9, 10, 11], "Хойд гэр хороолол", "slope"), ([18, 20, 21, 22], "Хойд нийгмийн төв", "social"),
    ([24, 25, 26, 27, 28], "Баруун аж ахуй", "buffer"), ([12, 13, 14, 15, 16, 17], "Баруун өмнөд үйлчилгээ", "core"), ([19, 23, 40, 41, 42, 44], "Төвийн хойд энгэр", "slope"),
    ([29, 30, 31, 32, 33, 34, 35, 37, 43, 45], "Төвийн орон сууц", "core"), ([36, 38, 39, 46, 47, 48, 49, 50, 52, 53, 54], "Төвийн зүүн хороолол", "infill"),
    ([51, 55, 56, 57, 58, 66, 67, 70], "Өмнөд орон сууц", "infill"), ([59, 60, 61, 73, 74, 75], "Ногоон энгэр", "green"), ([62, 63, 64, 65, 68, 69], "Боловсролын төв", "infill"),
    ([76, 77], "Дунд энгэр", "slope"), ([78], "Шинэ хороолол", "new"), ([71, 79, 80, 81, 89], "Гол замын дагуу", "mixed"), ([72, 82, 83, 84, 85, 86], "Зүүн хойд энгэр", "slope"),
    ([90, 91, 92, 93, 94], "Зүүн нийгмийн төв", "social"), ([87, 88, 95, 96, 97, 100, 105], "Зүүн холимог", "buffer"), ([98, 99, 101, 102, 103, 104, 106, 107, 108], "Зүүн захын хороолол", "infill")]
USE = {"apt": "орон сууц", "mixedres": "холимог сууц", "house": "байшин", "edu": "сургууль, цэцэрлэг", "health": "эмнэлэг", "public": "олон нийт", "commercial": "үйлчилгээ", "industrial": "үйлдвэр, аж ахуй", "aux": "туслах", "other": "бусад"}
WORDS = {"com": ("none", "main", "all")}


def save(path, data):
    """Хэд хэдэн агент зэрэг бичдэг: бүтэн файлаар сольж тавина."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.tmp"); tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    for _ in range(40):
        try: return os.replace(tmp, path)
        except PermissionError: time.sleep(.05)      # Windows: файлыг яг тэр мөчид уншиж байна
    tmp.unlink(); raise SystemExit(f"{path.name} бичигдсэнгүй")


base = lambda name: json.loads((DIR / name / "fit.json").read_text(encoding="utf8")).get("plan", "soft")      # хувилбарын загвар


def rules(plan):
    """Нормын хатуу хязгаар. Тоо бүр нормын сангаас; хэмжээ, зорилтот талбай, дээд тоо нь төлөвлөлтийн сонголт."""
    road = {r["road"]: r["m_min"] for r in lim("pl.road_edge_to_redline")["rows"]}; sv = P["service"]; fp = sv["schoolFp"][plan]
    top = min(sv["schoolFloors"][plan], lim("so.school_floors")["intensity_ge7_max"]); fp = fp * sv["schoolFloors"][plan] / top      # газар хөдлөлийн бүсэд 3 давхраас ихгүй: талбайгаа хадгалж суурийг томруулна
    field = lim("so.school_sportground")["rows"][0]["m2"][-1]
    return {"wallM": lim("tr.fire_access")["wall_min_m_upto_10"], "mainRoads": ["trunk", "primary"], "mainM": lim("pl.road_edge_to_building"),
            "homeM": {"trunk": road["main_I"], "primary": road["main_II"], "secondary": road["secondary_I"], "tertiary": road["secondary_I"]}, "amend": AMEND,
            "slopeMax": next(r["slope_max_pct"] for r in lim("tr.classes")["rows"] if r["key"] == "housing"), "contourSlope": 9, "streetM": 17, "lotM2": 8500, "farMin": .5, "courtMin": .27, "campusSlope": 13, "detour": 1.3, "parks": 4, "parkFirst": plan == "local20", "parkM2": 10300, "turnM": 13, "yardPP": 4.8, "yardMin": 4.1,
            "campus": {"school": {"fp": fp, "len": round((fp * 2.4) ** .5), "floors": top, "redM": lim("so.school_dist")["red_line_city_m"], "wallM": 15, "far": lim("so.school_radius")["city_m"], "area": [field + fp + 300, max(field + fp + 2500, 12 * sv["schoolSeats"][plan])], "min": 2, "max": 3, "least": .08},
                       "kinder": {"fp": sv["kinderFp"], "len": 44, "floors": 2, "redM": lim("so.kinder_dist")["red_line_city_m"], "wallM": lim("so.kinder_dist")["adjacent_building_m"], "far": lim("so.kinder_radius")["city_m"], "area": [3600, 35 * sv["kinderSeats"]], "min": 1, "max": 6, "least": .02}}}


load = lambda name, z: json.loads((DIR / name / f"{z}.json").read_text(encoding="utf8"))
everyone = lambda name: [json.loads(f.read_text(encoding="utf8")) for f in sorted((DIR / name).glob("z*.json"))]


# ── «05 Хувилбар»-ын шууд зураг ──
def geo(frame, props):
    if not len(frame): return []
    g = frame.copy(); g.geometry = g.geometry.simplify(.12); g = g.to_crs(4326); q = g.geometry.values
    try: g.geometry = sh.set_precision(q, 1e-7)
    except sh.errors.GEOSException: g.geometry = sh.set_precision(q, 1e-7, mode="pointwise")      # нарийн нүхтэй ногоон: цэгээр нь бөөрөнхийлнө
    return [{"type": "Feature", "properties": {k: (v.item() if hasattr(v, "item") else v) for k, v in zip(props, r[:-1])}, "geometry": sh.geometry.mapping(r[-1])}
            for r in g[props + ["geometry"]].itertuples(index=False) if not r[-1].is_empty]


def stages(name):
    """Инженерийн агентуудын үе шат (net команд): чиглэл бүрийн төлөв, зурагт гарах файл."""
    return [json.loads(f.read_text(encoding="utf8")) for f in sorted((DIR / name).glob("net-*.json"), key=lambda f: f.stat().st_ctime)]


def net(name, domain, run_name, by, extra=()):
    """Нэг чиглэлийн тооцоог ажиллуулж, гарсан шугам, байгууламжийг 05-ын зурагт гаргана."""
    st = {"domain": domain, "by": by, "state": "drawing", "rev": 0}; path = DIR / name / f"net-{domain}.json"
    if path.exists(): st["rev"] = json.loads(path.read_text(encoding="utf8"))["rev"]
    save(path, st); board(name)
    try:
        r = subprocess.run([sys.executable, "-B", str(ROOT / f"planning/{domain}.py"), "--plan", base(name), "--site", SITE, "--variant", name, "--run", run_name, *extra], cwd=ROOT, capture_output=True, text=True, encoding="utf8", errors="replace",
                           env={**os.environ, "PYTHONIOENCODING": "utf8", "OMP_NUM_THREADS": "2"})
        if r.returncode: raise SystemExit((r.stdout + r.stderr)[-1500:])
        files = sorted((RUNS / run_name / f"{base(name)}.{SITE}+{name}").glob(f"{domain}.v*.json"), key=lambda f: f.stat().st_mtime); g = files[-1].with_suffix(".geojson") if files else None
        st["rev"] += 1; st["state"] = "done"
        if g and g.exists(): save(LIVE / base(name) / f"net-{domain}.json", json.loads(g.read_text(encoding="utf8")))
        else: st["empty"] = True
    finally:
        if st["state"] == "drawing": st["state"] = "stopped"
        save(path, st); board(name)
    return r.stdout


def work(name):
    """Агентуудын өөрчлөлт хаана, юу байсан: хэрэглэгчийн зурагт тэмдэглэнэ (team.py). Салангид хуулбар дээр туршиж буйг trial гэж ялгана."""
    fits = {f.parent.name: json.loads(f.read_text(encoding="utf8")) for f in DIR.glob("*/fit.json")}; own = fits[name].get("steps", []); had = {(s["by"], s["time"]) for s in own}; out = [(s, False) for s in own]
    kids = [n for n, f in fits.items() if f.get("from") == name and "steps" in f and not f.get("live")]; out += [(s, True) for n in kids for s in fits[n]["steps"][fits[n].get("had", 0):] if (s["by"], s["time"]) not in had]
    ll = lambda g: sh.geometry.mapping(sh.set_precision(gpd.GeoSeries([g], crs=CRS).to_crs(4326).iloc[0], 1e-6)); steps = []
    for s, trial in sorted(out, key=lambda x: x[0]["time"]):
        shapes = [{"role": q["role"], "geometry": ll(sh.affinity.translate(sh.affinity.rotate(sh.box(-q["length"] / 2, -q["width"] / 2, q["length"] / 2, q["width"] / 2), q.get("angle", 0), origin=(0, 0)), q["x"], q["y"]))} for q in s.get("places", []) if q["role"] != "off"]
        marks = [*((x, y, do) for x, y, do in s.get("edits", [])), *((q["x"], q["y"], "off") for q in s.get("places", []) if q["role"] == "off")]
        steps.append({"by": s["by"], "why": s["why"], "time": s["time"][11:16], "id": s["time"] + s["by"], "trial": trial, "zone": s.get("zone"), "marks": [{"at": ll(sh.Point(x, y))["coordinates"], "do": do.split(":")[0]} for x, y, do in marks], "shapes": shapes})
    now = [json.loads(f.read_text(encoding="utf8")) for n in (name, *kids) if (f := DIR / n / "now.json").exists()]
    return {"steps": steps, "now": now}


def board(name):
    """Самбарын жагсаалт: бүх бүсийн хил, төрөл, төлөв."""
    zs = everyone(name); g = gpd.GeoSeries(sh.from_wkt([z["wkt"] for z in zs]), crs=CRS).simplify(.3).to_crs(4326)
    c = gpd.GeoSeries(sh.from_wkt([z["wkt"] for z in zs]), crs=CRS).representative_point().to_crs(4326)
    norm = DIR / name / "norms.json"
    save(LIVE / base(name) / "index.json", {"name": name, "plan": base(name), "norms": json.loads(norm.read_text(encoding="utf8")) if norm.exists() else None, "types": {k: {"label": v[0], "color": v[1]} for k, v in TYPES.items()}, "stage": stages(name), "work": work(name), "zones": [
        {"id": z["id"], "no": z["no"], "name": z["name"], "type": z["type"], "state": z["state"], "rev": z["rev"], "why": z["why"], "by": z.get("by", ""), "result": z.get("result"), "at": [round(p.x, 6), round(p.y, 6)],
         "kept": z["context"]["kept"], "geometry": sh.geometry.mapping(sh.set_precision(q, 1e-6))} for z, q, p in zip(zs, g, c)]})


def show_live(name, z, f, s):
    f = f[f.dz == z["id"]] if len(f) else f
    out = geo(s.assign(k="street"), ["k", "cls", "width"])
    if len(f):
        for kind in ("lot", "bld", "green"):
            q = f[f.kind == kind]; q = q.iloc[np.lexsort((q.geometry.centroid.x, -q.geometry.centroid.y))]
            out += geo(q.assign(k=kind), ["k", "role", "floors", "com", "lot"])
    save(LIVE / base(name) / f"{z['id']}.json", {"id": z["id"], "rev": z["rev"], "features": out})


# ── Бүсийн нөхцөл ──
def context(plan, geom, blks):
    k = plan.kept[plan.kept.geometry.representative_point().within(geom)]; big = k[k.fp > 60]; tall = big[big.floors >= 4]
    u = read("units").set_index("blk").loc[blks]; near = plan.kept[(plan.kept.floors >= 4) & (plan.kept.distance(geom) < 60)]
    z40 = gpd.read_file(ROOT / "web/public/data/zones2040.geojson").to_crs(CRS); z40["a"] = z40.intersection(geom).area / 1e4; z40 = z40[z40.a > .08 * geom.area / 1e4].sort_values("a", ascending=False)
    ha = lambda g: round(g.intersection(geom).area.sum() / 1e4, 2)
    return {"ha": round(geom.area / 1e4, 1), "plan_ha": ha(plan.zones), "flood_ha": round(plan.flood.intersection(geom).area / 1e4, 2), "steep_ha": round(plan.steep.intersection(geom).area / 1e4, 2),
            "slope": round(float(np.average(u.slope, weights=u.area_ha)), 1), "arterial_m": round(plan.roads[plan.roads.cls == "arterial"].distance(geom).min()),
            "kept": {USE[a]: int(n) for a, n in big.ug.value_counts().items() if a != "aux"}, "kept_hh": round(float(plan.stay[plan.stay.within(geom)].hh.sum())),
            "kept_floors": [int(tall.floors.min()), int(tall.floors.median()), int(tall.floors.max())] if len(tall) else None, "near_floors": int(near.floors.median()) if len(near) else None,
            "zone2040": [[r["name"], round(r.a, 1), r.T_store, r.Pop_dens] for _, r in z40.iterrows()]}


def fit(plan):
    long = {r["floors_max"]: r["dist_m"] for r in lim("pl.spacing_long")["rows"]}; adv = {r["floors_min"]: r["dist_m"] for r in lim("pl.spacing_long_adv")["rows"]}
    fire = next(r for r in lim("pl.fire_dist")["rows"] if r["a"] == "I-II")["IV"]
    f = np.arange(1, 17); top = max(long)
    face = np.where(f <= top, zoning.by_floors("pl.spacing_long", f), zoning.by_floors("pl.spacing_long_adv", f)); end = np.where(f <= top, lim("pl.spacing_end"), zoning.by_floors("pl.spacing_end_adv", f))
    face[0] = face[1]                                # ганц давхарт ч 2 давхрын зайг барина
    gap = [[[int(a), float(b)] for a, b in zip(f, x)] for x in (face, end)]      # давхар → шаардах зай: тууш талууд, хөндлөн тал
    return {"gap": gap, "fireM": fire, "stepDown": [[long[4], 3], [adv[5], 4], [adv[6], 5]], "alignM": 60, "plantM": lim("pl.industrial_buffer"), "workFloors": 3, "plants": sh.union_all(zoning.plants(plan)).wkt}


# Нормын хязгаарын дараах бүсийн үүрэг: үйлчилгээний барилга зөвхөн нийгмийн, холимог, аж ахуйн бүсэд; эгц, 2 давхрын хязгаартай энгэр ногоон хэвээр
DUTY = {**{f"z{i:02d}": {"work": 0} for i in (6, 9, 11, 12, 18)}, "z01": {"work": 0, "com": "all"}, "z02": {"work": 0, "com": "all"}, "z16": {"parkShare": .4}, "z15": {"housing": 0, "work": 0, "parkShare": 0}, "z13": {"blockW": 76, "blockH": 70, "street": 14, "setback": 3, "floorsHigh": 9, "floorsMid": 7, "floorsLow": 5, "parkShare": 0}}


def derive(name, src, plan):
    """Бусад хувилбарын 18 бүсийг авч өөр загварын блок, барилгын хэв маягаар дүрмийг нь солино. Бүсийн зориулалт, ногооны хувь, үйлчилгээ хэвээр."""
    if (DIR / name).exists(): raise SystemExit(f"{name} гэсэн бүсчлэл аль хэдийн байна.")
    m = P["scenario"][plan]; gap = {4: F4, 5: F5}
    save(DIR / name / "fit.json", {**json.loads((DIR / src / "fit.json").read_text(encoding="utf8")), "plan": plan})
    for z in everyone(src):
        old, z["set"] = z["set"], dict(z["set"]); slope = z["type"] in ("slope", "green")
        if plan != "soft":
            z["model"] = "terrain" if slope and plan in ("local20", "hybrid", "terrain") else plan
            form = P["scenario"][z["model"]]
            z["set"] = {k: form[k] for k in ("blockW", "blockH", "street", "streetIn", "streetOut", "depth", "setback", "minBlock") if k in form} | {k: old[k] for k in ("parkShare", "com", "housing", "work") if k in old}
            top = 5 if slope else m["floorsHigh"]; z["set"] |= {"floorsHigh": top, "floorsMid": min(top, m["floorsMid"]), "floorsLow": min(top, m["floorsLow"]), "lowRiseFloors": 4 if slope else min(5, P["scenario"]["lowRiseFloors"][plan]), **gap[5 if top >= 5 else 4]}
        for k in ("street", "streetIn"):
            if k in z["set"]: z["set"][k] = max(13, z["set"][k])
        z["set"] |= {k: v for k, v in DUTY.get(z["id"], {}).items() if plan == "soft" or k in ("housing", "work", "com", "parkShare")} | ({"com": "all"} if z["id"] in ("z08", "z11", "z12", "z13", "z14") else {})      # блокийн хэмжээ, давхар нь загварынхаараа
        save(DIR / name / f"{z['id']}.json", {**z, "state": "zoned", "rev": 0, "log": [], "result": None, "why": "" if plan != "soft" else z["why"]})


FIX = {("transport", "Мухар гудамжны урт"): "cut", ("transport", "Галын машин хүрэхгүй барилга"): "drop", ("transport", "Зам, дөхөх замаас барилгын хана"): "drop", ("social", "Цэцэрлэг хүртэлх явган зам"): "com",
       ("social", "Өрхийн эрүүл мэндийн төв хүртэл"): "com", ("social", "Хүнсний дэлгүүр"): "com", ("social", "Эмийн сан хүртэл"): "com", ("social", "Банк"): "com", ("social", "Биеийн"): "com", ("zoning", "Галын зай"): "drop", ("green", "Шинэ барилгын сүүдрээр"): "low", ("green", "Нарны"): "com", ("green", "Хогийн цэг"): "com"}


def fix(name, run_name, src, hard=False):
    """src хувилбарын шалгалтын зөрчсөн барилгыг засварын жагсаалтад нэмнэ: барих боломжгүй нь хасагдаж, нар, үйлчилгээ хүрэхгүй нь доод давхартаа үйлчилгээтэй болно (hard: үйлчилгээ, нар хүрээгүй хэвээр бол хасна). → засварын тоо"""
    b = Plan(base(src), SITE, src).bld.set_index("id"); f = json.loads((DIR / name / "fit.json").read_text(encoding="utf8")); had = [tuple(e) for e in f.get("edits", [])] or [tuple(e) for e in json.loads((DIR / src / "fit.json").read_text(encoding="utf8")).get("edits", [])]; new = set(); K = Plan(base(src), SITE, src).kept.set_index("bid").geometry
    for (domain, title), do in FIX.items():
        r = json.loads(max((RUNS / run_name / f"{base(src)}.{SITE}+{src}").glob(f"{domain}.v*.json"), key=lambda q: q.stat().st_mtime).read_text(encoding="utf8"))
        for c in r["checks"]:
            if c["verdict"] == "Зөрсөн" and c["title"].startswith(title):
                ids = [i for i in c["where"] if i in b.index and b.role[i] == "res"] + [min((i for i in str(w).split(" – ") if i in b.index and b.role[i] == "res"), key=lambda i: b.fp[i], default=None) for w in c["where"] if " – " in str(w)]; ids = [i for i in ids if i]
                if do == "low":      # үлдэх барилгыг хамгийн ойроос сүүдэрлэж буй шинэ барилга, өмнө талд нь
                    for k in (int(i) for i in c["where"]):
                        q = b[(b.role == "res") & (b.hh > 0) & (b.floors > 2) & (b.y < K[k].centroid.y + 5)]; ids += [q.geometry.distance(K[k]).idxmin()] * 2 if len(q) else []
                if do == "cut":
                    s = Plan(base(src), SITE, src).streets; new |= {(round(q.x, 2), round(q.y, 2), "cut") for w in c["where"] if str(w).startswith("Ш") for q in [s.geometry.iloc[int(w[1:]) - 1].interpolate(.5, normalized=True)]}; continue
                new |= {(round(b.x[i], 2), round(b.y[i], 2), "drop" if hard and do == "com" and domain != "green" and b.hh[i] > 0 else do) for i in ids}
    f["edits"] = had + sorted(new) + [e for e in sorted(new) if hard and e[2] == "com"] * 2; save(DIR / name / "fit.json", f); return len(new)


def norms(name, run_name):
    """Бүх чиглэлийн сүүлийн тайлангаас заавал мөрдөх заалтын дүн, үлдсэн зөрчлийг самбарт гаргана. → (нийцсэн, зөрсөн, зөвлөмж зөрсөн)"""
    ok, left, tip = 0, [], []
    for d in ("zoning", "transport", "prep", "water", "heat", "power", "corridor", "social", "green"):
        f = sorted((RUNS / run_name / f"{base(name)}.{SITE}+{name}").glob(f"{d}.v*.json"), key=lambda q: q.stat().st_mtime)
        if not f: continue
        for c in json.loads(f[-1].read_text(encoding="utf8"))["checks"]:
            if c["verdict"] == "Нийцсэн": ok += bool(c["mandatory"])
            elif c["verdict"] == "Зөрсөн": (left if c["mandatory"] else tip).append({"domain": d, "title": c["title"], "ref": c["ref"], "n": c["n_bad"], "total": c.get("total")})
    save(DIR / name / "norms.json", {"ok": ok, "left": left, "tips": len(tip)}); board(name); return ok, len(left), len(tip)


def zones(name):
    if (DIR / name).exists(): raise SystemExit(f"{name} гэсэн бүсчлэл аль хэдийн байна. Өөр нэр өгнө үү.")
    p = Plan("soft", SITE); u = read("units").set_index("blk")
    assert sorted(b for z in ZONES for b in z[0]) == sorted(u.index)
    save(DIR / name / "fit.json", fit(p))
    for old in (LIVE / "soft").glob("*.json"): old.unlink()
    taken = sh.Polygon()
    for i, (blks, label, kind) in enumerate(ZONES):
        g = u.geometry.loc[blks].union_all().buffer(9, join_style=2).buffer(-9, join_style=2)      # дотор нь байгаа замыг бүсэд оруулна
        g = sh.union_all([sh.Polygon(q.exterior, [h for h in q.interiors if sh.Polygon(h).area > 1500]) for q in sh.get_parts(g)]).difference(taken); taken = taken.union(g.buffer(.01))
        c = context(p, g, blks); model, rule = TYPES[kind][2:]
        save(DIR / name / f"z{i + 1:02d}.json", {"id": f"z{i + 1:02d}", "no": i + 1, "name": label, "type": kind, "blk": blks, "wkt": g.wkt, "context": c, "model": model, "set": rule, "state": "zoned", "rev": 0, "why": "", "log": []})
    board(name)


# ── Зурах ──
def run(name, out, only=None):
    zs = everyone(name)
    changes, plan, ft = {"kinderPer1000": 100, "schoolPer1000": 200}, base(name), json.loads((DIR / name / "fit.json").read_text(encoding="utf8"))      # ft: over — нормын хязгаарын, set — параметрийн энэ хувилбарт зориулсан сонголт
    job = {"plan": plan, "site": SITE, "out": str(out), "set": {**{f"service.{k}": v for k, v in changes.items()}, "scenario.slopeNoBuild": 19, "scenario.land.accessStreetM": 9.5, "scenario.land.farBuildM": 70, **ft.get("set", {})}, "fit": {**ft, **rules(plan), **ft.get("over", {})}, "only": only,
           "zones": [{"id": z["id"], "wkt": z["wkt"], "model": z["model"], "set": z["set"]} for z in zs]}
    jobf = out.with_suffix(".job"); jobf.write_text(json.dumps(job), encoding="utf8")
    r = subprocess.run([sys.executable, "-B", str(ROOT / "analysis/05_scenarios.py")], cwd=ROOT, capture_output=True, text=True, encoding="utf8", errors="replace",
                       env={**os.environ, "PLAN_VARIANT": json.dumps({"file": str(jobf)}), "PYTHONIOENCODING": "utf8", "OMP_NUM_THREADS": "2"})
    (None if os.environ.get("KEEPJOB") else jobf.unlink(missing_ok=True))
    if r.returncode or not out.exists(): raise RuntimeError((r.stdout + r.stderr)[-1200:])
    meta = {"name": out.stem, "plan": plan, "site": SITE, "changes": {k: [None, v] for k, v in changes.items()}, "why": f"бүсчилсэн төлөвлөлт {name}", "zones": {z["id"]: {k: z[k] for k in ("name", "type", "model", "set", "why")} for z in zs},
            "notes": [ln.strip() for ln in r.stdout.splitlines() if ln.strip().startswith("!")], "created": datetime.datetime.now().isoformat(timespec="minutes")}
    out.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf8")
    return meta["notes"]


def measure(p, f, z):
    """Бүсийн үзүүлэлт, зай хүрэлцээ (zoning.py-тай ижил дүрэм)."""
    m = f[f.dz == z["id"]]; b = p.bld[p.bld.index.isin(np.flatnonzero((f[f.kind == "bld"].dz == z["id"]).values))]; res = b[b.role == "res"]; homes = res[res.hh > 0]
    lots = m[(m.kind == "lot")].area.sum() / 1e4; green = m[m.kind == "green"]; use = green[green.role.isin(["court", "park", "pocket", "yard"])].area.sum(); n = float(b.hh.sum())
    out = {"hh": round(n), "pop": round(n * HH), "bld": len(b), "work": int((res.hh == 0).sum()), "kinder": int((b.role == "kinder").sum()), "school": int((b.role == "school").sum()),
           "floors": [int(homes.floors.min()), int(homes.floors.max())] if len(homes) else None, "gfa": round(float(b.gfa.sum())), "gfa_com": round(float(b.gfa_com.sum())), "lot_ha": round(lots, 2),
           "far": round(float(b.gfa.sum()) / lots / 1e4, 2) if lots else None, "bcr": round(float(b.fp.sum()) / lots / 100, 1) if lots else None, "dens": round(n * HH / lots) if lots else None, "green_pp": round(use / (n * HH), 1) if n else None}
    return out, set(b.id)


def gaps(p, ids):
    if not len(p.bld): return {}
    T = zoning.pairs(p, 45.); N = zoning.needs(T); mine = T.a.isin(ids) | T.b.isin(ids)
    q = lambda bad, kept: int((bad & mine & (T.kept == kept)).sum())
    return {"window_kept": q(T.d < N.must, True), "window_new": q(T.d < N.must, False), "advice_kept": q(T.d < N.guide, True), "advice_new": q(T.d < N.guide, False), "fire_kept": q(T.d < N.fire, True), "fire_new": q(T.d < N.fire, False)}


def draw(name, zid, model=None, kind=None, changes=(), why="", by=""):
    z = load(name, zid)
    if kind and kind != z["type"]: z["type"], z["model"], z["set"] = kind, TYPES[kind][2], dict(TYPES[kind][3])
    if model: z["model"] = model
    for k, v in changes:
        z["set"][k] = v
    before = z["state"]; z["state"] = "drawing"; z["why"] = why or z["why"]; z["by"] = by or z.get("by", ""); save(DIR / name / f"{zid}.json", z); board(name)
    out = VAR / f"{name}~{zid}-{z['rev'] + 1}.gpkg"; VAR.mkdir(parents=True, exist_ok=True); out.unlink(missing_ok=True)
    try:
        notes = run(name, out, zid)
        p = Plan(base(name), SITE, out.stem); f, s = read("plan_features", path=out), read("plan_streets", path=out)
        z["result"], ids = measure(p, f, z); z["result"] |= gaps(p, ids); z["result"]["street_m"] = round(float(s.length.sum())); z["rev"] += 1; z["state"] = "done"
        z["log"].append({"rev": z["rev"], "type": z["type"], "model": z["model"], "set": dict(z["set"]), "why": why, "result": z["result"], "time": datetime.datetime.now().isoformat(timespec="seconds")})
        show_live(name, z, f, s)
    except Exception:
        z["state"] = before; raise
    finally:
        save(DIR / name / f"{zid}.json", z); board(name)
        out.unlink(missing_ok=True); out.with_suffix(".json").unlink(missing_ok=True)
    return z, notes


def shortcuts(p, most=45, far=150., least=2.2):
    """Явган холбоос: гудамжаар тойрох зам шулуун зайнаас least дахин урт цэгүүдийг барилга, үлдэх хашаа огтлохгүй шулуун замаар холбоно (үерийн зурвасыг ≤ 30 м явган гүүрээр). → шугамууд"""
    net = p.walk; land = p.zones.union_all().buffer(12); on = np.flatnonzero(sh.contains_xy(land, *net.xy.T)); keep = [on[0]]
    order = on[np.lexsort(net.xy[on].T)]; tree = cKDTree(net.xy[order]); used = np.zeros(len(order), bool); keep = []
    for k in range(len(order)):                                      # 20 м-ээс ойр зангилааг цөөлнө
        if not used[k]: keep.append(order[k]); used[tree.query_ball_point(net.xy[order[k]], 20.)] = True
    keep = np.array(keep); G = net.graph(); D = dijkstra(G, indices=keep, limit=2500.)[:, keep]; D[~np.isfinite(D)] = 2500.
    i, j = np.triu_indices(len(keep), 1); L = np.linalg.norm(net.xy[keep[i]] - net.xy[keep[j]], axis=1); ok = (L > 25) & (L < far) & (D[i, j] > least * L); i, j, L = i[ok], j[ok], L[ok]
    line = sh.linestrings(np.stack([net.xy[keep[i]], net.xy[keep[j]]], 1)); wall = sh.STRtree(np.r_[sh.buffer(p.bld.geometry.to_numpy(), 2.), sh.buffer(p.kept.geometry.to_numpy(), 2.)]); ok = np.ones(len(i), bool); ok[wall.query(line, predicate="intersects")[0]] = False
    free = sh.union_all([p.zones.union_all().buffer(1), sh.union_all(sh.buffer(p.roads.geometry.to_numpy(), 9.)), sh.union_all(sh.buffer(p.streets.geometry.to_numpy(), 9.))]); yard = sh.union_all(p.lots.geometry[p.lots.role != "res"].to_numpy()).buffer(-3); sh.prepare(free)
    ok &= sh.covers(free, line) & (sh.length(sh.intersection(line, p.flood)) <= 30) & ~sh.intersects(line, yard) & (np.abs(net.z[keep[i]] - net.z[keep[j]]) / L <= .12); i, j, L, line = i[ok], j[ok], L[ok], line[ok]
    w = np.zeros(len(keep)); np.add.at(w, cKDTree(net.xy[keep]).query(np.c_[p.bld.x, p.bld.y])[1], p.bld["pop"].to_numpy() + 30); near = np.exp(-np.linalg.norm(net.xy[keep][:, None] - net.xy[keep][None], axis=2) / 120) @ w; out = []
    while len(out) < most and len(i):
        gain = (D[i, j] / L - least).clip(0, 6) * (D[i, j] - L) * (near[i] + near[j]); k = int(gain.argmax())
        if gain[k] <= .02 * (out[0][1] if out else 0) or gain[k] <= 0: break
        out.append((line[k], gain[k])); a, b, l = i[k], j[k], L[k]; D = np.minimum(D, np.minimum(D[:, [a]] + l + D[[b]], D[:, [b]] + l + D[[a]]))
    u = lambda g: (lambda c: sh.linestrings([c[0] + (c[0] - c[1]) / g.length * .3, c[1] + (c[1] - c[0]) / g.length * .3]))(sh.get_coordinates(g))
    return [u(g) for g, _ in out]


def make(name):
    out = VAR / f"{name}.gpkg"
    if out.exists(): raise SystemExit(f"{name} хувилбар аль хэдийн байна.")
    notes = run(name, out); finish(name)
    return notes


def finish(name):
    """Хувилбарын файлаас явган холбоос, бүс бүрийн үзүүлэлт, шууд зургийг гаргана."""
    out = VAR / f"{name}.gpkg"; p = Plan(base(name), SITE, name); f, s = read("plan_features", path=out), read("plan_streets", path=out)
    way = shortcuts(p); gpd.GeoDataFrame({"len": sh.length(way)}, geometry=way, crs=CRS).to_file(out, layer="plan_paths", driver="GPKG")
    m = out.with_suffix(".json"); m.write_text(json.dumps({**json.loads(m.read_text(encoding="utf8")), "paths": len(way), "paths_m": round(float(np.sum(sh.length(way))))}, ensure_ascii=False, indent=1), encoding="utf8")
    for z in everyone(name):
        g = sh.from_wkt(z["wkt"]); z["result"], ids = measure(p, f, z); z["result"] |= gaps(p, ids); own = s[s.interpolate(.5, normalized=True).within(g)]
        z["result"]["street_m"] = round(float(own.length.sum())); z["rev"] += 1; z["state"] = "done"; save(DIR / name / f"{z['id']}.json", z); show_live(name, z, f, own)
    board(name)


def tell(z):
    c, r = z["context"], z.get("result")
    print(f"{z['id']} · {z['no']}. {z['name']} — {TYPES[z['type']][0]} · загвар {z['model']}")
    print(f"  газар {c['ha']} га, төлөвлөх {c['plan_ha']}, үер {c['flood_ha']}, эгц {c['steep_ha']}, дундаж налуу {c['slope']} %, гол зам {c['arterial_m']} м")
    print(f"  үлдэх: {c['kept'] or '—'} · {c['kept_hh']} өрх · 4+ давхар [бага, дунд, их] {c['kept_floors']} · 60 м доторх {c['near_floors']}")
    print("  2040: " + "; ".join(f"{n} {a} га, ≤{t} давхар, {d} хүн/га" for n, a, t, d in c["zone2040"]))
    print("  дүрэм: " + ", ".join(f"{k}={v}" for k, v in z["set"].items()))
    if r:
        print("  үр дүн: " + ", ".join(f"{k}={v}" for k, v in r.items()))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("cmd", choices=["zones", "derive", "fix", "norms", "show", "draw", "make", "net"]); a.add_argument("--name", required=True); a.add_argument("--zone"); a.add_argument("--domain", choices=["zoning", "transport", "prep", "water", "heat", "power", "corridor", "social", "green", "clearance", "cost", "check"]); a.add_argument("--run"); a.add_argument("--from", dest="src"); a.add_argument("--plan", choices=MODELS, default="soft"); a.add_argument("--hard", action="store_true"); a.add_argument("--embed", action="store_true", help="social: дутуу цэцэрлэгийг орон сууцны доод давхарт"); a.add_argument("--model", choices=["soft", "super", "local20", "terrain", "hybrid"])
    a.add_argument("--type", choices=list(TYPES)); a.add_argument("--set", nargs="*", default=[], metavar="НЭР=УТГА"); a.add_argument("--why", default=""); a.add_argument("--by", default="", help="зураг дээр гарах агентын нэр")
    a = a.parse_args(); known = {k for t in TYPES.values() for k in t[3]} | {"depth", "minBlock", "streetIn", "streetOut", "arterialM"}
    if a.cmd == "zones": zones(a.name); [tell(z) for z in everyone(a.name)]
    elif a.cmd == "derive": derive(a.name, a.src, a.plan); board(a.name)
    elif a.cmd == "fix": print(fix(a.name, a.run, a.src, a.hard))
    elif a.cmd == "norms": print(*norms(a.name, a.run))
    elif a.cmd == "show": [tell(z) for z in everyone(a.name) if a.zone in (None, z["id"])]
    elif a.cmd == "net": print(net(a.name, a.domain, a.run, a.by, ["--embed"] if a.embed else [])[-3500:])
    elif a.cmd == "make": print(*make(a.name), sep="\n"); [tell(z) for z in everyone(a.name)]
    else:
        ch = []
        for x in a.set:
            k, v = x.split("=", 1)
            if k not in known or (k in WORDS and v not in WORDS[k]): raise SystemExit(f"Буруу параметр: {x}. Зөвшөөрөх: {', '.join(sorted(known))}")
            ch.append((k, v if k in WORDS else int(float(v)) if float(v).is_integer() else float(v)))
        z, notes = draw(a.name, a.zone, a.model, a.type, ch, a.why, a.by); tell(z); print(*notes, sep="\n")
