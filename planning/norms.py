"""Норм, дүрмийн сан — бүх агент, хэрэгсэл нормын утгыг ЭНДЭЭС авна.

  python planning/norms.py find "хүн/га" [БНбД30-01-04]   # бичвэрээс хайх (файл, хуудас, мөр)
  python planning/norms.py page БНбД30-01-04 28 [30]       # хуудсыг бичвэрээр унших
  python planning/norms.py png  БНбД30-01-04 28            # хуудсыг зураг болгох (хүснэгт, скан)
  python planning/norms.py show power [pw.apt_load|--all]  # тооцоонд орсон заалт бүтнээр, бусад нь нэг мөрөөр; нэг заалт эшлэлтэй нь
  python planning/norms.py gaps power                      # норм хоорондын зөрүү, олдоогүй тоо, эргэлзээтэй хэвлэл
  python planning/norms.py check [power …]                 # эшлэл бүрийг эх бичвэртэй тулгах
  python planning/norms.py world transport [id]            # олон улсын жишиг, туршлага: тоо, сургамж, эх сурвалж
  python planning/norms.py law 11219                       # legalinfo.mn-ээс хуулийн бичвэр татах (lawId)
  python planning/norms.py sync                            # албан бүртгэл, PDF-ийг mcis.gov.mn-ээс татаж бичвэр гаргах;
                                                           # бүртгэлд юу өөрчлөгдсөнийг хэвлэнэ (улиралд нэг удаа)

Заалтын файл: planning/norms/<чиглэл>.json — {"clauses": [...], "gaps": [...]}.
Олон улсын жишиг: planning/benchmarks/<чиглэл>.json — {"benchmarks": [...], "synthesis": [...]}. Жишиг бол НОРМ БИШ, харьцуулах цэг.
Эх PDF, бичвэр data/norms-д (git-д орохгүй). Байхгүй бол `sync` ажиллуулна (≈400 МБ).

Эх сурвалжийн зэрэг:  А — албан бичвэрээс шууд уншсан, эшлэл нь машинаар тулгагдсан
                      Б — скан хуудсыг нүдээр уншсан, эсвэл OCR — ашиглахын өмнө эхээс нь дахин харах
                      В — хүчинтэй боловч уншаагүй / эх нь олдоогүй → тоо бичихгүй, дүгнэлт «Норм уншаагүй»
"""
import functools, json, pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
LIB = ROOT / "data/norms"
DB = ROOT / "planning/norms"
WORLD = ROOT / "planning/benchmarks"
SITE = "https://mcis.gov.mn"
GRADES = {"А", "Б", "В"}
NEED = {"id", "doc", "code", "clause", "page", "quote", "value", "unit", "meaning", "grade"}


# ── Заалтын сан (хэрэгслүүд эндээс уншина) ──
def load(domain=None):
    """{id: заалт}. domain=None бол бүх чиглэл."""
    out = {}
    for f in sorted(DB.glob("*.json")):
        if domain and f.stem != domain:
            continue
        for c in json.loads(f.read_text(encoding="utf8")).get("clauses", []):
            if c["id"] in out:
                raise ValueError(f"Заалтын id давхардсан: {c['id']} ({f.name})")
            out[c["id"]] = {**c, "domain": f.stem}
    return out


_all = None


def clause(cid):
    global _all
    _all = _all if _all is not None else load()
    return _all[cid]


def value(cid):
    """Нормын тоон утга. Зэрэг В бол тоо байхгүй тул алдаа өгнө."""
    c = clause(cid)
    if c["grade"] == "В" or c["value"] is None:
        raise ValueError(f"{cid}: норм уншаагүй (зэрэг {c['grade']})")
    return c["value"]


@functools.lru_cache(1)
def _world():
    return {b["id"]: b for f in sorted(WORLD.glob("*.json")) for b in json.loads(f.read_text(encoding="utf8"))["benchmarks"]}


