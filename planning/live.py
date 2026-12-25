"""Агентуудын ажлыг шууд харуулах хуудас: http://127.0.0.1:3211

    python -B planning/live.py                 # одооноос хойш эхэлсэн агентууд
    python -B planning/live.py --since 16:45   # өнөөдрийн 16:45-аас хойш

Claude Code-ын агент бүрийн үйлдлийн бүртгэлийг (~/.claude/projects) зөвхөн уншиж, архитектурын зураг дээр тусгана.
Юу ч бичихгүй, гадагш илгээхгүй, зөвхөн энэ компьютерээс нээгдэнэ.
"""
import argparse, datetime as dt, html, json, re, sys, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "outputs/agents"
TEAM = [("Бүсчлэл, нягтрал", "up-planner", "zoning.py"), ("Авто, явган зам", "up-transport", "transport.py"), ("Инженерийн бэлтгэл", "up-prep", "prep, corridor.py"), ("Ус, бохир", "up-water", "water.py"),
        ("Дулаан", "up-heat", "heat.py"), ("Цахилгаан", "up-power", "power.py"), ("Нийгмийн дэд бүтэц", "up-social", "social.py"), ("Ногоон орчин", "up-green", "green.py"),
        ("Газар чөлөөлөлт", "up-clearance", "clearance.py"), ("Өртөг", "up-cost", "cost.py")]
NAME = {i: n for n, i, _ in TEAM} | {"up-coordinator": "Зохицуулагч", "up-checker": "Шалгагч"}
CODE = re.compile(r"python3?(?:\.exe)?(?:[ \t]+-\S+)*[ \t]+[\"']?(?:\S*[/\\])?planning[/\\](zoning|transport|prep|water|heat|power|corridor|social|green|clearance|cost|check|run|variant|districts)\.py((?:[ \t]+(?!\||&|;|>|<|\d>|--quiet)\S+)*)")


def logs():
    """Энэ репогийн Claude Code ярианы хавтас: замын үсэг, цифрээс бусад тэмдэгт зураас болдог."""
    slug = re.sub(r"[^A-Za-z0-9]", "-", str(ROOT)).lower()
    return [p for p in (Path.home() / ".claude/projects").glob("*") if p.name.lower() == slug]


def team(s):
    """Хамтын ширээний (team.py) команд → шийдвэр, шалтгаан нь үгээр."""
    done = []
    for m in re.finditer(r"(?:team\.py|\$\{?\w+\}?)[ \t]+(show|zone|edit|place|undo|build|check|merge|start)\b((?:\"[^\"]*\"|'[^']*'|[^;&|\n\"'])*)", s):
        q = m[2]; g = lambda k: (re.search(rf"--{k}[= ](\"[^\"]*\"|'[^']*'|\S+)", q) or [None, ""])[1].strip("\"'"); why = g("why"); no = re.sub(r"\D", "", g("zone")).lstrip("0")
        n = len(re.findall(r"\d,(?:drop|low|up|com|work|cut|slide|wide)\b", q)); t = {"show": "Бүсүүдийн байдлыг үзэж байна", "zone": f"{no}-р бүсийн дүрмийг өөрчиллөө", "edit": f"{n or ''} барилга, гудамж зассан".strip(), "place": "Сургууль, цэцэрлэг, хүрээлэнгийн байрыг өөрчиллөө", "undo": "Сүүлийн өөрчлөлтөө буцаалаа",
             "build": "Төлөвлөгөөг дахин гаргаж байна", "check": "Нормоор шалгаж байна", "merge": "Өөрчлөлтөө нэгтгэлээ", "start": "Туршилтын хуулбар үүсгэлээ"}[m[1]]
        done.append((m[1], t + (f": {why}" if why and "$" not in why else "")))
    return ("code", " · ".join(dict.fromkeys(t for _, t in done))[:420]) if done else None


