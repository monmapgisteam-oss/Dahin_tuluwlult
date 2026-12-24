import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { read, registerProject } from "./project-modules.mjs";

const project = registerProject();
const { CELL, SOIL_SCALE, createSoilModel } = await import("../src/lib/soil/model.ts");
const { buildHistory } = await import("../src/lib/soil/history.ts");
const { isGone } = await import("../src/lib/planLand.ts");
project.deregister();

const home = { lon: 106.95, lat: 47.92, kind: "ger", pop: 3.5, gone: { A: true, B: false } };
const rates = { nitrogen: 4.5, pitShare: 100, homesPerPit: 1, sewerShare: 100, cleanupShare: 0 };
function close(a, b, precision = 1e-6) {
  assert.ok(Math.abs(a - b) <= precision * Math.max(1, Math.abs(b)), `${a} vs ${b}`);
}
function checkMass(f) {
  const total = f.values.reduce((sum, value) => sum + value, 0) * CELL ** 2 / 1e7;
  close(total, f.tonnes);
  assert.ok(f.values.every(v => v >= 0 && Number.isFinite(v)));
}

test("site eligibility, sewer connection and legacy cleanup are independent", () => {
  const before = createSoilModel([home], "B", rates, null);
  const connected = createSoilModel([home], "A", rates, null);
  const cleaned = createSoilModel([home], "A", { ...rates, cleanupShare: 100 }, null);
  assert.deepEqual(before.active, { before: 1, after: 1 });
  assert.deepEqual(before.curves.before, before.curves.after);
  assert.deepEqual(connected.active, { before: 1, after: 0 });
  assert.equal(connected.field("after", 0).zone, 0);
  assert.deepEqual(connected.field("after", 0).values, connected.field("before", 0).values);
  const initial = home.pop * rates.nitrogen * .5 * (1 - Math.exp(-.12 * 15)) / .12 / 1000;
  close(connected.curves.after[0], initial);
  close(connected.curves.after[20], initial * Math.exp(-.12 * 20));
  assert.equal(cleaned.field("after", 0).max, 0);
  assert.equal(cleaned.field("after", 20).over, 0);
  assert.ok(cleaned.field("before", 0).max > 0);
});

test("fractional use and cleanup scale the correct share, sharing changes counts only", () => {
  const custom = { ...rates, sewerShare: 50, pitShare: 60, cleanupShare: 40 };
  const single = createSoilModel([home], "A", custom, null);
  const shared = createSoilModel([home], "A", { ...custom, homesPerPit: 2 }, null);
  close(shared.active.before, .3);
  close(shared.active.after, .15);
  close(shared.pits[0].n, home.pop * .6 * rates.nitrogen * .5);
  close(shared.curves.after[0], shared.curves.before[0] * .8);
  close(shared.field("after", 1).zone, single.field("before", 1).zone * .25);
  assert.deepEqual(shared.curves, single.curves);
  checkMass(shared.field("after", 20));
});

test("unknown survey inputs, zero pit use and zero nitrogen remain distinct", () => {
  const missing = createSoilModel([home], "A", { ...rates, cleanupShare: null, pitShare: null, homesPerPit: null }, null);
  assert.deepEqual(missing.curves, createSoilModel([home], "A", rates, null).curves);
  const none = createSoilModel([home], "A", { ...rates, pitShare: 0 }, null);
  assert.equal(none.pits.length, 0);
  assert.equal(none.field("before", 0).max, 0);
  assert.equal(none.field("before", 0).zone, 0);
  const noLoad = createSoilModel([home], "A", { ...rates, nitrogen: 0 }, null);
  assert.ok(noLoad.field("before", 0).zone > 0);
  assert.equal(noLoad.field("before", 0).max, 0);
  assert.equal(createSoilModel([{ ...home, kind: "apt" }], "A", rates, null), null);
});

test("flat fallback has no drift, north-first projected terrain directs flow north downhill", () => {
  const flat = createSoilModel([home], "A", rates, null);
  const { nx, ny } = flat.grid;
  const centre = Math.floor(nx * ny / 2), mid = Math.floor(ny / 2);
  const v = flat.field("before", 0).values;
  close(v[centre - 2], v[centre + 2]);
  close(v[centre - nx * 2], v[centre + nx * 2]);
  close(v[centre + 2], v[centre + nx * 2]);
  assert.equal(flat.pits[0].slope, 0);
  const res = CELL / SOIL_SCALE;
  const dem = {
    x0: flat.grid.x0 / SOIL_SCALE, y1: (flat.grid.y0 + ny * CELL) / SOIL_SCALE, res, w: nx, h: ny,
    z: Float32Array.from({ length: nx * ny }, (_, i) => 1300 + .5 * (Math.floor(i / nx) - mid)),
  };
  const hill = createSoilModel([home], "A", rates, dem);
  close(hill.elevation[centre], 1300);
  close(hill.elevation[centre + nx], 1299.5);
  close(hill.pits[0].slope, .5 / CELL);
  close(hill.pits[0].uy, 1);
  const f = hill.field("before", 0);
  assert.ok(f.values[centre + nx * 3] > f.values[centre - nx * 3]);
  assert.ok(f.values[centre] > f.max * .5);
  checkMass(f);
  checkMass(hill.field("after", 20));
});

test("existing dwelling exposure counts households in multi-household buildings", () => {
  const homes = [home, { ...home, kind: "apt", pop: 35 }];
  const model = createSoilModel(homes, "B", rates, null);
  assert.equal(model.active.before, 1);
  assert.equal(model.field("before", 0).homes, 11);
  assert.equal(model.field("before", 0).pop, 38.5);
});

