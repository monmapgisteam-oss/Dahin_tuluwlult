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
const { KTMS_CENTRE, roundabout, ktmsSnapshot } = await import("../src/lib/traffic/ktms.ts");
const { inside } = await import("../src/lib/polygons.ts");
const { CASES, makeSim } = await import("../src/lib/traffic/sim.ts");
const { DAY_SECONDS, DAY_PEAK_FACTOR, dayFactor } = await import("../src/lib/traffic/diurnal.ts");
const { exitDistances, isBus, PATIENCE_S, STEP_DT_MAX, stepCars, subKey, vehicleSpace } = await import("../src/lib/traffic/engine.ts");
imports.deregister();
project.deregister();

test("current traffic uses the clipped UBHub network and all households can reach an exit", async t => {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  assert.deepEqual(CASES.map(c => c.id), ["now", "plan"]);
  const sim = await makeSim("now", "soft.A");
  assert.equal(sim.n.key, "now-ubhub");
  assert.equal((await makeSim("plan", "soft.A")).n.key, "soft.A");
  const { edges, hh, portals } = sim.n.file;
  const { frame: { xmin, ymin, xmax, ymax } } = read("../src/config/ubhub.json");
  assert.ok(portals.length >= 2 && sim.n.entries.length > 0);
  for (const [axis, bound] of [[0, xmin], [0, xmax], [1, ymin], [1, ymax]]) {
    assert.ok(portals.some(p => Math.abs(p[axis] - bound) <= .01), "a portal on each side of the crop");
  }
  assert.equal(sim.net.portalSet.size, portals.length);
  assert.ok(exitDistances(sim.net).every(Number.isFinite));
  assert.equal(edges.reduce((sum, e) => sum + e.h, 0), hh);
  assert.equal(hh, read("../public/traffic/plans/now.json").hh);
  for (const edge of edges) {
    assert.ok(edge.p.every(([x, y]) => x >= xmin - .01 && x <= xmax + .01 && y >= ymin - .01 && y <= ymax + .01));
    assert.ok(edge.laneWidthM > 0 && edge.clearanceDm.length >= 2 && edge.clearanceDm.every(r => r > 0));
  }
  for (let second = 0; second < 120; second++) {
    sim.step(1);
    assert.ok(sim.poses().every(({ x, y }) => x >= xmin && x <= xmax && y >= ymin && y <= ymax));
  }
  assert.ok(sim.cars.length > 0);
});

test("KTMS yields to circulating traffic, tracks only inbound stops and releases the entry immediately when clear", async t => {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  const { n, net } = await makeSim("now", "soft.A");
  assert.equal((await makeSim("plan", "soft.A")).n.ktms, undefined);
  const links = n.ktms;
  assert.equal(links.entry.size, 3);
  assert.equal(links.circulating.size, 3);
  const first = roundabout(links), second = roundabout(links);
  const car = (key, left) => {
    const e = key >> 1, dir = key & 1 ? -1 : 1, d = left * net.unitsPerMeter;
    return { e, dir, v: 0, s: dir === 1 ? net.edges[e].length - d : d };
  };
  for (const [id, arm] of links.entry) {
    const entrant = { ...car(id, 22), v: 8 }, ring = [...links.circulating].find(([, i]) => i === arm)[0];
    const circle = { ...car(ring, 8), v: 4 };
    first.update([circle, entrant]);
    assert.ok(first.yieldGap(entrant) > 0);
    assert.equal(first.yieldGap(circle), undefined);
    assert.equal(second.yieldGap(entrant), undefined);
    first.update([entrant]);
    assert.equal(first.yieldGap(entrant), undefined, "no time lock after a gap opens");
    // A vehicle turning out past the tunnel splitter does not cross the entering lane.
    if (links.exits[arm] >> 1 === entrant.e) {
      circle.route = new Map([[circle.e, entrant.e]]);
      first.update([circle, entrant]);
      assert.equal(first.yieldGap(entrant), undefined);
    }
  }
  const entrant = car(links.entry.keys().next().value, 25);
  const circle = car(links.circulating.keys().next().value, 10);
  assert.equal(ktmsSnapshot(links, [entrant, circle, { ...entrant, dir: -1 }, { ...entrant, v: 4 }]).stopped, 1);
  // From the tunnel, travel around the circle to the west instead of taking
  // the shortcut against traffic through the southern half of the ring.
  for (const id of links.circulating.keys()) assert.ok(net.edges[id >> 1].oneway);
});

