// From web, with Node 24+: node --test scripts/traffic-replay.test.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { read, registerProject } from "./project-modules.mjs";

const project = registerProject();
const imports = registerHooks({ resolve(id, ctx, next) {
  if (id === "../config" && ctx.parentURL?.includes("/lib/traffic/")) {
    return { url: new URL(id + ".ts", ctx.parentURL).href, shortCircuit: true };
  }
  return next(id, ctx);
} });
const { getTraffic, setTraffic, startReplay, subscribeReplay, runTraffic } = await import("../src/lib/trafficStore.ts");
const { makeTrafficMonitor } = await import("../src/lib/traffic/trafficMonitor.ts");
imports.deregister();
project.deregister();

test("junctions count only approaching stopped cars within 60 m that meet the waiting threshold", () => {
  const net = {
    unitsPerMeter: 2, signalLines: [], stopBars: new Map(), signals: new Set(),
    nodes: [{ out: [0, 1, 2], x: 0, y: 0 }, ...[0, 1, 2].map(i => ({ out: [i] }))],
    edges: [1, 2, 3].map(a => ({ a, b: 0, length: 200 })),
  };
  for (const [n, seconds] of [[3, 10], [6, 5]]) {
    const monitor = makeTrafficMonitor(net);
    const cars = Array.from({ length: n }, (_, i) => ({ e: 0, s: 80 + i * 12, dir: 1, vmax: 10, v: 0 }));
    for (let i = 0; i < seconds * 5 - 1; i++) monitor.advance(cars, .2);
    assert.equal(monitor.snapshot(cars).junctions.congested.length, 0);
    monitor.advance(cars, .2);
    const waiting = monitor.snapshot(cars);
    assert.ok(Math.abs(waiting.meanWait - seconds) < 1e-8);
    assert.equal(waiting.junctions.total, 1);
    assert.equal(waiting.junctions.congested[0].queued, n);
    cars[0].s = 79;
    assert.equal(monitor.snapshot(cars).junctions.congested.length, 0);
    cars[0].s = 80; cars[0].dir = -1;
    assert.equal(monitor.snapshot(cars).junctions.congested.length, 0);
    cars[0].dir = 1; cars[0].v = 1; monitor.advance(cars, .2);
    cars[0].v = 0; monitor.advance(cars, .2);
    assert.equal(monitor.snapshot(cars).junctions.congested.length, 0);
  }
});

test("one deterministic clock drives both road networks, the map and speed bins", async t => {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  let next = 0;
  const frames = new Map();
  globalThis.requestAnimationFrame = cb => { frames.set(++next, cb); return next; };
  globalThis.cancelAnimationFrame = id => { frames.delete(id); };
  function frame(now) {
    assert.equal(frames.size, 1);
    const [id, cb] = frames.entries().next().value;
    frames.delete(id);
    cb(now);
  }
  const ids = ["now", "plan"];
  const poses = {};
  const removers = ids.map(id => subscribeReplay(id, points => { poses[id] = points; }));
  let stop;
  t.after(() => {
    stop?.();
    removers.forEach(off => off());
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  async function start(mode) {
    stop = startReplay("soft_3", mode);
    const timeout = Date.now() + 10000;
    while (!getTraffic().live && !getTraffic().replayError && Date.now() < timeout) await wait(10);
    assert.equal(getTraffic().replayError, "");
    assert.equal(getTraffic().live?.t, 0);
  }
  function checkBoth() {
    for (const id of ids) {
      const { cars, speedBins } = getTraffic().live.sides[id];
      assert.ok(getTraffic().preview[id].length);
      assert.ok(cars > 0);
      assert.equal(cars, poses[id].length);
      assert.ok(poses[id].every(p => p.width > 0 && p.length > 0 && Math.abs(Math.hypot(p.ux, p.uy) - 1) < 1e-6));
      assert.deepEqual(speedBins, [0, 1, 2, 3].map(bin => poses[id].filter(p => p.bin === bin).length));
    }
  }

  await start("compare");
  checkBoth();
  const first = getTraffic().live;
  setTraffic({ playing: true, speed: 5 });
  frame(0);
  frame(200);
  setTraffic({ playing: false });
  frame(216);
  checkBoth();
  assert.equal(frames.size, 0);
  const oneSecond = getTraffic().live;
  assert.equal(oneSecond.t, 1);
  let late;
  subscribeReplay("plan", points => { late = points; })();
  assert.equal(late.length, oneSecond.sides.plan.cars);
  setTraffic({ playing: true });
  frame(30000);
  frame(30200);
  setTraffic({ playing: false });
  frame(30216);
  assert.equal(getTraffic().live.t, 2);
  stop();
  assert.deepEqual(poses, { now: [], plan: [] });
  assert.equal(getTraffic().live, null);

  await start("compare");
  assert.deepEqual(getTraffic().live, first);
  setTraffic({ playing: true, speed: 1 });
  for (let i = 0; i <= 10; i++) frame(100 * i);
  setTraffic({ playing: false });
  frame(1016);
  assert.deepEqual(getTraffic().live, oneSecond);
  checkBoth();
  stop();

  setTraffic({ playing: true });
  startReplay("soft_3", "compare")();
  await start("dense");
  assert.deepEqual(Object.keys(getTraffic().live.sides), ["dense"]);
  assert.equal(frames.size, 1);
  stop();
  assert.equal(frames.size, 0);
  assert.equal(getTraffic().live, null);
  runTraffic("soft_3")();
  await wait(10);
  assert.equal(getTraffic().busy, null);
  assert.equal(getTraffic().err, "");
});