def bench(bid):
    """Олон улсын жишиг: place, facts, source, url, lesson, apply, limits."""
    return _world()[bid]


def fact(bid, what):
    """Жишгийн тоо: `what` гэсэн хэсэг бичвэр нэрэнд нь орсон үзүүлэлтийн утга."""
    v = [f["value"] for f in bench(bid)["facts"] if what.lower() in f["what"].lower()]
    if len(v) != 1:
        raise KeyError(f"{bid}: «{what}» гэсэн үзүүлэлт {len(v)} олдлоо")
    return v[0]


# ── Эх бичвэр ──
def pages(doc):
    """[(хуудас, бичвэр)]"""
    t = (LIB / "txt" / f"{doc}.txt").read_text(encoding="utf8")
    p = re.split(r"\n===== х\. (\d+) =====\n", t)
    return [(int(p[i]), p[i + 1]) for i in range(1, len(p) - 1, 2)]


def norm(s):
    """Тулгалтад: зай, таслал зураас, мөр шилжилт, хашилтын ялгааг арилгана."""
    s = re.sub("[\u00ad\u200b\ufffe\ufeff]", "", s)          # далд таслах, зайн тэмдэг
    s = re.sub(r"[-‐‑–—]\s*\n\s*", "", s)
    s = s.translate(str.maketrans("“”„«»‘’`´–—‐‑−", "\"\"\"\"\"''''-----"))
    return re.sub(r"\s+", "", s).lower()


def quote_ok(doc, page, quote):
    """Эшлэл тухайн хуудсанд (хуудас дамнасан бол дараагийнхад үргэлжилж) байгаа эсэх."""
    ps = dict(pages(doc))
    if page not in ps:
        return False
    text = norm(ps[page] + "\n" + ps.get(page + 1, ""))
    # «…» нь алгассан хэсэг: хэсэг бүр дарааллаараа байх ёстой
    i = 0
    for part in re.split(r"\s*(?:…|\.\.\.|\[…\])\s*", quote):
        k = norm(part)
        if not k:
            continue
        j = text.find(k, i)
        if j < 0:
            return False
        i = j + len(k)
    return i > 0


def check(domains):
    """Заалт бүр: шаардлагатай талбар, зэрэг, id давхцал, эшлэл. Алдааны тоог буцаана."""
    bad = n = 0
    seen = {}
    for f in sorted(DB.glob("*.json")):
        d = json.loads(f.read_text(encoding="utf8"))
        for c in d.get("clauses", []):
            if c.get("id") in seen:
                print(f"✗ {f.stem}: id давхардсан {c.get('id')} ({seen[c['id']]})"); bad += 1
            seen[c.get("id")] = f.stem
        if domains and f.stem not in domains:
            continue
        for c in d.get("clauses", []):
            n += 1
            miss = NEED - set(c)
            err = []
            if miss: err.append(f"талбар дутуу {sorted(miss)}")
            if c.get("grade") not in GRADES: err.append(f"зэрэг {c.get('grade')!r}")
            if c.get("grade") == "В":
                if c.get("value") is not None: err.append("В зэрэгтэй заалтад тоо бичсэн")
            elif not miss:
                if not (LIB / "pdf" / f"{c['doc']}.pdf").exists() and not (LIB / "law" / f"{c['doc']}.txt").exists():
                    err.append(f"эх файл алга: {c['doc']}")
                elif c["grade"] == "А" and len(norm(c["quote"])) < 12:
                    err.append("эшлэл хэт богино")
                elif c["grade"] == "А" and not (law_ok(c) if c["doc"].isdigit() else quote_ok(c["doc"], c["page"], c["quote"])):
                    err.append(f"эшлэл х.{c['page']}-д олдсонгүй: {c['quote'][:80]!r}")
            if err:
                bad += 1
                print(f"✗ {f.stem}:{c.get('id')} — {'; '.join(err)}")
    for f in sorted(WORLD.glob("*.json")):
        if domains and f.stem not in domains:
            continue
        for b in json.loads(f.read_text(encoding="utf8"))["benchmarks"]:
            n += 1
            miss = [k for k in ("id", "place", "facts", "source", "url", "quote", "lesson", "limits") if not b.get(k)]
            if miss or not b["url"].startswith("http"):
                bad += 1
                print(f"✗ {f.stem}: олон улсын жишиг {b.get('id')} — дутуу: {', '.join(miss) or 'url'}")
    print(f"{n} бичлэг шалгав, {bad} зөрчил")
    return bad


