import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { read, registerProject } from "./project-modules.mjs";

const project = registerProject();
const imports = registerHooks({ resolve(id, ctx, next) {
  if (id === "../config" && ctx.parentURL?.includes("/lib/traffic/")) {
    return { url: new URL(id + ".ts", ctx.parentURL).href, shortCircuit: true };
  }
  return next(id, ctx);
} });
const { makeSim } = await import("../src/lib/traffic/sim.ts");
const { signalPhase, stepCars, carLen, MIN_GAP_M, STEP_DT_MAX } = await import("../src/lib/traffic/engine.ts");
const { SIGNAL_SITES, currentSignals } = await import("../src/lib/traffic/currentSignals.ts");
const { drawSignals, mainHeads } = await import("../src/lib/traffic/signalDisplay.ts");
imports.deregister();
project.deregister();

async function current(t) {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  return makeSim("now", "soft.A");
}

test("signal placement survives regenerated UBHub edge ordering", () => {
  const file = read("../public/traffic/plans/now-ubhub.json");
  const geometry = file => currentSignals(file).map(({ name, lines }) =>
    [name, lines.map(({ pts, dir, code }) => [pts, dir, code])]);
  const original = geometry(file);
  assert.equal(original.length, 7);
  assert.deepEqual(geometry({ ...file, edges: file.edges.slice().reverse() }), original);
});

test("overview groups seven lights, street view shows all 25 inbound heads", async t => {
  const lights = (await current(t)).signalLights();
  assert.equal(mainHeads(lights).size, 7);
  const icons = [];
  const noop = () => {};
  const context = {
    save: noop, restore: noop, beginPath: noop, stroke: noop, fill: noop,
    arc: noop, moveTo: noop, lineTo: noop, roundRect: noop, translate: (x, y) => icons.push([x, y]),
  };
  drawSignals(context, lights, 3, xy => xy);
  assert.equal(icons.length, 7);
  icons.length = 0;
  drawSignals(context, lights, .45, xy => xy);
  assert.equal(icons.length, 25);
  assert.ok(icons.flat().every(Number.isFinite));
});

test("every mapped UBHub approach controls a stop bar and only current traffic is affected", async t => {
  const sim = await current(t);
  const { signals, stopBars, signalLines, edges } = sim.net;
  const approachCount = SIGNAL_SITES.reduce((n, s) => n + s.arms.length, 0);
  assert.ok(approachCount > 0);
  assert.equal(signalLines.length, approachCount);
  assert.equal([...stopBars.values()].flat().length, approachCount);
  assert.equal(new Set(signalLines.map(l => l.j)).size, SIGNAL_SITES.length);
  for (const l of signalLines) {
    const e = edges.findIndex(edge => edge.src === l.src);
    const bar = stopBars.get(e)?.find(b => b.dir === l.dir && b.j === l.j);
    assert.equal(bar?.code, l.code);
    assert.ok(signals.has(l.dir === 1 ? edges[e].b : edges[e].a));
  }
  assert.deepEqual((await makeSim("plan", "soft.A")).signalLights(), []);
  assert.deepEqual((await makeSim("now", "now")).signalLights(), []);
});

test("cars wait behind each main and side road stop line on yellow/red, and pass on green", async t => {
  const sim = await current(t);
  const { stopBars, unitsPerMeter: u } = sim.net;
  const plan = sim.n.signalPlan;
  for (const [e, lines] of stopBars) for (const b of lines) {
    const dir = b.dir;
    const car = { e, s: b.s - dir * 7 * u, dir, v: 4, vmax: 10, tint: 0, route: new Map() };
    const phase = time => signalPhase(b.code, time, plan, b.j);
    let time = 0;
    while (time < 180 && phase(time) !== "yellow") time++;
    assert.equal(phase(time), "yellow");
    const advance = () => {
      stepCars(sim.net, [car], STEP_DT_MAX, () => .5, time, plan);
      time += STEP_DT_MAX;
    };
    for (let n = 0; n < 40; n++) {
      advance();
      assert.ok((b.s - car.s) * dir / u >= carLen(car) / 2 + MIN_GAP_M - 1e-6);
    }
    assert.equal(phase(time), "red");
    assert.ok(car.v < .1);
    while (time < 360 && phase(time) !== "green") time++;
    for (let n = 0; n < 25 && (b.s - car.s) * dir > 0; n++) advance();
    assert.ok((b.s - car.s) * dir < 0, b.j + " · " + e);
  }
});