test("KTMS lanes join continuously, face forward and clear the tunnel hatch on all six routes", async t => {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  const sim = await makeSim("now", "soft.A");
  const { edges, nodes, unitsPerMeter: u } = sim.net;
  const [cx, cy] = KTMS_CENTRE;
  // UBHub anchors relative to the roundabout, in projected metres.
  const west = [-447,244], east = [244,-115], south = [61,-291];
  const w = [-118,99], nw = [-52,22], sw = [-40,-3], s = [11,-62], se = [39,-41];
  const e = [124,-33], ne = [55,16], n = [-22,58], tunnel = [31,-122], fork = [152,-48];
  const hatch = [[[0,-51],[20.66,-51.9],[20.14,-63.48],[22.3,-82.9],[24.5,-102.7]]];
  const routes = [
    [west,w,nw,sw,s,se,e,fork,east], [west,w,nw,sw,s,tunnel,south],
    [east,fork,e,ne,n,w,west], [east,fork,e,ne,n,nw,sw,s,tunnel,south],
    [south,tunnel,s,se,e,fork,east], [south,tunnel,s,se,ne,n,w,west],
  ];
  const node = ([x,y]) => nodes.findIndex(p => Math.hypot(p.x - cx - x, p.y - cy - y) < 3);
  for (const path of routes) {
    const way = path.map(node);
    const links = way.slice(1).map((to, i) => {
      const from = way[i];
      const edge = edges.findIndex(r => r.a === from && r.b === to || !r.oneway && r.b === from && r.a === to);
      assert.ok(edge >= 0, `missing directed link ${from} → ${to}`);
      return { edge, dir: edges[edge].a === from ? 1 : -1 };
    });
    const route = new Map(links.slice(1).map(({ edge }, i) => [links[i].edge, edge]));
    for (const ln of [0, 1]) {
      const car = { route, ln, v: 6, len: 4.6 };
      sim.cars = [car];
      let prev;
      for (const { edge, dir } of links) {
        const { length } = edges[edge], count = Math.ceil(length / (.5 * u));
        for (let i = 0; i <= count; i++) {
          const d = length * i / count;
          Object.assign(car, { e: edge, dir, s: dir === 1 ? d : length - d });
          const [p] = sim.poses();
          const where = `edge ${edge} lane ${ln} at ${(d/u).toFixed(1)}m`;
          if (prev) {
            const dx = p.x - prev.x, dy = p.y - prev.y;
            if (i === 0) assert.ok(Math.hypot(dx, dy) < .25 * u, "jump at " + where);
            else assert.ok(dx * p.ux + dy * p.uy > 0, "backward at " + where);
          }
          if (Math.abs(p.x - cx) < 35 && p.y < cy - 40) {
            for (const dx of [-p.length / 2, 0, p.length / 2]) for (const dy of [-p.width / 2, p.width / 2]) {
              const x = p.x - cx + dx * p.ux - dy * p.uy;
              const y = p.y - cy + dx * p.uy + dy * p.ux;
              assert.ok(!inside(hatch, x, y), "crossed hatching at " + where);
            }
          }
          prev = p;
        }
      }
    }
  }
});