def law_ok(c):
    """Хууль (legalinfo.mn-ийн бичвэр, хуудасгүй): эшлэл бичвэрт байгаа эсэх."""
    t = norm((LIB / "law" / f"{c['doc']}.txt").read_text(encoding="utf8"))
    i = 0
    for part in re.split(r"\s*(?:…|\.\.\.|\[…\])\s*", c["quote"]):
        j = t.find(norm(part), i)
        if j < 0:
            return False
        i = j + len(norm(part))
    return i > 0


def find(pat, docs):
    rx = re.compile(pat, re.I)
    fs = sorted((LIB / "txt").glob("*.txt"))
    for f in fs:
        if docs and not any(d in f.stem for d in docs):
            continue
        for p, t in pages(f.stem):
            for ln in t.split("\n"):
                if rx.search(ln):
                    print(f"{f.stem} х.{p}: {ln.strip()[:220]}")
    for f in sorted((LIB / "law").glob("*.txt")):
        if docs and f.stem not in docs:
            continue
        for i, ln in enumerate(f.read_text(encoding="utf8").split("\n"), 1):
            if rx.search(ln):
                print(f"хууль {f.stem} мөр {i}: {ln.strip()[:260]}")


def png(doc, page, scale=2.0):
    import pypdfium2 as pdfium
    out = LIB / "png"; out.mkdir(exist_ok=True)
    f = out / f"{doc}_{page}.png"
    pdfium.PdfDocument(str(LIB / "pdf" / f"{doc}.pdf"))[page - 1].render(scale=scale).to_pil().save(f)
    print(f)


# ── Татах, бичвэр гаргах ──
# Агентуудын ашиглах норм (албан бүртгэлийн дугаараар) ба бүртгэлээс гадуурх албан гарын авлага
WANT = """30-01-04 30-101-05 30-103-21 30-201-09 30-202-11 30-102-11 14-102-19 23-04-07 3.01.06-90 22-04-16 22-01-21 31-118-15 21-02-02 21-01-02
32-04-06 32-01-07 32-101-17 21-05-10 35-01-22 43-101-03 43-101-14 43-102-26 43-108-24 41-01-11 41-05-18 41-02-13 41-102-11 41-103-11 25-01-20 23-01-09 23-103-10
40-01-14 40-02-16 40-04-16 40-05-16 40-102-06 42-01-19 31-24-22 31-25-22 31-22-21 31-115-11 31-113-11 31-03-03 33-01-03 33-10-25 22-102-18
81-95-12 81-106-16 81-16-20 13-104-20 20-101-12 25-102-24
31-110-11 23-104-15 II-66-88 31-04-03 21-07-14 32-02-00 20-201-00 31-09-07""".split()
EXTRA = {
    "ГА-1_нэгдсэн-зарчим": "process/202301/file_1672881425561560_162126263699813.pdf",
    "ГА-2_барилгажсан-нутаг": "process/202301/file_1672881769220371_162126263699813.pdf",
    "ГА-3_барилгажаагүй-нутаг": "process/202301/file_1672881604018039_162126263699813.pdf",
    "ГА-5_төсөл-боловсруулах": "process/202302/file_1676365334879201_162126263699813.pdf",
    "ГА-6_хэрэгжүүлэх": "process/202301/file_1672881247128595_162126263699813.pdf",
    "ХН-4_ус-хангамж": "process/file_1636336934946239_162126263699813.pdf",
    "ТЗ-барилгын-аюулгүй-байдал": "process/202308/file_1691462695048977_161611840928110.pdf",
    "ЖАГСААЛТ-2026": "process/202604/file_1775463300229195_163186497958812.pdf",
}
UA = {"User-Agent": "Mozilla/5.0"}


