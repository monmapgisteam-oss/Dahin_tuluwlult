"""Туршилтын хувилбар: загварын параметрийг өөрчилж төлөвлөлтийг дахин үүсгэнэ. Үндсэн 5 загвар, вэбийн өгөгдөл хөндөгдөхгүй.

  python -B planning/variant.py --plan soft --site A --name soft-7d --set floorsHigh=7 blockW=80 --why "…"
  python -B planning/variant.py --list            # хийсэн туршилтууд
  python -B planning/variant.py --params soft     # өөрчилж болох параметр, одоогийн утга

Дараа нь аль ч хэрэгсэлд --variant soft-7d гэж өгвөл тэр хувилбарыг тооцно.
Гаралт: outputs/agents/variants/<нэр>.gpkg, .json (юу өөрчилсөн, яагаад). Нэр давхцвал дарж бичихгүй, алдаа өгнө.
Газар, чөлөөлөх объект, хадгалах барилга, одоогийн зам өөрчлөгдөхгүй: тэдгээр нь «Бэлтгэл» табын шийдвэр.
"""
import argparse, datetime, json, os, pathlib, subprocess, sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
DIR = ROOT / "outputs/agents/variants"
P = json.loads((ROOT / "web/src/config/params.json").read_text(encoding="utf8"))
SC, SV = P["scenario"], P["service"]
# Гудамжны дүрэм (бүх загварт нийтлэг). Газрын хүрээ тогтоодог бусад land параметрийг эндээс өөрчлөхгүй.
STREET = ("edgeM", "reachM", "minStreetM", "linkMinM", "linkMaxM", "junctionDegMin", "junctionGapM", "accessM", "accessMinM2", "accessMaxM", "throughMaxM",
          "accessStreetM", "farBuildM", "floodCrossM", "steepCrossM")


def params(plan):
    """{богино нэр: (params.json доторх зам, одоогийн утга)}"""
    out = {k: (f"scenario.{plan}.{k}", v) for k, v in SC[plan].items()}
    out |= {k: (f"scenario.{k}.{plan}", SC[k][plan]) for k in ("parkShare", "lowRiseFloors")}
    out |= {k: (f"service.{k}.{plan}", SV[k][plan]) for k in ("schoolLotM2", "schoolSeats", "schoolFp", "schoolFloors")}
    out |= {k: (f"service.{k}", SV[k]) for k in ("kinderPer1000", "schoolPer1000", "kinderSeats", "kinderFp")}
    out |= {k: (f"scenario.{k}", SC[k]) for k in ("slopeLowRise", "suitFull")}
    return out | {k: (f"scenario.land.{k}", SC["land"][k]) for k in STREET}


def make(plan, site, name, changes, why=""):
    """→ gpkg зам. changes: {богино нэр: тоо}"""
    known = params(plan)
    bad = [k for k in changes if k not in known]
    if bad:
        raise SystemExit(f"Ийм параметр алга: {', '.join(bad)}. Жагсаалт: --params {plan}")
    DIR.mkdir(parents=True, exist_ok=True)
    out = DIR / f"{name}.gpkg"
    if out.exists():
        raise SystemExit(f"{name} гэсэн туршилт аль хэдийн байна. Өөр нэр өгнө үү.")
    tmp = DIR / f"{name}.tmp.gpkg"; tmp.unlink(missing_ok=True)
    job = {"plan": plan, "site": site, "out": str(tmp), "set": {known[k][0]: v for k, v in changes.items()}}
    r = subprocess.run([sys.executable, "-B", str(ROOT / "analysis/05_scenarios.py")], cwd=ROOT, capture_output=True, text=True, encoding="utf8", errors="replace",
                       env={**os.environ, "PLAN_VARIANT": json.dumps(job), "PYTHONIOENCODING": "utf8"})
    if r.returncode or not tmp.exists():
        tmp.unlink(missing_ok=True)
        raise SystemExit("Туршилтын хувилбар үүссэнгүй:\n" + (r.stdout + r.stderr)[-1500:])
    tmp.rename(out)
    meta = {"name": name, "plan": plan, "site": site, "changes": {k: [known[k][1], v] for k, v in changes.items()}, "why": why,
            "notes": [ln.strip() for ln in r.stdout.splitlines() if ln.strip().startswith("!")], "created": datetime.datetime.now().isoformat(timespec="minutes")}
    out.with_suffix(".json").write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf8")
    return out


def number(s):
    v = float(s)
    return int(v) if v.is_integer() else v


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--plan", choices=list(SC["lowRiseFloors"])); p.add_argument("--site", choices=["A", "B"], default="A")
    p.add_argument("--name"); p.add_argument("--set", nargs="*", default=[], metavar="НЭР=ТОО"); p.add_argument("--why", default="")
    p.add_argument("--list", action="store_true"); p.add_argument("--params", metavar="ЗАГВАР")
    a = p.parse_args()
    if a.params:
        for k, (path, v) in params(a.params).items():
            print(f"  {k} = {v}   ({path})")
    elif a.list:
        for f in sorted(DIR.glob("*.json")):
            m = json.loads(f.read_text(encoding="utf8"))
            print(f"  {m['name']}: {m['plan']}.{m['site']} · " + ", ".join(f"{k} {o}→{n}" for k, (o, n) in m["changes"].items()) + f" · {m['why']}")
    elif a.plan and a.name and a.set:
        f = make(a.plan, a.site, a.name, {k: number(v) for k, v in (x.split("=", 1) for x in a.set)}, a.why)
        print(f"→ {f.relative_to(ROOT).as_posix()}")
        print(*json.loads(f.with_suffix('.json').read_text(encoding='utf8'))["notes"], sep="\n")
    else:
        p.error("--plan, --name, --set гурвыг өгнө (эсвэл --list, --params)")