test("KTMS queues form upstream at both weekday peaks, still discharge, and ease off peak", async t => {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  const sample = async hour => {
    const sim = await makeSim("now", "soft.A");
    const monitor = makeTrafficMonitor(sim.net, sim.n.ktms);
    const { ktms } = sim.n;
    let stoppedSeconds = 0, congested = false, reachedUpstream = false, discharged = false;
    const waiting = new Map();
    sim.setDay("work", hour * 3600 - 600);
    // Match the UI's ten-minute seek warmup, then observe five minutes of
    // playback. Starting from an empty network would undercount the peak.
    sim.step(900, (cars, dt) => {
      monitor.advance(cars, dt);
      const count = sim.t >= 600 ? ktmsSnapshot(ktms, cars).stopped : 0;
      stoppedSeconds += count * dt;
      if (count && !congested) {
        congested = monitor.snapshot(cars).junctions.congested.some(j => j.name === "КТМС-ийн тойрог");
      }
      const space = vehicleSpace(sim.net);
      for (const c of cars) {
        const key = 2*c.e + Number(c.dir < 0);
        const approach = ktms.inbound.get(key);
        if (waiting.has(c) && c.e !== waiting.get(c)) discharged = true;
        if (sim.t >= 600 && approach && c.v < 1 / 3.6) {
          waiting.set(c, c.e);
          if (approach.upstream > 0) reachedUpstream = true;
        }
        if (ktms.interior.has(key)) assert.ok(c.v >= 1 / 3.6, "vehicle stopped inside the roundabout");
        if (!sim.net.lanePaths.has(subKey(c.e, c.dir))) continue;
        assert.ok(space.fits(c), `overlap at ${hour}h on link ${c.e} at ${sim.t}s`);
        space.add(c);
      }
    });
    return { sim, stats: monitor.snapshot(sim.cars), stoppedSeconds, reachedUpstream, discharged, congested };
  };
  const night = await sample(4.5), noon = await sample(12);
  for (const hour of [8.5, 19.5]) {
    const { sim, stats, stoppedSeconds, reachedUpstream, discharged, congested } = await sample(hour);
    const { ktms } = sim.n;
    assert.ok(stoppedSeconds > 2 * Math.max(night.stoppedSeconds, noon.stoppedSeconds));
    assert.ok(congested && reachedUpstream);
    const stopped = sim.cars.filter(c => c.v < 1 / 3.6 && ktms.inbound.has(2*c.e + Number(c.dir < 0)));
    assert.equal(stopped.length, stats.ktms.stopped);
    assert.ok(discharged, "the queue continues to advance");
  }
});

test("a waiting UBHub car keeps its direction even after the patience timeout", async t => {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  const { net } = await makeSim("now", "soft.A");
  const node = [...net.portalSet].find(n => net.nodes[n].out.length === 1);
  const [e] = net.nodes[node].out;
  const edge = net.edges[e], dir = edge.b === node ? 1 : -1;
  const s = dir === 1 ? edge.length - 3 * net.unitsPerMeter : 3 * net.unitsPerMeter;
  const car = { e, s, dir, v: 0, vmax: 8, tint: 0, leaving: true, wait: PATIENCE_S + 1 };
  stepCars(net, [car], STEP_DT_MAX, () => .5);
  assert.equal(car.dir, dir);
  assert.ok((car.s - s) * dir >= 0);
});

test("UBHub traffic avoids dead ends and U-turns, with buses only on the two-way main corridor", async t => {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  const sim = await makeSim("now", "soft.A");
  const { edges, nodes, portalSet, busEdges } = sim.net;
  assert.ok(busEdges?.size, "current traffic has a bus route");
  const branches = sim.n.routes.entrances.filter(entry => entry.bus)
    .map(entry => [...entry.bus.keys()].filter(i => edges[i].oneway));
  assert.equal(branches.length, 2);
  assert.ok(branches.every(path => path.length > 0));
  assert.ok(branches[0].every(e => !branches[1].includes(e)), "opposite buses use separate branches at Sansar");
  for (const e of busEdges) {
    assert.ok(sim.n.file.edges[edges[e].src].c <= 3, "residential and service roads stay off the bus route");
  }
  const ends = nodes.flatMap((n, i) => n.out.filter(e => busEdges.has(e)).length === 1 ? [i] : []);
  assert.equal(ends.length, 2);
  assert.ok(ends.every(n => portalSet.has(n)));
  const { frame } = read("../src/config/ubhub.json");
  for (const x of [frame.xmin, frame.xmax]) {
    assert.ok(ends.some(n => Math.abs(nodes[n].x - x) < 2), "bus line spans the west and east boundaries");
  }
  const busesFrom = new Set(), trips = new Map();
  // Track cars by identity, since the active array is compacted after every step.
  // A 3 km trip can take over 10 minutes under peak traffic. Check both
  // directions over a 40-minute interval, including the queues at junctions.
  sim.step(2400, cars => {
    for (const car of cars) {
      const edge = edges[car.e], target = car.dir === 1 ? edge.b : edge.a;
      if (edge.oneway) assert.equal(car.dir, 1);
      const last = trips.get(car);
      if (last?.edge === car.e) {
        assert.equal(car.dir, last.dir, "car reversed on the same edge");
        assert.ok((car.s - last.s) * car.dir >= -1e-6, "car moved backwards");
        last.s = car.s;
        continue;
      }
      assert.ok(nodes[target].out.length > 1 || portalSet.has(target), "car entered a dead end");
      const origin = last?.origin ?? (car.dir === 1 ? edge.a : edge.b);
      const visited = last?.visited ?? new Set([origin]);
      assert.ok(!visited.has(target), "route circles back to a previous junction");
      visited.add(target);
      if (isBus(car)) {
        assert.ok(busEdges.has(car.e), "bus left its corridor");
        if (!last) {
          assert.ok(!car.leaving && ends.includes(origin), "bus must start at a route portal");
          assert.ok(sim.poses()[cars.indexOf(car)].length > 9 * sim.net.unitsPerMeter);
          busesFrom.add(origin);
        }
      }
      trips.set(car, { edge: car.e, dir: car.dir, s: car.s, origin, visited });
    }
  });
  assert.equal(busesFrom.size, 2, "both bus directions are active");
  let homes = 0, through = 0;
  const finishedBuses = new Set();
  for (const [car, { origin }] of trips) {
    if (!car.done) continue;
    const edge = edges[car.e], exit = car.dir === 1 ? edge.b : edge.a;
    assert.ok(portalSet.has(exit), "traffic can disappear only at an exit");
    if (car.leaving) homes++;
    else {
      assert.notEqual(origin, exit, "through trips must leave at a different portal");
      if (isBus(car)) finishedBuses.add(origin);
      else through++;
    }
  }
  assert.ok(homes > 0 && through > 0);
  assert.deepEqual(finishedBuses, busesFrom, "buses complete the entire corridor both ways");
});