def _get(url, data=None, timeout=100):
    import urllib.request
    h = {**UA, **({"X-Requested-With": "XMLHttpRequest", "Referer": SITE + "/mn/norm"} if data else {})}
    for k in range(3):
        try:
            return urllib.request.urlopen(urllib.request.Request(url, data=data, headers=h), timeout=timeout).read()
        except Exception as e:
            err = e
    raise RuntimeError(f"{url}: {err}")


def _rows(raw):
    """Сайтын түүхий мөр → код, нэр, шийдвэр, төлөв, PDF."""
    import html

    def tag(v, k=0):
        t = re.findall(r"<a[^>]*>(.*?)</a>", v or "", re.S)
        return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", t[k] if t else v or ""))).strip()
    return [{"id": r["id"], "code": tag(r["actnumber"]), "title": tag(r["title"]), "decision": tag(r["decision"]),
             "status": r["wfmstatusname"], "active": tag(r["activestatus"]), "pdf": r["physicalpath"] or r["watermarkedpdf"] or "",
             "cat": r["cat"], "created": (r["createddate"] or "")[:10]} for r in raw]


def register():
    """Сайтын бүртгэлийг татаж, өмнөхөөс юу өөрчлөгдсөнийг хэвлээд data/norms/register.json-д хадгална."""
    import urllib.parse
    from concurrent.futures import ThreadPoolExecutor
    post = lambda ep, d: json.loads(_get(f"{SITE}/mn/{ep}", urllib.parse.urlencode(d).encode(), 40).decode("utf8"))
    top = re.findall(r'norm-list-cat relative" id="(\d+)">', _get(SITE + "/mn/norm").decode("utf8"))
    subs = [x for i in top for d in [post("getNormCatDetail", {"id": i})] if isinstance(d, list) for x in d]

    def one(s):
        rows, k = [], 1
        while k < 60:
            r = post("getNormList", {"id": s["id"], "offset": k, "register": ""})
            q = r.get("result") or []
            rows += q; k += 1
            if not q or len(rows) >= int((r.get("paging") or {}).get("totalcount") or 0):
                break
        return [{**r, "cat": s["name"].strip()} for r in rows]
    with ThreadPoolExecutor(6) as ex:
        new = _rows([r for rs in ex.map(one, subs) for r in rs])
    f = LIB / "register.json"
    old = {o["id"]: o for o in json.loads(f.read_text(encoding="utf8"))} if f.exists() else {}
    cur = {o["id"]: o for o in new}
    if old and len(cur) < len(old) * .8:
        raise SystemExit(f"Бүртгэл дутуу ирлээ ({len(cur)} < {len(old)}), хуучныг хэвээр үлдээв")
    for i in cur.keys() - old.keys():
        print("+ шинэ:", cur[i]["code"], cur[i]["title"][:80])
    for i in old.keys() - cur.keys():
        print("− хасагдсан:", old[i]["code"], old[i]["title"][:80])
    for i in cur.keys() & old.keys():
        if (cur[i]["status"], cur[i]["pdf"]) != (old[i]["status"], old[i]["pdf"] or ""):
            print("~ өөрчлөгдсөн:", cur[i]["code"], old[i]["status"], "→", cur[i]["status"])
            (LIB / "pdf" / (_name(cur[i]) + ".pdf")).unlink(missing_ok=True)
    f.write_text(json.dumps(new, ensure_ascii=False, indent=0), encoding="utf8")
    print(f"Бүртгэл: {len(new)} норм, дүрэм")
    return new