test("Monel protected lefts follow the displayed arrow across the upstream connector", async t => {
  const sim = await current(t);
  const { edges, nodes, unitsPerMeter: u, stopBars } = sim.net;
  const site = sim.n.file.signals.find(s => s.timing === "monel");
  const plan = sim.n.signalPlan;
  const at = h => h * 3600 + site.offsetS;
  const clock = at(7.5);
  const main = site.lines.find(l => l.code === 1 && l.pts[0][0] < site.pt[0]);
  const north = site.lines.find(l => l.code === 2 && l.pts[0][1] > site.pt[1]);
  const edge = l => edges.findIndex(e => e.src === l.src);
  const e = edge(main), exit = edge(north), dir = main.dir;
  const node = dir === 1 ? edges[e].b : edges[e].a;
  const hub = north.dir === 1 ? edges[exit].b : edges[exit].a;
  const connector = nodes[node].out.find(i => [edges[i].a, edges[i].b].includes(hub));
  const route = node === hub ? new Map([[e, exit]]) : new Map([[e, connector], [connector, exit]]);
  const bar = stopBars.get(e).find(b => b.dir === dir && b.j === site.name);
  const car = { e, s: bar.s - dir * 7 * u, dir, v: 1, vmax: 8, tint: 0, route };
  const lights = time => {
    sim.setDay("work", time);
    return sim.signalLights().find(l => l.src === main.src && l.dir === dir);
  };
  assert.equal(lights(clock + 58).phase, "yellow");
  assert.equal(lights(clock + 58).leftPhase, "red");
  assert.equal(lights(at(17.5) + 58).leftPhase, "green");
  for (let n = 0; n < 40; n++) stepCars(sim.net, [car], STEP_DT_MAX, () => .5, clock + n * STEP_DT_MAX, plan);
  assert.ok(car.v < .1 && (bar.s - car.s) * dir > 0);
  assert.equal(lights(clock + 60).leftPhase, "green");
  for (let n = 0; n < 20 && (bar.s - car.s) * dir > 0; n++) {
    stepCars(sim.net, [car], STEP_DT_MAX, () => .5, clock + 60 + n * STEP_DT_MAX, plan);
  }
  assert.ok((bar.s - car.s) * dir < 0);
});

test("seek, warmup and pause share exactly the displayed simulation clock", async t => {
  const sim = await current(t);
  const peak = sim.signalLights();
  sim.setDay("work", 8 * 3600);
  assert.deepEqual(sim.signalLights(), peak);
  sim.setDay("work", -27);
  const midnight = sim.signalLights();
  sim.setDay("work", 86400 - 27);
  assert.deepEqual(sim.signalLights(), midnight);
  const target = 45;
  sim.setDay("work", target);
  const direct = sim.signalLights();
  sim.setDay("work", target - 300);
  sim.step(300);
  assert.deepEqual(sim.signalLights(), direct);
  assert.deepEqual(sim.signalLights(), direct);
  sim.step(25);
  assert.notDeepEqual(sim.signalLights(), direct);
});

test("Sansar East uses the nighttime, morning and evening cycle lengths", async t => {
  const sim = await current(t);
  const site = sim.n.file.signals.find(s => s.timing === "sansar");
  const phase = time => signalPhase(1, time + site.offsetS, sim.n.signalPlan, site.name);
  for (const [h, cycle] of [[6, 120], [16, 130], [22, 110]]) {
    assert.equal(phase(h * 3600), "green");
    assert.equal(phase(h * 3600 + cycle - 1), "red");
    assert.equal(phase(h * 3600 + cycle), "green");
  }
});
