"""Агентуудын хамтын ширээ: бүсчилсэн төлөвлөлтийг агент бүр өөрийн хуулбар дээр өөрчилж, шалгаж, болсон бол нэгтгэнэ.

  python -B planning/team.py start --name T --from B                  # B хувилбарын хуулбар: зөвхөн энд туршина, хэрэглэгчийн зураг өөрчлөгдөхгүй
  python -B planning/team.py show  --name T [--zone z05]              # бүс бүр: төрөл, дүрэм, үлдэх барилга, налуу, 2040 оны бүс, үр дүн; сургууль, цэцэрлэг, хүрээлэнгийн байрлал
  python -B planning/team.py zone  --name T --zone z05 --by up-planner [--type infill] [--set floorsMax=4 com=1 housing=0 fill=0] --why "…"
  python -B planning/team.py edit  --name T --by up-social --do X,Y,drop X,Y,low … --why "…"      # drop хасах, low/up давхар −1/+1, com доод давхар үйлчилгээ, work бүхэлд нь үйлчилгээ, cut гудамж хасах, slide:dx:dy гудамжийг м-ээр шилжүүлэх (координат нь шилжихээс өмнөх), wide:9.5 гудамжны өргөн м (координат нь одоогийн байрлал)
  python -B planning/team.py place --name T --by up-social --place '{"role":"kinder","x":…,"y":…,"length":80,"width":50,"angle":12,"blen":44,"bwid":20,"floors":2}' --why "…"
                                     # role: school, kinder, park (барилгагүй), off (x,y дээрх сургууль, цэцэрлэг, хүрээлэнг авна). bx,by — барилгын төв (өгөхгүй бол талбайн төв). angle — зүүнээс цагийн зүүний эсрэг, градус
  python -B planning/team.py undo  --name T                           # сүүлийн өөрчлөлтийг буцаана
  python -B planning/team.py build --name T                           # төлөвлөгөөг дахин гаргаж, айл, барилгын тоог хэвлэнэ (≈15 с)
  python -B planning/team.py check --name T --domains social,green    # тухайн чиглэлийн тооцоо; зөрчил бүрийн байрлал (x,y) хамт гарна
  python -B planning/team.py merge --name B --from T --by up-social   # T дээр энэ агентын хийсэн өөрчлөлтийг B-д нэмнэ (дараа нь B-г build)

Координат EPSG:32648, м. Барилгыг төвийн координатаар нь заана (check, show-ийн гаргасан тоогоор). Нормын хатуу хязгаар (гол зам 50 м, галын ба цонхны зай, 2040 оны давхар, хориглосон бүс) build дотор ямагт үйлчилнэ.
"""
import argparse, datetime, json, pathlib, shutil, subprocess, sys, tempfile, threading
from concurrent.futures import ThreadPoolExecutor

import adopt as A, districts as D, numpy as np, shapely as sh
from lib import ROOT, RUNS, Plan, read

BY = {"zoning": "up-planner", "transport": "up-transport", "prep": "up-prep", "water": "up-water", "heat": "up-heat", "power": "up-power", "corridor": "up-transport", "social": "up-social", "green": "up-green", "clearance": "up-clearance", "cost": "up-cost", "check": "up-checker"}
WAVES = [["zoning", "transport", "prep"], ["water", "heat", "power"], ["social", "green", "clearance"], ["corridor"], ["cost"], ["check"]]
HOME = D.LIVE
fit = lambda n: json.loads((D.DIR / n / "fit.json").read_text(encoding="utf8"))


def desk(name):
    """Хуулбарын зургийг хэрэглэгчийн хуудаснаас тусад нь бичнэ; fit.live бол 05-ын зурагт шууд гарна."""
    if not fit(name).get("live"): D.LIVE = pathlib.Path(tempfile.gettempdir()) / "plan-desk" / name; D.LIVE.mkdir(parents=True, exist_ok=True)


def act(name, by, why, step):
    """Өөрчлөлт бүрийг хэн, яагаад хийсэнтэй нь дарааллаар хадгална; төлөвийг эхнээс нь дахин бодно."""
    f = fit(name); f.setdefault("steps", []).append({"by": by, "why": why, "time": datetime.datetime.now().isoformat(timespec="milliseconds"), **step}); settle(name, f)
    if f.get("live"):      # өөрчилж буй бүс build хүртэл зураг дээр анивчина
        at = [sh.Point(q[0], q[1]) for q in step.get("edits", [])] + [sh.Point(q["x"], q["y"]) for q in step.get("places", [])]
        for z in D.everyone(name):
            if z["id"] == step.get("zone") or (at and any(sh.from_wkt(z["wkt"]).contains(p) for p in at)): D.save(D.DIR / name / f"{z['id']}.json", {**z, "state": "drawing", "by": by})
    tell(name)


