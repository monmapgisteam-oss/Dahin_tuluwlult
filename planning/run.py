"""Бүх чиглэлийн тооцоог дарааллаар нь ажиллуулах, хүний шийдвэр бүртгэх, вэбэд гаргах.

  python -B planning/run.py --plan soft --site A                    # нэг хувилбар, бүх чиглэл
  python -B planning/run.py --plan soft --site A --only water heat  # зөвхөн сонгосон чиглэл
  python -B planning/run.py --all                                   # 5 загвар × 2 талбай, зэрэг
  python -B planning/run.py --compare [--site A]                    # загваруудыг чиглэл бүрээр харьцуулсан хүснэгт
  python -B planning/run.py --list                                  # ажлын хавтас дахь хувилбар бүрийн дүгнэлтийн тоо
  python -B planning/run.py --accept soft.A water 3 --who "Б. Болд, ус хангамжийн инженер" --why "…"
  python -B planning/run.py --web                                   # баталсан (байхгүй бол сүүлийн) хувилбарыг вэбэд гаргах

Ажил бүр outputs/agents/<run>/<загвар>.<талбай>/ хавтаст. Дахин ажиллуулахад шинэ дугаартай файл нэмэгдэнэ, хуучин нь үлдэнэ.
Шийдвэр: planning/decisions.jsonl — огноо, хэн, юуг, яагаад. Зөвхөн хүний хэлсэн шийдвэрийг бүртгэнэ.
"""
import argparse, datetime, importlib, json, shutil, sys, time, traceback
from collections import Counter
from concurrent.futures import ProcessPoolExecutor, as_completed

import norms
from lib import BAD, NAMES, NODATA, NONORM, OK, PLANS, ROOT, RUNS, SITES, Plan, call, fmt, latest

# Дараалал: сүүлийнх нь өмнөхийнхөө үр дүнг уншдаг
ORDER = ("zoning", "transport", "prep", "water", "heat", "power", "corridor", "social", "green", "clearance", "cost", "check")
LOG = ROOT / "planning/decisions.jsonl"
WEBOUT = ROOT / "web/public/agents"


def one(scen, site, variant, run, only):
    plan, out = Plan(scen, site, variant), []
    for d in ORDER:
        if only and d not in only:
            continue
        t = time.time()
        try:
            f, v = call(importlib.import_module(d).build, plan, run).save(run, quiet=True)
            c = Counter(x["verdict"] for x in json.loads(f.read_text(encoding="utf8"))["checks"])
            out.append((plan.key, d, v, c, time.time() - t, None))
        except Exception:
            out.append((plan.key, d, None, None, time.time() - t, traceback.format_exc()))
    return out


def run_all(jobs, run, only, workers=8):
    bad = 0
    with ProcessPoolExecutor(min(workers, len(jobs))) as ex:
        for f in as_completed([ex.submit(one, *j, run, only) for j in jobs]):
            for key, d, v, c, s, err in f.result():
                if err:
                    bad += 1; print(f"✗ {key} {d}: {err.strip().splitlines()[-1]}\n{err}")
                else:
                    print(f"  {key:12s} {d:10s} v{v}  {OK} {c[OK]:3d} · {BAD} {c[BAD]:2d} · {NODATA} {c[NODATA]:2d} · {NONORM} {c[NONORM]:2d}  ({s:.0f} с)", flush=True)
    return bad


# ── Хүний шийдвэр ──
def decisions():
    return [json.loads(x) for x in LOG.read_text(encoding="utf8").splitlines() if x.strip()] if LOG.exists() else []


def accept(run, key, domain, version, who, why):
    if latest(run, key, domain, version) is None:
        raise SystemExit(f"{run}/{key}/{domain}.v{version} алга")
    row = {"date": datetime.datetime.now().isoformat(timespec="minutes"), "run": run, "plan": key, "domain": domain, "version": version, "who": who, "why": why}
    with LOG.open("a", encoding="utf8", newline="\n") as f:
        f.write(json.dumps(row, ensure_ascii=False) + "\n")
    print("Бүртгэв:", row)


def chosen(key, domain, run):
    """Баталсан хувилбар → (үр дүн, шийдвэр); байхгүй бол тухайн ажлын сүүлийнх."""
    for d in reversed(decisions()):
        if (d["plan"], d["domain"]) == (key, domain):
            return latest(d["run"], key, domain, d["version"]), d
    return latest(run, key, domain), None


# ── Хүснэгт ──
def last_run():
    """Хамгийн сүүлд бичигдсэн ажил (dev-… нь хэрэгсэл хөгжүүлэх туршилт тул тооцохгүй)."""
    fs = [f for f in RUNS.glob("*/*/*.json") if not f.parts[-3].startswith("dev-")]
    if not fs:
        raise SystemExit("Ажил алга: эхлээд --all эсвэл --plan-аар ажиллуулна")
    return max(fs, key=lambda f: f.stat().st_mtime).parts[-3]


def listing(run):
    for k in sorted((RUNS / run).iterdir()):
        print(f"\n{k.name}")
        for d in ORDER:
            r = latest(run, k.name, d)
            if r:
                c = Counter(x["verdict"] for x in r["checks"])
                print(f"  {d:10s} v{r['version']}  {OK} {c[OK]} · {BAD} {c[BAD]} · {NODATA} {c[NODATA]} · {NONORM} {c[NONORM]} · асуулт {len(r['questions'])}")