def act(name, a):
    """Нэг үйлдэл → (төрөл, тайлбар). Төрөл: code, norm, bench, data, result, rule, call, write, done, look."""
    s = " ".join(str(v) for v in a.values()) if isinstance(a, dict) else str(a)
    if name == "SubagentHandback": return "done", "Дүнгээ хүлээлгэж өглөө"
    if name == "Agent": return "call", f"{NAME.get(a.get('subagent_type'), a.get('subagent_type') or 'агент')} агентад ажил өглөө"
    if name in ("Write", "Edit"): return "write", f"Бичлээ: {Path(str(a.get('file_path', ''))).name}"
    if name in ("WebSearch", "WebFetch"): return "bench", "Олон улсын эх сурвалж хайж байна"
    if name == "Bash": s = str(a.get("command", ""))
    if name == "Bash" and (t := team(s)): return t
    if name == "Bash" and "--help" not in s and (m := CODE.search(s)):
        o = re.sub(r"\s+", " ", re.sub(r"--(run|plan|site|name|by)\s+\S+|[\"')]", "", m[2])).strip()
        return "code", f"{m[1]}.py ажиллууллаа" + (f": {o[:70]}" if o else "")
    if "norms.py world" in s or "benchmarks" in s: return "bench", "Олон улсын жишээ уншиж байна"
    if "norms" in s: return "norm", "Нормын сангаас хайж байна"
    if "skills" in s and "SKILL" in s: return "rule", "Ажлын дүрмээ уншиж байна"
    if "outputs/agents" in s.replace("\\", "/") or "latest(" in s: return "result", "Үр дүнгийн файл уншиж байна"
    if "data/" in s or "Plan(" in s or "params.json" in s or ".geojson" in s: return "data", "Төлөвлөлтийн өгөгдөл уншиж байна"
    return "look", "Тооцооны кодыг уншиж байна" if re.search(r"planning[/\\]\w+\.py", s) else "Код, файл шалгаж байна"


class Watch:
    def __init__(w, since): w.since, w.files, w.lock = since, {}, threading.Lock()

    def read(w, f):
        """Файлын шинэ мөрүүдийг л уншина."""
        r = w.files.setdefault(f, {"pos": 0, "type": None, "start": None, "end": None, "events": [], "open": {}, "tok": {}, "parent": None, "calls": set()})
        if r["type"] is None:
            m = f.with_suffix("").with_suffix(".meta.json")
            if not m.exists(): return r
            r["type"] = json.loads(m.read_text("utf8")).get("agentType", "")
            r["depth"] = json.loads(m.read_text("utf8")).get("spawnDepth", 1)
        with open(f, "rb") as h:
            h.seek(r["pos"]); b = h.read()
        b = b[:b.rfind(b"\n") + 1]; r["pos"] += len(b)
        for l in b.splitlines():
            try: d = json.loads(l)
            except ValueError: continue
            if not d.get("timestamp"): continue
            t = dt.datetime.fromisoformat(d["timestamp"].replace("Z", "+00:00")).timestamp(); r["start"] = r["start"] or max(t, f.stat().st_ctime); r["last"] = t      # эхний мөрүүд агент эхлэхээс өмнөх цагтай байж болно
            m = d.get("message") or {}; c = m.get("content")
            if d.get("type") == "assistant":
                r["end"] = None
                if m.get("id"): r["tok"][m["id"]] = (m.get("usage") or {}).get("output_tokens", 0)
            for x in c if isinstance(c, list) else ():
                if x.get("type") == "tool_use":
                    k, s = act(x["name"], x.get("input") or {}); r["open"][x["id"]] = (k, s, t); r["events"].append([t, k, s])
                    if k == "done": r["end"] = t
                elif x.get("type") == "tool_result": r["open"].pop(x.get("tool_use_id"), None)
        if r["end"] is None and r["start"] and dt.datetime.now().timestamp() - r["last"] > 3 and json.loads(f.with_suffix("").with_suffix(".meta.json").read_text("utf8")).get("finished"): r["end"] = r["last"]
        elif r["end"] is None and r["start"] and not r["open"] and dt.datetime.now().timestamp() - r["last"] > 240: r["end"] = r["last"]      # зогсоосон агентад төгсгөлийн тэмдэг үлдэхгүй
        return r

    def state(w):
        with w.lock:
            now = dt.datetime.now().timestamp(); A, E = {}, []
            for g in logs():
                for f in g.glob("*/subagents/agent-*.jsonl"):
                    if f.stat().st_mtime < w.since: continue
                    r = w.read(f)
                    if not r["type"] or not r["type"].startswith("up-") or not r["start"] or r["start"] < w.since: continue
                    op = [o for o in r["open"].values() if o[0] != "done"]; cur = next((o for o in op if o[0] == "code"), op[-1] if op else None)
                    a = {"start": r["start"], "end": r["end"], "tok": sum(r["tok"].values()), "acts": len(r["events"]), "n": 1, "kind": cur[0] if cur else "think", "text": cur[1] if cur else "Бодож байна", "t": cur[2] if cur else r["last"]}
                    if o := A.get(r["type"]):
                        a, z = (a, o) if a["start"] > o["start"] else (o, a)
                        a = a | {"tok": a["tok"] + z["tok"], "acts": a["acts"] + z["acts"], "n": a["n"] + z["n"]}
                    A[r["type"]] = a; E += [[t, r["type"], k, s] for t, k, s in r["events"]]
            for f in OUT.glob("*/*/*.v*.json") if OUT.exists() else ():
                t = f.stat().st_mtime
                if t < w.since: continue
                try: c = [x["verdict"] for x in json.loads(f.read_text("utf8")).get("checks", [])]
                except (ValueError, KeyError, OSError): continue
                E.append([t, "file", "file", f"{f.parents[1].name} · {f.parent.name} · {f.stem}: {c.count('Нийцсэн')} нийцсэн, {c.count('Зөрсөн')} зөрсөн"])
            E.sort(key=lambda e: e[0])
            return {"now": now, "since": w.since, "agents": A, "events": E[-120:], "files": sum(e[1] == "file" for e in E)}