def tell(name, by="", text=""):
    """Хэрэглэгчийн зураг дээрх агентын тэмдэглэлийг шинэчилнэ: text — яг одоо хийж буй зүйл, хоосон бол дууссан."""
    f = fit(name); root = name if f.get("live") else f.get("from"); now = D.DIR / name / "now.json"
    if text: D.save(now, {"by": by or (f.get("steps") or [{"by": "up-planner"}])[-1]["by"], "text": text})
    else: now.unlink(missing_ok=True)
    if root and fit(root).get("live"):
        here = D.LIVE; D.LIVE = HOME
        try: D.board(root)
        finally: D.LIVE = here


def settle(name, f):
    f.setdefault("base", {"edits": f["edits"], "places": f.get("places", []), "zones": {z["id"]: {k: z[k] for k in ("type", "set", "why", "by") if k in z} for z in D.everyone(name)}})
    f["edits"], f["places"] = list(f["base"]["edits"]), list(f["base"]["places"]); zs = {k: json.loads(json.dumps(v)) for k, v in f["base"]["zones"].items()}
    for s in f["steps"]:
        f["edits"] += s.get("edits", []); f["places"] += s.get("places", [])
        if "zone" in s: z = zs[s["zone"]]; z["type"] = s.get("type") or z["type"]; z["set"] = {**z["set"], **s.get("set", {})}; z["why"], z["by"] = s["why"], s["by"]
    for z in D.everyone(name): D.save(D.DIR / name / f"{z['id']}.json", {**z, **zs[z["id"]]})
    D.save(D.DIR / name / "fit.json", f)


def start(name, src):
    if (D.DIR / name).exists(): raise SystemExit(f"{name} аль хэдийн байна")
    (D.DIR / name).mkdir(parents=True)
    for q in [*(D.DIR / src).glob("z*.json"), D.DIR / src / "fit.json"]: shutil.copy(q, D.DIR / name / q.name)
    f = fit(name); f["live"] = False; f["from"] = src; f["had"] = len(f.get("steps", [])); D.save(D.DIR / name / "fit.json", f)
    for e in (".gpkg", ".json"): shutil.copy(D.VAR / f"{src}{e}", D.VAR / f"{name}{e}")


def build(name):
    f = fit(name); desk(name); log = A.adopt(name, f["src"], f["plan"], [tuple(e) for e in f["edits"]], f.get("places", [])); D.finish(name); zs = D.everyone(name); t = lambda k: sum(z["result"][k] for z in zs)
    print(name, {k: t(k) for k in ("hh", "bld", "work", "school", "kinder")}, log); print(" ".join(f"{z['id']}:{z['result']['hh']}/{z['result']['bld']}" for z in zs))


def where(p, c, n=14):
    """Зөрчсөн объектуудын байрлал."""
    b, l = p.bld.set_index("id"), p.lots.set_index(p.lots.lot.astype(str)); out = []
    for w in [x for w in c["where"] for x in str(w).split(" – ")]:
        if w in b.index: out.append(f"{w}({b.x[w]:.2f},{b.y[w]:.2f} {b.role[w]} {int(b.floors[w])}д {b.hh[w]:.0f}айл)")
        elif w.startswith("Ш") and w[1:].isdigit() and int(w[1:]) <= len(p.streets): q = p.streets.geometry.iloc[int(w[1:]) - 1].interpolate(.5, normalized=True); out.append(f"{w}({q.x:.2f},{q.y:.2f} гудамж)")
        elif w in l.index: q = l.geometry[w]; q = q.iloc[0] if hasattr(q, "iloc") else q; out.append(f"талбай{w}({q.centroid.x:.0f},{q.centroid.y:.0f})")
        else: out.append(w)
    return " ".join(out[:n]) + (f" … +{len(out) - n}" if len(out) > n else "")