def _name(o):
    return re.sub(r"[^0-9A-Za-zА-Яа-яӨөҮү.\-]+", "_", re.sub(r"\s+", "", o["code"]))


# Хуучин монгол фонт: cp1251 бичвэрийг cp1252 гэж хадгалсан, Є/Ї кодод Ө/Ү сууж байгаа
_MN = {"є": "ө", "ї": "ү", "Є": "Ө", "Ї": "Ү"}


def _ch(c):
    try:
        r = c.encode("cp1252").decode("cp1251", "replace")
    except UnicodeError:
        return c
    return _MN.get(r, r)


def fix_legacy(s):
    if len(re.findall("[À-ÿºª¿¯]", s)) <= 300:
        return s
    out = []
    for ln in s.split("\n"):
        lat, cyr = len(re.findall("[À-ÿºª¿¯]", ln)), len(re.findall("[А-Яа-яөүӨҮ]", ln))
        out.append("".join(_ch(c) if c in "ºª¿¯¸¨" or "À" <= c <= "ÿ" else c for c in ln) if lat > 1 and lat > cyr * .15 else ln)
    return "\n".join(out)


def _text(name):
    import pypdfium2 as pdfium
    d = pdfium.PdfDocument(str(LIB / "pdf" / f"{name}.pdf"))
    s = "".join(f"\n===== х. {i + 1} =====\n" + d[i].get_textpage().get_text_range().replace("\r", "") for i in range(len(d)))
    (LIB / "txt" / f"{name}.txt").write_text(fix_legacy(s), encoding="utf8")
    cyr = len(re.findall("[А-Яа-яӨөҮүЁё]", s)) + len(re.findall("[À-ÿ]", s))
    return name, len(d), cyr // max(1, len(d))


def sync():
    import urllib.parse
    from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
    for k in ("pdf", "txt", "law"):
        (LIB / k).mkdir(parents=True, exist_ok=True)
    reg = register()
    todo = {_name(o): f"{SITE}/{urllib.parse.quote(o['pdf'])}"
            for w in WANT for o in reg if w in re.sub(r"\s+", "", o["code"]) and o["pdf"]}
    todo |= {n: f"{SITE}/storage/uploads/{u}" for n, u in EXTRA.items()}

    def dl(t):
        f = LIB / "pdf" / f"{t[0]}.pdf"
        if not f.exists() or f.stat().st_size < 1000:
            f.write_bytes(_get(t[1]))
        return t[0]
    with ThreadPoolExecutor(6) as ex:
        names = list(ex.map(dl, todo.items()))
    with ProcessPoolExecutor(6) as ex:
        for n, p, c in ex.map(_text, names):
            print(f"{n:26s} {p:4d} х. {'СКАН — нүдээр унших' if c < 150 else ''}")


def law(lid):
    """legalinfo.mn/mn/detail/<lawId> → data/norms/law/<lawId>.txt"""
    import html
    h = _get(f"https://legalinfo.mn/mn/detail/{lid}").decode("utf8", "replace")
    title = re.search(r"<title>(.*?)</title>", h, re.S)
    h = re.sub(r"<(script|style)\b.*?</\1>", " ", h, flags=re.S | re.I)
    h = re.sub(r"</(p|div|tr|li|h\d)>|<br\s*/?>", "\n", h, flags=re.I)
    t = html.unescape(re.sub(r"<[^>]+>", " ", h)).replace("\xa0", " ")
    t = "\n".join(x for x in (re.sub(r"[ \t]+", " ", ln).strip() for ln in t.split("\n")) if x)
    f = LIB / "law" / f"{lid}.txt"; f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(t, encoding="utf8")
    print(f"{f.relative_to(ROOT)} — {len(t)} тэмдэгт — {html.unescape(title[1]).strip() if title else ''}")


