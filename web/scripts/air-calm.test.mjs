import assert from "node:assert/strict";
import test from "node:test";
import { registerProject } from "./project-modules.mjs";

const project = registerProject();
const { createCalmModel, paintCalm, CALM_COLORS } = await import("../src/lib/air/calm.ts");
project.deregister();

const grid = { nx: 51, ny: 39, x0: 8040000, y0: 4112000, cell: 20 };
const { nx, ny, x0, y0, cell } = grid;
const index = (x, y) => y * nx + x;
const stove = (x, y, q) => ({ x: x0 + (x + .5) * cell, y: y0 + (y + .5) * cell, q });
const sources = { before: [stove(17, 24, 2)], after: [stove(17, 24, 1)] };
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-4, `${a} ≈ ${b}`);

test("calm smoke peaks at the stove, spreads symmetrically and counts high cells in hectares", () => {
  const { before } = createCalmModel(grid, sources, Array(24).fill(1))(19, 1);
  assert.equal(before.calm, true);
  assert.deepEqual(before.grid, grid);
  const { values, max, peak, highHa } = before.field;
  assert.ok(values instanceof Float32Array && values.length === nx * ny);
  assert.ok(values.every(v => v >= 0 && v <= 100));
  assert.equal(peak, index(17, 24));
  close(values[peak], max);
  close(max, 100);
  const east = values[index(18, 24)];
  assert.ok(east > 0 && east < max);
  for (const [x, y] of [[16, 24], [17, 23], [17, 25]]) close(values[index(x, y)], east);
  close(highHa, values.filter(v => v >= 60).length * cell ** 2 / 10000);
});

test("both plans, seasons and hours share the before winter peak without mutating previous frames", () => {
  const model = createCalmModel(grid, sources, Array(24).fill(1).fill(2, 18, 21));
  const peak = model(20, 1);
  const snapshot = peak.before.field.values.slice();
  close(peak.before.field.max, 100);
  close(peak.after.field.max, 50);
  assert.equal(peak.after.field.highHa, 0);
  close(model(9, 1).before.field.max, 50);
  close(model(20, .5).before.field.max, 50);
  close(model(9, .5).after.field.max, 12.5);
  assert.deepEqual(peak.before.field.values, snapshot);
});

test("removing a cluster moves the peak to the remaining stoves", () => {
  const retained = stove(38, 24, 1);
  const before = [stove(10, 24, 1), stove(10, 24, 1), retained];
  const pair = createCalmModel(grid, { before, after: [retained] }, Array(24).fill(1))(19, 1);
  assert.equal(pair.before.field.peak, index(10, 24));
  assert.equal(pair.after.field.peak, index(38, 24));
  close(pair.after.field.max, 50);
});

test("the peak label uses the cell centre and skips holes between project units", () => {
  const box = r => [[-r,-r], [r,-r], [r,r], [-r,r], [-r,-r]];
  const units = [
    { properties: { name: "A" }, geometry: { type: "Polygon", coordinates: [box(.1), box(.0001)] } },
    { properties: { name: "B" }, geometry: { type: "MultiPolygon", coordinates: [[box(.00001)], [box(.0001)]] } },
  ];
  const g = { x0: -5, y0: -10, cell: 20, nx: 5, ny: 5 };
  const src = { before: [{ x: 4, y: 1, q: 1 }], after: [] };
  const pair = createCalmModel(g, src, Array(24).fill(1), { units, mercatorScale: .5 })(12, 1);
  assert.deepEqual(pair.before.hotspot, { x: 10, y: 0, unit: "B" });
  assert.equal(pair.after.hotspot, undefined);
});

test("a late stove pulse spreads and weakens for two hours across midnight", () => {
  const heat = Array(24).fill(0);
  heat[23] = 1;
  const model = createCalmModel(grid, sources, heat);
  const [fresh, previous, oldest] = [23, 0, 1].map(h => model(h, 1).before.field);
  assert.ok(fresh.max > previous.max && previous.max > oldest.max && oldest.max > 0);
  const spread = field => field.values[index(21, 24)] / field.max;
  assert.ok(spread(fresh) < spread(previous) && spread(previous) < spread(oldest));
  for (const hour of [2, 22]) assert.equal(model(hour, 1).before.field.max, 0);
});

test("empty scenarios and zero heating have neither hotspots nor invalid values", () => {
  const heat = Array(24).fill(1);
  const empty = createCalmModel(grid, { before: [], after: [] }, heat)(19, 1);
  const cleared = createCalmModel(grid, { before: sources.before, after: [] }, heat)(19, 1);
  const cold = createCalmModel(grid, sources, Array(24).fill(0))(19, 1);
  for (const { field } of [empty.before, empty.after, cleared.after, cold.before, cold.after]) {
    assert.equal(field.peak, null);
    assert.equal(field.max, 0);
    assert.equal(field.highHa, 0);
    assert.deepEqual(field.values, new Float32Array(nx * ny));
  }
});

test("calm raster puts north on top, clears stale pixels and preserves the sampled field", () => {
  const rgba = new Uint8ClampedArray(nx * ny * 4).fill(255);
  const values = new Float32Array(nx * ny);
  values[index(17, 24)] = 100;
  const original = values.slice();
  paintCalm(rgba, values, grid);
  assert.deepEqual(values, original);
  const top = 4 * index(17, ny - 1 - 24);
  assert.ok(rgba[top + 3] > 0);
  assert.deepEqual([...rgba.slice(top, top + 3)], [...Buffer.from(CALM_COLORS.at(-1).slice(1), "hex")]);
  assert.equal(rgba[4 * index(17, 24) + 3], 0);
  paintCalm(rgba, new Float32Array(nx * ny), grid);
  for (let i = 3; i < rgba.length; i += 4) assert.equal(rgba[i], 0);
});
