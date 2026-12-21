// Үерийн дээд гүнийг урьдчилан тооцож web/public/suit/flood_T{T}.u16 (см, тохиромжийн тор) болгон хадгална.
// Шийдэгч нь хөтчийн WebGL2 тул ажиллаж буй dev сервер + remote-debugging-тэй Chrome хэрэгтэй:
//   chrome --headless=new --remote-debugging-port=9333 --use-angle=d3d11 --ignore-gpu-blocklist --user-data-dir=<түр хавтас> about:blank
//   node scripts/bake-flood.mjs [10,25,50,100] [http://localhost:3210/]
// 12_suit.py-г дахин ажиллуулсны дараа (тор, барилга өөрчлөгдвөл) дахин тооцно.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const Ts = (process.argv[2] ?? "10,25,50,100").split(",").map(Number), url = process.argv[3] ?? "http://localhost:3210/";
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), "../public/suit");
const page = (await (await fetch("http://127.0.0.1:9333/json")).json()).find((x) => x.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const js = async (expression) => { const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval"); return r.result.result.value; };
await send("Page.enable"); await send("Page.navigate", { url });
for (let k = 0; k < 120 && !(await js("typeof window.__bakeFlood === 'function' || (document.querySelectorAll('.navItem')[2]?.click(), false)").catch(() => false)); k++) await new Promise((r) => setTimeout(r, 1000));
console.log("GPU:", await js("(()=>{const g=document.createElement('canvas').getContext('webgl2'); const e=g&&g.getExtension('WEBGL_debug_renderer_info'); return g?(e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):'webgl2'):'no webgl2'})()"));
for (const T of Ts) {
  const t = setInterval(async () => { const p = await js("window.__bakeProg").catch(() => null); if (p != null) process.stdout.write(`\rT=${T}: ${(p * 100).toFixed(0)}%   `); }, 5000);
  const r = JSON.parse(await js(`window.__bakeFlood(${T})`)); clearInterval(t);
  fs.writeFileSync(path.join(out, `flood_T${T}.u16`), Buffer.from(r.b64, "base64"));
  console.log(`\rT=${T}: ${r.info.name}, ${r.info.totalMm} мм → дээд гүн ${r.info.hmax.toFixed(2)} м, ≥0.1 м ${r.info.wetHa.toFixed(1)} га, ${r.sec} с`);
}
ws.close(); process.exit(0);
