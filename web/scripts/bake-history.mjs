// Use the dedicated local Chrome instance described in bake-flood.mjs.
// node scripts/bake-history.mjs [100,10,25,50] [http://localhost:3210/]
import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import { setTimeout as wait } from "node:timers/promises";

const storms = (process.argv[2] ?? "100,10,25,50").split(",").map(Number);
const url = process.argv[3] ?? "http://localhost:3210/";
const out = new URL("../public/suit/", import.meta.url);
const debug = "http://127.0.0.1:9333";
const page = await (await fetch(debug + "/json/new?about:blank", { method: "PUT" })).json();
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail; });
let id = 0;
const pending = new Map();
ws.onmessage = ({ data }) => {
  const msg = JSON.parse(data);
  pending.get(msg.id)?.(msg);
  pending.delete(msg.id);
};
const send = (method, params) => new Promise((resolve, reject) => {
  const key = ++id;
  pending.set(key, msg => msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result));
  ws.send(JSON.stringify({ id: key, method, params }));
});
const js = async expression => {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
  return result.result.value;
};

try {
  await send("Page.navigate", { url });
  for (let i = 0; i < 90; i++) {
    if (await js("typeof window.__bakeHistory === 'function'").catch(() => false)) break;
    await wait(1000);
  }
  for (const T of storms) {
    if (!Number.isInteger(T)) throw new Error("Invalid preset");
    const started = Date.now();
    const timer = setInterval(() => {
      js("window.__bakeProg").then(v => console.log(`T=${T} ${Math.round(100 * (v || 0))}%`)).catch(() => {});
    }, 5000);
    try {
      const r = await js(`window.__bakeHistory(${T})`);
      const data = Buffer.from(r.b64, "base64"), raw = gunzipSync(data);
      if (raw.length !== r.header + (4 + r.frames) * r.size * 2) throw new Error("Incomplete history");
      const peak = raw.subarray(r.header, r.header + r.size * 2);
      const reference = new URL(`flood_T${T}.u16`, out);
      if (fs.existsSync(reference) && !peak.equals(fs.readFileSync(reference))) {
        throw new Error(`T=${T} peak does not match the suitability raster. Check model inputs and re-run bake-flood.mjs.`);
      }
      fs.writeFileSync(new URL(`history_T${T}.bin.gz`, out), data);
      console.log(`T=${T} · ${r.frames} frames · ${data.length} bytes · ${(Date.now() - started) / 1000}s`);
    } finally { clearInterval(timer); }
  }
} finally {
  ws.close();
  await fetch(debug + "/json/close/" + page.id).catch(() => {});
}
