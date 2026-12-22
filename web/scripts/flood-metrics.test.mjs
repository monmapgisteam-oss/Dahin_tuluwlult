import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import test from "node:test";
import { floodExposure } from "../src/lib/baseline.ts";
import { FLOOD_BANDS, floodBands } from "../src/lib/flood/metrics.ts";

const grid = {
  mask: Uint8Array.of(1, 1, 1, 1, 1, 1, 1, 0),
  units: Uint16Array.of(0, 1, 1, 2, 2, 2, 2, 1),
  m: { nx: 4, ny: 2, cellGround: 10 },
};
const depths = Float32Array.of(0.1, 0.3, 0.5, 1, 0.09, NaN, Infinity, 3);
const alpha = pixels => [...pixels.filter((_, i) => i % 4 === 3)];

test("each archived storm matches the local grid, rainfall, peak depths and full playback window", () => {
  const read = file => readFileSync(new URL("../public/" + file, import.meta.url));
  const m = JSON.parse(read("suit/meta.json"));
  const n = m.nx * m.ny, mask = read("suit/mask.u8");
  const { presets } = JSON.parse(read("flood/design_rain.json"));
  assert.deepEqual(presets.map(p => p.T), [10, 25, 50, 100]);
  for (const p of presets) {
    const bytes = gunzipSync(read(`suit/history_T${p.T}.bin.gz`));
    const steps = (p.d + 60) / 10 + 1;
    const start = bytes.length - (4 + steps) * n * 2;
    const [version, interval, preset, meta] = JSON.parse(bytes.subarray(0, start).toString().replace(/\0$/, ""));
    assert.equal(version, "ibah-1");
    assert.equal(interval, 10);
    assert.deepEqual(preset, p);
    assert.deepEqual(meta, m);
    assert.deepEqual(bytes.subarray(start, start + 2 * n), read(`suit/flood_T${p.T}.u16`));
    const fields = new Uint16Array(bytes.buffer, bytes.byteOffset + start);
    const band = i => fields.subarray(i * n, (i + 1) * n);
    const [peak, speed, arrival, hazard] = [0, 1, 2, 3].map(band);
    assert.ok(speed.some(v => v > 0) && hazard.some(v => v > 0));
    assert.ok(arrival.every((v, i) => !mask[i] || peak[i] < 10 || v <= (p.d + 60) * 100));
    assert.ok(band(4).every(v => v === 0));
    assert.ok(band(5).some(v => v >= 10));
    assert.notDeepEqual(band(5), band(3 + steps));
    for (let i = 0; i < steps; i++) assert.ok(band(i + 4).every((v, k) => v <= peak[k] + 1));
  }
});

test("flood band thresholds are inclusive and north-first pixels match the legend", () => {
  for (const [mode, thresholds] of Object.entries({
    depth: [0.1, 0.3, 0.5, 1], speed: [0, 0.5, 1.5, 3], arrival: [0, 15, 30, 60], hazard: [0, 0.75, 1.25, 2],
  })) {
    const values = mode === "depth" ? depths : Float32Array.of(...thresholds, 5, 6, 7, 8);
    const view = floodBands(grid, null, depths, values, mode, null);
    assert.deepEqual(view.areas, [0.01, 0.01, 0.01, 0.01]);
    assert.equal(view.min, values[0]);
    assert.equal(view.max, values[3]);
    assert.deepEqual(alpha(view.pixels), [255, 255, 255, 255, 0, 0, 0, 0]);
    for (let band = 0; band < 4; band++) {
      const color = Buffer.from(view.pixels.slice(4 * band, 4 * band + 3)).toString("hex");
      assert.equal("#" + color, FLOOD_BANDS[mode][band].color);
      const pick = floodBands(grid, null, depths, values, mode, band);
      assert.deepEqual(pick.areas, view.areas);
      assert.equal(pick.max, view.max);
      assert.equal(pick.min, view.min);
      assert.deepEqual(alpha(pick.pixels), Array.from(grid.mask, (_, i) => i === band ? 255 : 0));
    }
  }
});

test("arrival excludes dry sentinel and missing values, and respects the selected blocks", () => {
  const times = Float32Array.of(5, 10, 20, -1, NaN, Infinity, 58, 8);
  const water = new Float32Array(times.length).fill(1);
  const result = floodBands(grid, new Set([1, 2]), water, times, "arrival", null);
  assert.deepEqual(result.areas, [0.01, 0.01, 0.01, 0]);
  assert.deepEqual(alpha(result.pixels), [0, 255, 255, 0, 0, 0, 255, 0]);
  assert.equal(result.min, 10);
  assert.equal(result.max, 58);
  const none = floodBands(grid, new Set(), water, times, "arrival", null);
  assert.deepEqual(none.areas, [0, 0, 0, 0]);
  assert.equal(none.min, null);
  assert.equal(none.max, null);
  assert.equal(none.pixels.some(Boolean), false);
});

test("project flood maps reconcile with the ИБАХ table for all storms and a block selection", () => {
  const read = file => readFileSync(new URL("../public/suit/" + file, import.meta.url));
  const m = JSON.parse(read("meta.json"));
  const mask = Uint8Array.from(read("mask.u8"));
  const units = new Uint16Array(Uint8Array.from(read("units.u16")).buffer);
  const site = { m, mask, units };
  for (const T of [10, 25, 50, 100]) {
    const cm = new Uint16Array(Uint8Array.from(read(`flood_T${T}.u16`)).buffer);
    const depth = Float32Array.from(cm, v => v / 100);
    assert.equal(depth.length, m.nx * m.ny);
    const index = depth.findIndex((d, i) => mask[i] && units[i] > 0 && d >= 0.1);
    assert.notEqual(index, -1);
    for (const blocks of [null, new Set([units[index]])]) {
      const table = floodExposure(site, depth, blocks);
      const { areas, max, pixels } = floodBands(site, blocks, depth, depth, "depth", null);
      assert.ok(Math.abs(areas.reduce((a, b) => a + b) - table.wet) < 1e-9);
      assert.equal(areas[3], table.deep);
      assert.equal(max, table.max);
      assert.equal(pixels.length, m.nx * m.ny * 4);
      assert.equal(pixels[index * 4 + 3], 255);
    }
  }
});
