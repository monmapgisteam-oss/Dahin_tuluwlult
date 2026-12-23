// Run after analysis/13_traffic.py from web via node scripts/plan-traffic.mjs.
// Cache only the summary of the same three runs shown on the interactive traffic map.
import { writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker } from "node:worker_threads";
import { PLAN_IDS } from "../src/lib/plans.ts";
import { read, registerProject } from "./project-modules.mjs";

const source = process.env.PLAN_WEB_ROOT || "..";
const params = read(source + "/src/config/params.json").traffic;
const shift = process.argv.includes("--shift");
const target = new URL(source + "/src/config/" + (shift ? "peakShift" : "planTraffic") + ".json", import.meta.url);

if (!isMainThread) {
  registerProject();
  registerHooks({ resolve(id, ctx, next) {
    if (id === "../config" && ctx.parentURL?.includes("/lib/traffic/")) {
      return { url: new URL(id + ".ts", ctx.parentURL).href, shortCircuit: true };
    }
    return next(id, ctx);
  } });
  globalThis.fetch = async url => ({ ok: true, json: async () => read(source + "/public" + url) });
  const { loadNet, CLS, measure } = await import("../src/lib/traffic/sim.ts");
  const { exitDistances } = await import("../src/lib/traffic/engine.ts");
  const summary = async (id, key, homeFactor = 1) => {
    const { edge, id: _, ...stats } = await measure(id, key, undefined, undefined, homeFactor);
    return stats;
  };
  parentPort.on("message", async key => {
    if (shift) {
      const [base, percentage] = key.split("@");
      const cfg = {sim: await summary("plan", base, 1 - Number(percentage)/100)};
      parentPort.postMessage({key, cfg});
      return;
    }
    const { net, file, entries } = await loadNet(key);
    const dist = exitDistances(net);
    // Count actual junctions in the drivable graph, not raw segment crossings.
    let links = 0, direct = 0, km = 0;
    const kinds = net.edges.map(e => CLS[file.edges[e.src].c].k);
    for (const [i, node] of net.nodes.entries()) {
      if (!Number.isFinite(dist[i])) continue;
      const streets = node.out.map(e => kinds[e]);
      if (streets.some(s => s.startsWith("s_")) && streets.some(s => !s.startsWith("s_"))) {
        links++;
        if (streets.some(s => ["trunk", "primary", "secondary", "tertiary"].includes(s))) direct++;
      }
    }
    for (const [i, e] of net.edges.entries()) {
      if (kinds[i].startsWith("s_") && Number.isFinite(dist[e.a]) && !e.dup) km += e.length / file.upm / 1000;
    }
    const cfg = { gates: net.portalSet.size, entries: entries.length, links, direct, km };
    if (key === "now") cfg.sim = await summary("now", key);
    else {
      cfg.sim = await summary("plan", key);
      cfg.dense = await summary("dense", key);
    }
    parentPort.postMessage({ key, cfg });
  });
} else {
  // Түлхүүр: хувилбар.талбай (A = сул ба чөлөөлж болох, B = нягтлах газрыг нэмсэн) — lib/traffic/sim.ts trafficKey
  const plans = ["A", "B"].flatMap(site => PLAN_IDS.map(id => id + "." + site));
  const keys = shift ? plans.flatMap(key=>[20,40].map(p=>key+"@"+p)) : ["now", ...plans];
  const queue = [...keys];
  const done = new Map();
  const save = () => {
    const { warmS, measureS, throughPerEntryH, peakShare, carsPerHh } = params;
    const plans = Object.fromEntries(keys.slice(shift ? 0 : 1).filter(key => done.has(key)).map(key => [key, done.get(key)]));
    const output = { warmS, measureS, throughPerEntryH, peakShare, carsPerHh, now: done.get("now"), plans };
    writeFileSync(target, JSON.stringify(output, (_, v) => typeof v === "number" ? +v.toFixed(5) : v, 2) + "\n");
  };
  const count = Math.min(6, Math.max(1, Math.floor(availableParallelism() / 3)));
  await Promise.all(Array.from({ length: count }, () => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {argv:shift ? ["--shift"] : []});
    worker.on("error", reject);
    worker.on("message", ({ key, cfg }) => {
      done.set(key, cfg);
      console.log(key, cfg.sim.km.toFixed(1), cfg.sim.stopped.toFixed(1), cfg.sim.kmh.toFixed(1), cfg.sim.tripMin?.toFixed(2));
      if (queue.length) worker.postMessage(queue.shift());
      else worker.terminate().then(resolve, reject);
    });
    worker.postMessage(queue.shift());
  })));
  save();
}