def compare(run, site):
    for d in ORDER:
        rs = {s: latest(run, f"{s}.{site}", d) for s in PLANS}
        rs = {s: r for s, r in rs.items() if r}
        if not rs:
            continue
        print(f"\n{next(iter(rs.values()))['title']}\n  {'':44s}" + "".join(f"{NAMES[s]:>17s}" for s in rs))
        for i, k in enumerate(next(iter(rs.values()))["kpi"]):
            row = [next((q["value"] for q in r["kpi"] if q["key"] == k["key"]), None) for r in rs.values()]
            print(f"  {(k['label'] + ', ' + k['unit'])[:44]:44s}" + "".join(f"{fmt(v):>17s}" for v in row))
        print(f"  {'Зөрсөн шалгуур':44s}" + "".join(f"{sum(c['verdict'] == BAD for c in r['checks']):>17d}" for r in rs.values()))


# ── Вэб ──
def _round(c):
    return [round(x, 6) for x in c] if c and isinstance(c[0], (int, float)) else [_round(x) for x in c]


def web(run):
    """web/public/agents: index.json — хувилбар × чиглэлийн товч; refs.json — дурдсан заалт, олон улсын жишгийн бичвэр;
    <хувилбар>/<чиглэл>.json — дэлгэрэнгүй; <хувилбар>/<чиглэл>.geojson — зургийн давхарга. Өмнөхийг бүхэлд нь солино."""
    dump = lambda f, d: f.write_text(json.dumps(d, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
    idx, cids, bids, runs = {"order": list(ORDER), "titles": {}, "plans": {}}, set(), set(), []
    for key in (f"{s}.{t}" for s in PLANS for t in SITES):
        for d in ORDER:
            r, dec = chosen(key, d, run)
            if r:
                runs.append((key, d, r, {k: dec[k] for k in ("date", "who", "why")} if dec else None))
    if not runs:
        raise SystemExit(f"{run}: гаргах үр дүн алга")
    shutil.rmtree(WEBOUT, ignore_errors=True)
    for key, d, r, dec in runs:
        out, f = WEBOUT / key, r.pop("_file"); out.mkdir(parents=True, exist_ok=True)
        r |= {"accepted": dec} if dec else {}
        c = Counter(x["verdict"] for x in r["checks"])
        idx["titles"][d] = r["title"]
        idx["plans"].setdefault(key, {})[d] = {"version": r["version"], "created": r["created"], "count": {v: c[v] for v in (OK, BAD, NODATA, NONORM)},
                                               "questions": len(r["questions"]), "kpi": r["kpi"], **({"accepted": dec} if dec else {})}
        cids |= {x["clause"] for x in r["checks"] if x["clause"]}; bids |= {x["bench"] for x in r["world"]}
        memo, g = f.with_suffix(".md"), f.with_suffix(".geojson")
        dump(out / f"{d}.json", {k: v for k, v in r.items() if k not in ("args", "quantities", "tool")} | ({"memo": memo.read_text(encoding="utf8")} if memo.exists() else {}))
        if g.exists():
            fc = json.loads(g.read_text(encoding="utf8"))
            for x in fc["features"]:
                x["geometry"]["coordinates"] = _round(x["geometry"]["coordinates"])       # 0.1 м
                x["properties"] = {k: v for k, v in x["properties"].items() if k not in ("n0", "n1")}
            dump(out / f"{d}.geojson", fc)
    dump(WEBOUT / "index.json", idx)
    dump(WEBOUT / "refs.json", {"clauses": {i: {k: norms.clause(i)[k] for k in ("code", "clause", "page", "meaning", "quote")} for i in sorted(cids)},
                                "benches": {i: {"lesson": norms.bench(i)["lesson"]} for i in sorted(bids)}})
    size = sum(f.stat().st_size for f in WEBOUT.rglob("*") if f.is_file()) / 1e6
    print(f"{len(idx['plans'])} хувилбар, {len(runs)} тооцоо, {len(cids)} заалт, {len(bids)} жишиг, {size:.1f} МБ → {WEBOUT.relative_to(ROOT).as_posix()}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--plan", choices=PLANS); p.add_argument("--site", choices=SITES, default="A"); p.add_argument("--variant")
    p.add_argument("--all", action="store_true"); p.add_argument("--only", nargs="*", choices=ORDER, default=[])
    p.add_argument("--run"); p.add_argument("--list", action="store_true"); p.add_argument("--compare", action="store_true"); p.add_argument("--web", action="store_true")
    p.add_argument("--accept", nargs=3, metavar=("ХУВИЛБАР", "ЧИГЛЭЛ", "ДУГААР")); p.add_argument("--who"); p.add_argument("--why")
    a = p.parse_args()
    if a.accept:
        if not (a.who and a.why):
            p.error("--who (хэн шийдсэн), --why (яагаад) хоёрыг заавал бичнэ")
        accept(a.run or last_run(), a.accept[0], a.accept[1], int(a.accept[2].lstrip("v")), a.who, a.why)
    elif a.list:
        listing(a.run or last_run())
    elif a.compare:
        compare(a.run or last_run(), a.site)
    elif a.web:
        web(a.run or last_run())
    elif a.all or a.plan:
        run = a.run or datetime.date.today().isoformat()
        jobs = [(s, t, None) for s in PLANS for t in SITES] if a.all else [(a.plan, a.site, a.variant)]
        sys.exit(1 if run_all(jobs, run, a.only) else 0)
    else:
        p.print_help()