def svg():
    o = []
    t = lambda x, y, s, c="", a="middle", i="": o.append(f'<text x="{x}" y="{y}" text-anchor="{a}" class="{c}"{f" id={chr(34)}{i}{chr(34)}" if i else ""}>{html.escape(s)}</text>')
    box = lambda x, y, w, h, c="b": o.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" class="{c}"/>')
    ln = lambda d, i: o.append(f'<path d="{d}" class="l" id="{i}" marker-end="url(#a)"/>')
    def node(x, y, n, i, p, w=136):
        o.append(f'<g class="n" id="{i}">'); box(x, y, w, 92); box(x, y + 60, w, 32, "k"); t(x + w / 2, y + 24, n, "h"); t(x + w / 2, y + 45, "хүлээж байна", "m", i=i + "-s"); t(x + w / 2, y + 81, p, "y", i=i + "-c"); o.append("</g>")
    box(490, 20, 220, 60, "i"); t(600, 46, "Та", "hi"); t(600, 66, "зорилго өгч, шийдвэр гаргана", "mi")
    ln("M560 80V146", "ask"); t(550, 117, "даалгавар", "e", "end"); ln("M640 150V84", "report"); t(650, 117, "тайлан, асуулт", "e", "start")
    o.append('<g class="n" id="up-coordinator">'); box(430, 150, 340, 66); t(600, 178, "Зохицуулагч", "h2"); t(600, 201, "хүлээж байна", "m", i="up-coordinator-s"); o.append("</g>")
    ln("M560 216V276", "give"); t(550, 250, "асуулт, хувилбар", "e", "end"); ln("M640 280V220", "back"); t(650, 250, "дүгнэлт, зөрчил", "e", "start")
    box(236, 280, 728, 236, "g")
    for j, (n, i, p) in enumerate(TEAM): node(248 + (j % 5) * 142, 294 + (j // 5) * 116, n, i, p)
    for y, n, s, i in ((294, "Төлөвлөлтийн өгөгдөл", "5 загвар, зам, газар, үер", "data"), (370, "Нормын сан", "БНбД, БД, хууль", "norm"), (446, "Олон улсын жишээ", "эх сурвалж, холбоостой", "bench")):
        o.append(f'<g class="s" id="{i}">'); box(28, y, 152, 58); t(104, y + 25, n, "h"); t(104, y + 44, s, "m"); o.append("</g>"); ln(f"M180 {y + 29}H232", i + "-l")
    ln("M600 516V582", "write"); t(610, 553, "тоо, зураг, дүгнэлт бичнэ", "e", "start")
    o.append('<g class="s" id="result">'); box(236, 586, 728, 62); t(600, 612, "Үр дүнгийн сан", "h2"); t(600, 634, "шинэ файл хүлээж байна", "m", i="result-s"); o.append("</g>")
    node(1012, 352, "Бие даасан шалгагч", "up-checker", "check.py", 156)
    ln("M964 617H1090V448", "check"); t(1080, 540, "дахин бодож", "e", "end"); t(1080, 556, "тулгана", "e", "end"); ln("M1090 352V183H774", "verdict"); t(930, 174, "тэнцсэн эсвэл буцаасан", "e")
    return f'<svg viewBox="0 0 1200 664" role="img" aria-label="Агентуудын архитектур, одоогийн ажилтай нь"><defs><marker id="a" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L8 4L0 8Z" class="f"/></marker></defs>{"".join(o)}</svg>'


PAGE = """<!DOCTYPE html><html lang="mn"><head><meta charset="utf-8"><title>Агентуудын шууд ажиллагаа</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#1a1a19);--ink:light-dark(#111,#f2f2ee);--soft:light-dark(#55554f,#b9b9b1);--plane:light-dark(#e9e9e5,#2a2a28);--box:light-dark(#fff,#1a1a19);--off:light-dark(#d6d6d1,#3c3c39);--y:#ffe600}
*{box-sizing:border-box;min-width:0}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 "Segoe UI",system-ui,sans-serif}
header{display:flex;flex-wrap:wrap;gap:8px 36px;align-items:baseline;padding:18px 24px;border-bottom:2px solid var(--ink)}h1{font-size:24px;font-weight:600;margin:0 auto 0 0}header b{font-size:22px;font-variant-numeric:tabular-nums}header span{color:var(--soft)}
main{display:grid;grid-template-columns:minmax(0,1fr) 360px}.pic{padding:16px 24px;overflow-x:auto}svg{display:block;width:100%;min-width:900px;height:auto}
aside{border-left:1px solid var(--off);height:calc(100vh - 72px);display:flex;flex-direction:column}h2{font-size:16px;font-weight:600;margin:0;padding:14px 18px}ol{list-style:none;margin:0;padding:0 18px 18px;overflow-y:auto;flex:1}
li{padding:8px 0;border-top:1px solid var(--off);overflow-wrap:anywhere}li small{color:var(--soft);font-variant-numeric:tabular-nums;font-size:13px}li strong{font-weight:600}li.code mark,li.file mark{background:var(--y);color:#111;padding:0 4px}mark{background:none;color:inherit}
p{margin:10px 0 0;color:var(--soft);font-size:14px}p i{display:inline-block;width:12px;height:12px;margin:0 5px 0 14px;vertical-align:-1px;border:1.5px solid var(--ink)}p i:first-child{margin-left:0}
text{font-family:inherit;fill:var(--ink)}.h{font-size:12px;font-weight:700}.h2{font-size:17px;font-weight:700}.m{font-size:12px;fill:var(--soft)}.y{font-size:13px}.e{font-size:12.5px;fill:var(--soft)}.hi{font-size:18px;font-weight:700;fill:var(--bg)}.mi{font-size:12.5px;fill:var(--bg)}
.b{fill:var(--box);stroke:var(--ink);stroke-width:1.5}.g{fill:var(--plane)}.i,.f{fill:var(--ink)}.k{fill:var(--off);stroke:var(--ink);stroke-width:1.5}.l{fill:none;stroke:var(--ink);stroke-width:1.5}
.n.on .b{fill:var(--ink)}.n.on .h,.n.on .h2,.n.on .m{fill:var(--bg)}.n.code .k,.s.on .b{fill:var(--y)}.n.code .y,.s.on text{fill:#111}.n.code .y{font-weight:700}.n.ok .b{stroke-width:4}.n.ok .m{fill:var(--ink);font-weight:700}
.l.on{stroke-width:4;stroke-dasharray:10 7;animation:go .7s linear infinite}@keyframes go{to{stroke-dashoffset:-17}}@media(prefers-reduced-motion:reduce){.l.on{animation:none}}
@media(max-width:1000px){main{grid-template-columns:minmax(0,1fr)}aside{height:auto;border:0}ol{max-height:60vh}}
</style></head><body><header><h1>Агентуудын шууд ажиллагаа</h1><div><b id="run">0</b> <span>ажиллаж байна</span></div><div><b id="ok">0</b> <span>дууссан</span></div><div><b id="acts">0</b> <span>үйлдэл</span></div><div><b id="tok">0</b> <span>гаралтын token</span></div><div><b id="time">0:00</b> <span id="net">хугацаа</span></div></header>
<main><div class="pic">SVG<p><i style="background:var(--box)"></i>хүлээж байна<i style="background:var(--ink)"></i>ажиллаж байна<i style="background:var(--y)"></i>яг одоо код ажиллаж, эх сурвалж уншиж байна<i style="border-width:3px"></i>дууссан</p></div>
<aside><h2>Үйлдлийн урсгал</h2><ol id="feed"></ol></aside></main><script>{
const N=NAMES,$=i=>document.getElementById(i),S={code:'код ажиллаж байна',norm:'норм хайж байна',bench:'жишээ уншиж байна',data:'өгөгдөл уншиж байна',result:'үр дүн уншиж байна',rule:'дүрмээ уншиж байна',call:'агент дуудаж байна',write:'дүгнэлт бичиж байна',look:'файл шалгаж байна',think:'бодож байна'};
const on=(i,v)=>$(i).classList.toggle('on',!!v),mm=s=>(s=Math.max(0,Math.round(s)),Math.floor(s/60)+':'+String(s%60).padStart(2,'0'));let last='';
const draw=d=>{const A=d.agents,ids=Object.keys(N),live=ids.filter(i=>A[i]&&!A[i].end),fresh=(f,s=4)=>d.events.some(e=>d.now-e[0]<s&&f(e)),use=k=>live.some(i=>A[i].kind===k)||fresh(e=>e[2]===k);
for(const i of ids){const a=A[i],g=$(i),l=a&&!a.end;g.classList.toggle('on',!!l);g.classList.toggle('ok',!!(a&&a.end));g.classList.toggle('code',!!(l&&a.kind==='code'));
$(i+'-s').textContent=!a?'хүлээж байна':a.end?'дууссан, '+mm(a.end-a.start)+(a.n>1?' ('+a.n+' удаа)':''):i==='up-coordinator'&&live.length>1&&(a.kind==='think'||a.kind==='call')&&d.now-a.t>4?'багийнхаа хариуг хүлээж байна':(S[a.kind]||S.think)+(d.now-a.t>4?' '+mm(d.now-a.t):'')}
const team=live.filter(i=>i!=='up-coordinator'&&i!=='up-checker'),co=A['up-coordinator'],ch=A['up-checker'];
for(const k of ['data','norm','bench']){on(k,use(k));on(k+'-l',use(k))}
on('ask',co&&d.now-co.start<8);on('report',co&&co.end&&d.now-co.end<30);on('give',fresh(e=>e[2]==='call',8));on('back',fresh(e=>e[2]==='done'&&e[1]!=='up-coordinator'&&e[1]!=='up-checker',8));
on('write',fresh(e=>e[1]==='file'||e[2]==='write',6));on('result',fresh(e=>e[1]==='file',6)||use('result'));on('check',ch&&!ch.end);on('verdict',ch&&ch.end&&d.now-ch.end<15);
const f=d.events.filter(e=>e[1]==='file').pop();$('result-s').textContent=f?'сүүлийнх: '+f[3]+' · нийт '+d.files+' файл':'шинэ файл хүлээж байна';
const V=Object.values(A),t0=Math.min(...V.map(a=>a.start)),t1=live.length?d.now:Math.max(...V.map(a=>a.end||0));
$('run').textContent=live.length;$('ok').textContent=V.filter(a=>a.end).length;$('acts').textContent=V.reduce((s,a)=>s+a.acts,0);$('tok').textContent=V.reduce((s,a)=>s+a.tok,0).toLocaleString('en');$('time').textContent=V.length?mm(t1-t0):'0:00';
const key=d.events.length?d.events.at(-1).join()+d.events.length:'';if(key!==last){last=key;$('feed').replaceChildren(...d.events.slice().reverse().map(e=>{const l=document.createElement('li'),s=document.createElement('small'),b=document.createElement('strong'),m=document.createElement('mark');l.className=e[2];s.textContent=new Date(e[0]*1000).toTimeString().slice(0,8)+'  ';b.textContent=e[1]==='file'?'Шинэ үр дүн':N[e[1]]||e[1];m.textContent=e[3];l.append(s,b,document.createElement('br'),m);return l}))}
$('net').textContent='хугацаа'};
const tick=async()=>{try{const r=await fetch('/state',{cache:'no-store'});draw(await r.json())}catch(e){$('net').textContent='холболт тасарсан'}setTimeout(tick,1000)};tick()}</script></body></html>"""


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); p.add_argument("--since", help="ЦЦ:ММ, өнөөдөр"); p.add_argument("--port", type=int, default=3211); a = p.parse_args()
    now = dt.datetime.now(); w = Watch((now.replace(hour=int(a.since[:2]), minute=int(a.since[3:]), second=0) if a.since else now).timestamp())
    page = PAGE.replace("SVG", svg(), 1).replace("NAMES", json.dumps(NAME, ensure_ascii=False), 1).encode("utf8")

    class H(BaseHTTPRequestHandler):
        def do_GET(h):
            if h.headers.get("Host", "").rsplit(":", 1)[0] not in ("127.0.0.1", "localhost"): return h.send_error(403)
            if h.path not in ("/", "/state"): return h.send_error(404)
            b = page if h.path == "/" else json.dumps(w.state(), ensure_ascii=False).encode("utf8")
            h.send_response(200); h.send_header("Content-Type", ("text/html" if h.path == "/" else "application/json") + "; charset=utf-8"); h.send_header("Content-Length", str(len(b))); h.end_headers(); h.wfile.write(b)
        def log_message(h, *x): pass
    print(f"http://127.0.0.1:{a.port}", flush=True); ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()


if __name__ == "__main__": main()
