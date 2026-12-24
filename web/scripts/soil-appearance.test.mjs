import assert from "node:assert/strict";
import test from "node:test";
import { registerProject } from "./project-modules.mjs";

const project = registerProject();
const { SOIL_SCALE } = await import("../src/lib/soil/model.ts");
const { SOIL_BANDS } = await import("../src/lib/soil/soilStore.ts");
const { observeSoil, paintSoil, publishSoil, sampleSoil } = await import("../src/lib/soil/appearance.ts");
project.deregister();

const g = { x0: 34, y0: 7, nx: 24, ny: 15, cell: 4 };
const size = g.nx * g.ny;
const fieldOf = v => ({ g, values: new Float32Array(size).fill(v) });

test("north-up nitrogen raster matches the legend and the projected map probe", () => {
  const field = fieldOf(0);
  const pixels = new Uint8ClampedArray(size * 4).fill(255);
  const probe = (i, j) => sampleSoil(field, (g.x0 + (i + .5) * g.cell) / SOIL_SCALE,
    (g.y0 + (j + .5) * g.cell) / SOIL_SCALE);
  SOIL_BANDS.forEach(([value], i) => { field.values[i + i * g.nx] = value; });
  paintSoil(pixels, { field }, "nitrogen", 1);
  SOIL_BANDS.forEach(([value, hex], i) => {
    const k = 4 * (i + (g.ny - i - 1) * g.nx);
    assert.equal(probe(i, i), value);
    assert.deepEqual([...pixels.slice(k, k + 3)], [...Buffer.from(hex.slice(1), "hex")]);
    assert.ok(pixels[k + 3] > 0);
  });
  assert.equal(probe(0, g.ny - 1), 0);
  assert.equal(pixels[3], 0);
  assert.equal(probe(-1, 3), null);
  assert.equal(probe(5, g.ny), null);
});

test("natural earth texture is stable, terrain-sensitive, and leaves empty cells transparent", () => {
  const pixels = new Uint8ClampedArray(size * 4 * 9);
  const field = fieldOf(680), original = field.values.slice();
  paintSoil(pixels, { field }, "soil", 3);
  const flat = pixels.slice();
  assert.ok(new Set(flat.filter((_, i) => i % 4 === 0)).size > 20);
  paintSoil(pixels, { field, elevation: Float32Array.from({ length: size }, (_, i) => i % g.nx) }, "soil", 3);
  assert.notDeepEqual(pixels, flat);
  paintSoil(pixels, { field }, "soil", 3);
  assert.deepEqual(pixels, flat);
  assert.deepEqual(field.values, original);
  paintSoil(pixels, { field: fieldOf(0) }, "soil", 3);
  assert.ok(pixels.every(v => v === 0));
});

test("comparison and single view receive the correct period and drop stale fields on exit", () => {
  const before = { field: fieldOf(300) }, after = { field: fieldOf(12) };
  const seen = [], left = [];
  const stopSingle = observeSoil(undefined, scene => seen.push(scene));
  const stopLeft = observeSoil("before", scene => left.push(scene));
  publishSoil({ before, after, when: "after" });
  stopLeft();
  publishSoil(null);
  stopSingle();
  assert.deepEqual(seen, [null, after, null]);
  assert.deepEqual(left, [null, before]);
});
