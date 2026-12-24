import assert from "node:assert/strict";
import test from "node:test";
import { registerProject } from "./project-modules.mjs";

const project = registerProject();
const { AIR_SCALE, paintConcentration, makeRaster, sampleAir, visibleStacks } = await import("../src/lib/air/appearance.ts");
const { AIR_BANDS } = await import("../src/lib/air/airStore.ts");
project.deregister();

const grid = { nx: 44, ny: 34, x0: 0, y0: 0, cell: 20 };
const { nx, ny } = grid;
const sample = (x, y) => y * nx + x;
const pixel = (x, y) => 4 * ((ny - 1 - y) * nx + x);

test("local smoke and chimney markers follow structure visibility without changing PM exposure", () => {
  const ger = { ger: true, q: 1 }, house = { ger: false, q: 1 };
  const scene = { grid, field: { values: new Float32Array([27]) }, sources: [ger, house] };
  const onlyGers = visibleStacks(scene, { gers: true, buildings: false });
  assert.deepEqual(onlyGers.sources, [ger]);
  assert.equal(onlyGers.field, scene.field);
  assert.deepEqual(visibleStacks(scene, { gers: false, buildings: true }).sources, [house]);
  assert.deepEqual(visibleStacks(scene, { gers: false, buildings: false }).sources, []);
  assert.deepEqual(visibleStacks(scene, { gers: true, buildings: true }).sources, [ger, house]);
});

test("the map probe reads the original cell in Web Mercator coordinates", () => {
  const values = new Float32Array(nx * ny);
  values[sample(12, 21)] = 81.25;
  const scene = { grid: { ...grid, x0: 100, y0: 50 }, field: { values } };
  const at = (i, j) => sampleAir(scene, (100 + (i + .5) * 20) / AIR_SCALE, (50 + (j + .5) * 20) / AIR_SCALE);
  assert.equal(at(12, 21), 81.25);
  assert.equal(at(12, 20), 0);
  assert.equal(at(-1, 21), null);
  assert.equal(at(nx, 21), null);
});

test("an empty field clears even a previously painted layer", () => {
  const rgba = new Uint8ClampedArray(nx * ny * 4).fill(255);
  paintConcentration(rgba, new Float32Array(nx * ny), grid);
  for (let p = 3; p < rgba.length; p += 4) assert.equal(rgba[p], 0);
});

test("north is up, the displayed colors match the legend and the source grid stays intact", () => {
  const values = new Float32Array(nx * ny), rgba = new Uint8ClampedArray(values.length * 4);
  AIR_BANDS.forEach(([level], i) => { values[sample(12 + i, 21)] = level; });
  const original = values.slice();
  paintConcentration(rgba, values, grid);
  assert.deepEqual(values, original);
  let alpha = 0;
  AIR_BANDS.forEach(([, color], i) => {
    const p = pixel(12 + i, 21);
    assert.deepEqual([...rgba.slice(p, p + 3)], [...Buffer.from(color.slice(1), "hex")]);
    assert.ok(rgba[p + 3] >= alpha && rgba[p + 3] > 0);
    alpha = rgba[p + 3];
    assert.equal(rgba[pixel(12 + i, 12) + 3], 0);
  });
  assert.ok(alpha > rgba[pixel(12, 21) + 3]);
});

test("PM2.5 fades smoothly at all four edges without a rectangular outline", () => {
  const rgba = new Uint8ClampedArray(nx * ny * 4);
  paintConcentration(rgba, new Float32Array(nx * ny).fill(100), grid);
  const alpha = (x, y) => rgba[pixel(x, y) + 3];
  for (const edge of [d => alpha(d, 16), d => alpha(nx - 1 - d, 16),
    d => alpha(22, d), d => alpha(22, ny - 1 - d)]) {
    assert.equal(edge(0), 0);
    assert.ok(edge(0) < edge(3) && edge(3) < edge(7) && edge(7) < edge(12));
    assert.equal(edge(12), alpha(22, 16));
  }
});

test("smoke changes over time in the plume and leaves clean air transparent", t => {
  let pixels;
  const context = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: image => { pixels = image.data.slice(); },
  };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => context }) };
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  const values = new Float32Array(nx * ny);
  values[sample(17, 21)] = 200;
  const original = values.slice();
  const scene = { grid, field: { values }, wind: { u10: 3, sector: 12, cls: "D", wake: { H: 4 } } };
  const { animate } = makeRaster(scene, false);
  animate(0);
  const alpha = () => pixels.filter((_, i) => i % 4 === 3);
  const first = alpha();
  assert.ok(first.some(a => a > 0));
  animate(2);
  assert.notDeepEqual(alpha(), first);
  assert.deepEqual(values, original);
  values.fill(0);
  makeRaster(scene, false).animate(2);
  assert.ok(alpha().every(a => a === 0));
});