test("Selbe daily profiles control current traffic after a seek, including weekend peaks", async t => {
  t.mock.method(globalThis, "fetch", async url => ({ ok: true, json: async () => read("../public" + url) }));
  for (const day of ["work", "rest"]) {
    assert.equal(dayFactor(day, 0), dayFactor(day, DAY_SECONDS));
    assert.equal(dayFactor(day, -60), dayFactor(day, DAY_SECONDS - 60));
  }
  assert.equal(dayFactor("work", 19.5 * 3600), 1);
  assert.equal(dayFactor("rest", 12.5 * 3600), DAY_PEAK_FACTOR.rest);
  async function at(day, hour) {
    const s = await makeSim("now", "soft.A");
    s.setDay(day, hour * 3600 - 300);
    s.step(300);
    const stats = makeTrafficMonitor(s.net).snapshot(s.cars);
    assert.equal(stats.buses, s.poses().filter(p => p.bus).length);
    return stats;
  }
  const night = await at("work", 3), morning = await at("work", 8.5), weekend = await at("rest", 12.5);
  assert.ok(night.cars < morning.cars && morning.cars < weekend.cars);
  assert.ok(morning.buses > 0 && weekend.buses > 0);
});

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
    stop = startReplay("soft.A", mode);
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
  setTraffic({ day: "rest", time: DAY_SECONDS - 1, speed: 20, playing: true });
  stop = startReplay("soft.A", "now");
  const timeout = Date.now() + 10000;
  while (!getTraffic().live && !getTraffic().replayError && Date.now() < timeout) await wait(10);
  assert.equal(getTraffic().live?.t, DAY_SECONDS - 1);
  frame(0);
  frame(100);
  assert.equal(getTraffic().live.t, DAY_SECONDS);
  assert.equal(getTraffic().playing, false);
  assert.equal(frames.size, 0);
  stop();
  setTraffic({ day: "work", time: 0 });

  await start("compare");
  assert.deepEqual(getTraffic().live, first);
  setTraffic({ playing: true, speed: 1 });
  for (let i = 0; i <= 2; i++) frame(100 * i);
  const tick = poses.now;
  frame(300);
  assert.ok(poses.now.some((p, i) => p.x !== tick[i].x || p.y !== tick[i].y), "current cars move between simulation ticks");
  for (let i = 4; i <= 10; i++) frame(100 * i);
  setTraffic({ playing: false });
  frame(1016);
  assert.deepEqual(getTraffic().live, oneSecond);
  checkBoth();
  stop();

  setTraffic({ playing: true });
  startReplay("soft.A", "compare")();
  await start("dense");
  assert.deepEqual(Object.keys(getTraffic().live.sides), ["dense"]);
  assert.equal(frames.size, 1);
  stop();
  assert.equal(frames.size, 0);
  assert.equal(getTraffic().live, null);
  runTraffic("soft.A")();
  await wait(10);
  assert.equal(getTraffic().busy, null);
  assert.equal(getTraffic().err, "");
});
