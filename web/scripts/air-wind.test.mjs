import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { read, registerProject } from "./project-modules.mjs";

const project = registerProject();
const { createWindField, referenceSpeed } = await import("../src/lib/air/windField.ts");
const { windAt } = await import("../src/lib/air/dispersion.ts");
const { traceWind, STEPS, trailStart, paintWind } = await import("../src/lib/air/streamlines.ts");
const { wallIntersections } = await import("../src/lib/air/windWalls.ts");
const { AIR_SCALE } = await import("../src/lib/air/appearance.ts");
project.deregister();

const west = { u10: 4, sector: 12, cls: "E" };
const speed = ({ u, v }) => Math.hypot(u, v);
function dem(fn) {
  return { x0: -110, y1: 110, res: 20, w: 11, h: 11,
    z: Float32Array.from({ length: 121 }, (_, i) => fn(i % 11 - 5, 5 - Math.floor(i / 11))) };
}

test("wind uses the meteorological source bearing and preserves calm speeds", () => {
  const east = createWindField(west, 10)(0, 0);
  assert.equal(east.u, 4);
  assert.ok(Math.abs(east.v) < 1e-8);
  assert.equal(createWindField({ ...west, sector: 0 }, 10)(0, 0).v, -4);
  assert.equal(referenceSpeed(west, 60), windAt(4, 60, "E"));
  assert.equal(referenceSpeed({ ...west, u10: .3 }, 10), .3);
  assert.equal(speed(createWindField({ ...west, u10: 0 }, 10)(0, 0)), 0);
  assert.equal(windAt(0, 10, "E"), 1);
});

test("ridge speedup, lee shelter, contour steering and height attenuation follow the DEM", () => {
  const hill = dem((x, y) => 100 - x * x - y * y);
  const field = createWindField(west, 10, hill);
  assert.ok(speed(field(0, 0)) > 4);
  assert.ok(speed(field(60, 0)) < 4);
  assert.ok(field(-20, 20).v > 0);
  assert.ok(field(-20, -20).v < 0);
  const high = createWindField(west, 100, hill)(-20, 20);
  assert.ok(high.v / high.u < field(-20, 20).v / field(-20, 20).u);
  assert.ok(Math.abs(field(20.001, 0).u - field(19.999, 0).u) < .001);
});

test("missing DEM samples and edges return to the undisturbed wind", () => {
  const field = createWindField(west, 10, dem((x, y) => !x && !y ? NaN : 100 + 3 * y));
  const base = createWindField(west, 10)(0, 0);
  assert.deepEqual(field(0, 0), base);
  assert.deepEqual(field(-200, -500), base);
  assert.ok(Math.abs(field(-80, 0).v) < 1e-8);
  assert.ok(Math.abs(field(-70, 0).v) < Math.abs(field(-60, 0).v));
});

test("project DEM yields spatial variation within finite speed and direction bounds", () => {
  const { x0, y1, res, demF, demW: w, demH: h } = read("../public/flood/meta.json");
  const bytes = readFileSync(new URL("../public/flood/dem.f32", import.meta.url));
  const z = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
  const sample = createWindField(west, 10, { x0, y1, res: res * demF, w, h, z });
  let min = Infinity, max = -Infinity;
  for (let row = 0; row < h; row += 10) for (let col = 0; col < w; col += 8) {
    const wind = sample(x0 + col * res * demF, y1 - row * res * demF);
    const local = speed(wind);
    assert.ok(local >= 2.59 && local <= 5.41 && wind.u > 0 && Math.abs(wind.v / wind.u) < .39);
    min = Math.min(min, local);
    max = Math.max(max, local);
  }
  assert.ok(max - min > .5);
});

test("streamlines run downwind through the seed and project every point into the camera", () => {
  const project = (x, y) => ({ x: x * AIR_SCALE, y: -y * AIR_SCALE });
  const seed = { x: 0, y: 0 };
  const field = createWindField(west, 10);
  const line = traceWind(field, seed, 1, project, .25, 1);
  assert.equal(line.xy[STEPS], 0);
  for (let i = 0; i <= STEPS; i++) {
    assert.equal(line.xy[2*i], (i - STEPS / 2) * 8);
    assert.ok(Math.abs(line.xy[2*i + 1]) < .00001);
  }
  const tilted = traceWind(field, seed, 1, (x, y) => ({ x: y, y: x / 3 + Math.sin(x) }), .25, 1);
  assert.ok(tilted.xy[1] < tilted.xy[2*STEPS+1]);
  assert.notEqual(tilted.xy[3], tilted.xy[1]);
  assert.equal(traceWind(() => ({ u: 0, v: 0 }), seed, 1, project, .25, 1), null);
  assert.equal(traceWind(field, seed, 1, (x,y) => x > 20 ? null : project(x,y), .25, 1), null);
});

test("an integration step cannot jump across a narrow wall in either direction", () => {
  const blocked = wallIntersections([{ height: 20, rings: [[[3,-8],[4,-8],[4,8],[3,8]]] }]);
  assert.equal(blocked(-10, 0, 10, 0), true);
  assert.equal(blocked(10, 0, -10, 0), true);
  assert.equal(blocked(-10, 9, 10, 9), false);
  const field = createWindField(west, 10);
  const path = x => traceWind(field, { x, y: 0 }, 1, (x,y) => ({ x, y }), .25, 1, blocked);
  assert.equal(path(0).first, 0);
  assert.equal(path(0).last, STEPS / 2);
  assert.equal(path(9).first, STEPS / 2);
  assert.equal(path(9).last, STEPS);
});

test("wind strokes stay short in perspective and have no separate arrow path", () => {
  const project = (x, y) => ({ x: x * AIR_SCALE * 4, y });
  const line = traceWind(createWindField({ ...west, u10: 12 }, 10), { x: 0, y: 0 }, 1, project, .18, 1);
  const head = 18.36;
  assert.ok(Math.abs((head - trailStart(line, head)) * 32 - 23) < .001);
  let starts = 0, lines = 0;
  paintWind({
    beginPath() { starts++; }, moveTo() {}, quadraticCurveTo() {}, lineTo() { lines++; },
    createLinearGradient() { return { addColorStop() {} }; }, stroke() {},
  }, [line], 0);
  assert.equal(starts, 1);
  assert.equal(lines, 1);
});