def show(domain, cid=None):
    """cid: нэг заалт эшлэлтэй нь. Үгүй бол хэрэгслийн кодын ашигладаг заалтыг бүтнээр, бусдыг нэг мөрөөр; "--all" бол бүгдийг бүтнээр."""
    full = cid == "--all"; cid = None if full else cid
    d = json.loads((DB / f"{domain}.json").read_text(encoding="utf8")); rest = []
    code = "" if full or cid else "".join(p.read_text(encoding="utf8") for p in (ROOT / "planning").glob("*.py"))
    for c in d["clauses"]:
        if cid and c["id"] != cid:
            continue
        if code and f'"{c["id"]}"' not in code and f"'{c['id']}'" not in code:
            rest.append(c); continue
        v = json.dumps(c["value"], ensure_ascii=False)
        print(f"{c['id']} [{c['grade']}] {c['code']} {c['clause']} (х.{c['page']}): {v if cid else v[:110]} {c['unit']}\n    {c['meaning']}")
        if cid:
            print(f"    «{c['quote']}»" + (f"\n    Тэмдэглэл: {c['note']}" if c.get("note") else ""))
    if rest:
        print(f"\nТооцоонд шууд ороогүй {len(rest)} заалт. Дэлгэрэнгүйг: norms.py show {domain} <id>; бүгдийг бүтнээр: norms.py show {domain} --all")
        for c in rest:
            print(f"{c['id']}: {c['meaning'][:75]}")
    if not cid and d.get("gaps"):
        print(f"\nЗөрүү, дутуу зүйл {len(d['gaps'])}: norms.py gaps {domain}")


def gaps(domain):
    """Норм хоорондын зөрүү, олдоогүй тоо, эргэлзээтэй хэвлэл."""
    for g in json.loads((DB / f"{domain}.json").read_text(encoding="utf8"))["gaps"]:
        print("·", g if isinstance(g, str) else json.dumps(g, ensure_ascii=False))


def world(domain, bid=None):
    d = json.loads((WORLD / f"{domain}.json").read_text(encoding="utf8"))
    for b in d["benchmarks"]:
        if bid and b["id"] != bid:
            continue
        print(f"{b['id']} — {b['topic']}: {b['place']}" + ("\n    " + "; ".join(f"{x['what']}: {x['value']} {x['unit']}" for x in b["facts"]) if bid else ""))
        print(f"    Сургамж: {b['lesson']}" + (f"\n    Хэрэглээ: {b['apply']}\n    Хязгаар: {b['limits']}\n    «{b['quote']}»\n    {b['source']} {b['url']}" if bid else ""))
    if not bid:
        print("\nНэгдсэн дүгнэлт", *d["synthesis"], sep="\n· ")
        print(f"\nТоо, эх сурвалж, хязгаарыг нь: norms.py world {domain} <id>")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf8")
    a = sys.argv[1:]
    if not a:
        print(__doc__)
    elif a[0] == "find":
        find(a[1], a[2:])
    elif a[0] == "page":
        lo, hi = int(a[2]), int(a[3] if len(a) > 3 else a[2])
        for p, t in pages(a[1]):
            if lo <= p <= hi:
                print(f"===== {a[1]} х. {p} ====={t}")
    elif a[0] == "png":
        png(a[1], int(a[2]), float(a[3]) if len(a) > 3 else 2.0)
    elif a[0] == "show":
        show(a[1], a[2] if len(a) > 2 else None)
    elif a[0] == "gaps":
        gaps(a[1])
    elif a[0] == "world":
        world(a[1], a[2] if len(a) > 2 else None)
    elif a[0] == "check":
        sys.exit(1 if check(a[1:]) else 0)
    elif a[0] == "law":
        for x in a[1:]:
            law(x)
    elif a[0] == "sync":
        sync()
    else:
        raise SystemExit(__doc__)