def check(name, domains):
    desk(name); lock = threading.RLock(); save, board = D.save, D.board
    def locked(fn):
        def go(*a):
            with lock: return fn(*a)
        return go
    D.save, D.board = locked(save), locked(board); run = f"team-{name}"
    def one(d):
        try: D.net(name, d, run, BY[d], ["--embed"] if d == "social" else []); return None
        except SystemExit as e: return f"{d}: АЛДАА {str(e)[-500:]}"
    for w in [[d for d in w if d in domains] for w in WAVES]:
        with ThreadPoolExecutor(3) as ex: [print(e) for e in ex.map(one, w) if e]
    if len(domains) >= 9: print("нийцсэн, зөрсөн, зөвлөмж зөрсөн:", D.norms(name, run))
    p = Plan(D.base(name), D.SITE, name)
    for d in domains:
        fs = sorted((RUNS / run / f"{D.base(name)}.{D.SITE}+{name}").glob(f"{d}.v*.json"), key=lambda q: q.stat().st_mtime)
        if not fs: continue
        cs = json.loads(fs[-1].read_text(encoding="utf8"))["checks"]; print(f"── {d}: нийцсэн {sum(c['verdict'] == 'Нийцсэн' for c in cs)}, зөрсөн {sum(c['verdict'] == 'Зөрсөн' for c in cs)} · {fs[-1].relative_to(ROOT)}")
        for c in cs:
            if c["verdict"] == "Зөрсөн": print(f"  {'ЗААВАЛ' if c['mandatory'] else 'зөвлөмж'} {c['title']}: {c['value']} (хязгаар {c['limit']} {c.get('unit', '')}, {c['ref']}) зөрсөн {c['n_bad']}/{c.get('total')}: {where(p, c)}")


def merge(name, src, by):
    f, g = fit(name), fit(src); new = [s for s in g.get("steps", [])[g.get("had", 0):] if s["by"] == by]
    f.setdefault("steps", []).extend(new); settle(name, f); print(f"{len(new)} өөрчлөлт нэмэгдлээ")


def show(name, zone):
    for z in D.everyone(name):
        if zone in (None, z["id"]): D.tell({**z, "model": z["type"]}); print("  шалтгаан:", z["why"] or "—", "· хийсэн:", z.get("by") or "—")
    p = Plan(D.base(name), D.SITE, name); f = read("plan_features", path=D.VAR / f"{name}.gpkg"); print("Сургууль, цэцэрлэг, том хүрээлэн:")
    for r in f[((f.kind == "lot") & f.role.isin(["school", "kinder"])) | ((f.role == "park") & (f.geometry.area > 5000))].itertuples(): print(f"  {r.role} ({r.geometry.centroid.x:.0f},{r.geometry.centroid.y:.0f}) {r.geometry.area:.0f} м² {r.dz}")
    for s in fit(name).get("steps", []): print("  алхам", s["by"], s.get("zone", ""), s.get("type") or "", s.get("set") or "", f"засвар {len(s.get('edits', []))}", [q["role"] for q in s.get("places", [])], "—", s["why"])


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8"); a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    a.add_argument("cmd", choices=["start", "show", "zone", "edit", "place", "undo", "build", "check", "merge"]); a.add_argument("--name", required=True); a.add_argument("--from", dest="src"); a.add_argument("--zone"); a.add_argument("--type", choices=list(D.TYPES)); a.add_argument("--set", nargs="*", default=[]); a.add_argument("--do", nargs="*", default=[])
    a.add_argument("--place", nargs="*", default=[]); a.add_argument("--why", default=""); a.add_argument("--by", default=""); a.add_argument("--domains", default=",".join(BY)); a = a.parse_args()
    if a.cmd in ("zone", "edit", "place", "merge") and (a.by not in BY.values() or (a.cmd != "merge" and not a.why)): raise SystemExit("--by up-…, --why заавал")
    if a.cmd == "start": start(a.name, a.src)
    elif a.cmd == "show": show(a.name, a.zone)
    elif a.cmd == "zone":
        t = {k: int(v) for k, v in (x.split("=", 1) for x in a.set)}
        if set(t) - {"floorsMax", "com", "housing", "fill"}: raise SystemExit("--set: floorsMax, com, housing, fill")
        act(a.name, a.by, a.why, {"zone": a.zone, "type": a.type, "set": t})
    elif a.cmd == "edit":
        e = [(float(x), float(y), do) for x, y, do in (q.split(",") for q in a.do)]
        if {q[2].split(":")[0] for q in e} - {"drop", "low", "up", "com", "work", "cut", "slide", "wide"}: raise SystemExit("--do: X,Y,drop|low|up|com|work|cut|slide:dx:dy|wide:m")
        act(a.name, a.by, a.why, {"edits": e})
    elif a.cmd == "place": act(a.name, a.by, a.why, {"places": [json.loads(q) for q in a.place]})
    elif a.cmd == "undo":
        f = fit(a.name); print("буцаасан:", f["steps"].pop()["why"]); settle(a.name, f)
        for z in D.everyone(a.name): D.save(D.DIR / a.name / f"{z['id']}.json", {**z, "state": "done"})
        tell(a.name)
    elif a.cmd in ("build", "check"):
        tell(a.name, a.by, "Төлөвлөгөөг дахин гаргаж байна" if a.cmd == "build" else "Нормоор шалгаж байна")
        try: build(a.name) if a.cmd == "build" else check(a.name, a.domains.split(","))
        finally: tell(a.name)
    else: merge(a.name, a.src, a.by)