function projectData() {
  const { x0, y1, res, demF, demW: w, demH: h } = read("../public/flood/meta.json");
  const bytes = readFileSync(new URL("../public/flood/dem.f32", import.meta.url));
  const z = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  assert.equal(z.length, w * h);
  const dw = read("../public/data/dwellings.json").rows.map(([lon, lat, blk, pop, kind], i) =>
    ({ lon, lat, blk, pop, kind, gone: { A: isGone("A", "d", i + 1), B: isGone("B", "d", i + 1) } }));
  return { dw, dem: { x0, y1, res: res * demF, w, h, z } };
}

test("project DEM and dwellings conserve nitrogen across playback and seeking", () => {
  const { dw, dem } = projectData();
  const model = createSoilModel(dw, "A", rates, dem);
  assert.ok(model.pits.some(p => p.slope > .01));
  const first = model.field("before", 0);
  const snapshot = first.values.slice();
  checkMass(first);
  checkMass(model.field("before", 1));
  const end = model.field("before", 20);
  checkMass(end);
  assert.ok(end.tonnes > first.tonnes);
  const planned = model.field("after", 20);
  checkMass(planned);
  assert.ok(planned.tonnes < end.tonnes);
  assert.ok(planned.zone < end.zone);
  assert.ok(planned.over < end.over);
  assert.deepEqual(first.values, snapshot);
  assert.deepEqual(model.field("before", 0).values, snapshot);
});

test("history prefers construction, then decisions, then same-kind neighbours with recorded dates", () => {
  const dw = [home, home, home, home, { ...home, kind: "apt" }];
  const data = { version: 1, base: 2026, other: [[42, null, null]], rows: [
    [1, 2001, 2012], [2, null, 2010], [3, 2009, null], [4, null, null], [1, null, null],
  ] };
  const history = buildHistory(dw, data);
  assert.deepEqual(history.starts, [2001, 2010, 2009, 2009, 2026]);
  assert.deepEqual(history.counts, { built: 2, parcel: 1, inferred: 2 });
  assert.deepEqual(history.hidden(2009), { year: 2009, gers: [2], buildings: [1, 42] });
  assert.deepEqual(history.hidden(2026), { year: 2026, gers: [], buildings: [] });
  assert.throws(() => buildHistory([], data), /Mismatched/);
  assert.throws(() => buildHistory([home], { ...data, rows: [[1, 2027, null]] }), /Invalid/);
});

test("loads start in their recorded year and redevelopment cannot erase past inventory", () => {
  const dw = [home, { ...home, gone: { A: false } }, { ...home, kind: "apt", pop: 35 }];
  const history = buildHistory(dw, { version: 1, base: 2026, other: [],
    rows: [[1, 2002, null], [2, null, 2010], [1, 2021, null]] });
  const model = createSoilModel(dw, "A", { ...rates, cleanupShare: 100 }, null, history);
  const n = years => home.pop * rates.nitrogen * .5 * (1 - Math.exp(-.12 * years)) / .12 / 1000;
  assert.equal(model.past(2005), null);
  assert.equal(model.past(2027), null);
  close(model.past(2006).field.tonnes, n(5));
  assert.equal(model.past(2009).active, 1);
  assert.equal(model.past(2010).active, 2);
  close(model.past(2010).field.tonnes, n(9) + n(1));
  assert.equal(model.past(2020).households, 2);
  assert.equal(model.past(2021).households, 12);
  close(model.past(2026).field.tonnes, n(25) + n(17));
  close(model.field("after", 0).tonnes, n(17));
  checkMass(model.field("after", 0));
  const none = createSoilModel(dw, "A", { ...rates, pitShare: 0 }, null, history);
  assert.equal(none.past(2026).households, 12);
  assert.equal(none.past(2026).active, 0);
  assert.equal(none.past(2026).field.max, 0);
});

test("project map IDs, annual snapshots and the 2026 forecast boundary stay aligned", () => {
  const { dw, dem } = projectData();
  const data = read("../public/data/soil_history.json");
  const history = buildHistory(dw, data);
  const gers = [], buildings = [];
  data.rows.forEach(([id], i) => (dw[i].kind === "ger" ? gers : buildings).push(id));
  data.other.forEach(([id]) => buildings.push(id));
  for (const [file, key, ids] of [["gers", "gid", gers], ["buildings", "bid", buildings]]) {
    const actual = read("../public/data/" + file + ".geojson").features.map(f => f.properties[key]);
    assert.deepEqual(ids.sort((a, b) => a - b), actual.sort((a, b) => a - b));
  }
  const model = createSoilModel(dw, "A", rates, dem, history);
  let prev = null, saved;
  for (let y = 2006; y <= 2026; y++) {
    const p = model.past(y);
    checkMass(p.field);
    assert.equal(p.history.year, y);
    assert.equal(p.pits.length, p.active);
    assert.equal(p.pits.filter(pit => pit.since <= y).length, p.pits.length);
    close(p.field.tonnes, model.timeline[y - 2006]);
    if (prev) {
      assert.ok(p.households >= prev.households && p.active >= prev.active);
      assert.ok(p.field.tonnes >= prev.field.tonnes);
    }
    if (y === 2013) saved = p.field.values.slice();
    prev = p;
  }
  close(prev.households, 4325);
  assert.equal(prev.active, 1231);
  assert.deepEqual(prev.history, { year: 2026, gers: [], buildings: [] });
  assert.deepEqual(model.past(2013).field.values, saved);
  for (const when of ["before", "after"]) {
    assert.deepEqual(model.field(when, 0).values, prev.field.values);
    close(model.curves[when][0], prev.field.tonnes);
    checkMass(model.field(when, 20));
  }
});
