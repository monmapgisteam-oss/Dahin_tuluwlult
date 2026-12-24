// From web with Node 24+: node --test scripts/air-dispersion.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { registerProject } from "./project-modules.mjs";

const project = registerProject();
const { STABILITY, downwind, plumeField, plumeTable, settling } = await import("../src/lib/air/dispersion.ts");
project.deregister();

// Retain the original full-grid evaluation as an independent check of the
// four-sigma crop, lookup rounding and per-source Float32 accumulation.
function reference(sources, c, g, T = plumeTable(c)) {
  const out = new Float32Array(g.nx * g.ny), [dx, dy] = downwind(c.sector), H2 = c.wake.H ** 2, last = T.sy.length - 1;
  for (const s of sources) {
    const k = 1e6 * s.q / (Math.PI * T.u);
    for (let j = 0; j < g.ny; j++) {
      const py = g.y0 + (j + 0.5) * g.cell - s.y;
      for (let i = 0; i < g.nx; i++) {
        const px = g.x0 + (i + 0.5) * g.cell - s.x, x = px * dx + py * dy;
        if (x <= 0 || x > c.maxDist) continue;
        const idx = Math.min(last, Math.round(x / T.step)), sy = T.sy[idx], yc = px * dy - py * dx;
        if (Math.abs(yc) > 4 * sy) continue;
        const sz = T.sz[idx];
        out[j * g.nx + i] += k / (sy * sz) * Math.exp(-(yc * yc) / (2 * sy * sy) - H2 / (2 * sz * sz)) * T.dep[idx];
      }
    }
  }
  return out;
}

const grid = { x0: 7991012.14, y0: 4083451.31, cell: 20, nx: 47, ny: 39 };
const stack = { u10: 3.21, wake: { H: 4, sy0: 2, sz0: 1.5 }, vs: settling(1.5, 1500), maxDist: 603 };
const sources = [
  [0, .5, .2], [12.00001, 2, 1], [24.5, 20.5, 1], [6.99999, 18, 1],
  [-2.5, 31.45, .027], [34, 42, 1], [47, 0, .05], [50.125, 32.6, .05],
].map(([i, j, q]) => ({ x: grid.x0 + grid.cell * i, y: grid.y0 + grid.cell * j, q }));

test("cropped PM2.5 fields equal full-grid evaluation at every cell", () => {
  for (const cls of STABILITY) {
    for (const sector of [0, 1.2, 2, 4, 6, 8, 10, 12, 13.37, 14, 15.99, 16.1]) {
      const c = { ...stack, sector, cls };
      for (const step of [5, 10, 57]) {
        const table = plumeTable(c, step);
        assert.deepEqual(plumeField(sources, c, grid, table), reference(sources, c, grid, table),
          `class ${cls}, wind sector ${sector}, lookup step ${step}`);
      }
    }
  }
});

test("chunked fields accumulate into the same buffer with unchanged rounding", () => {
  const c = { ...stack, cls: "E", sector: 310.1 / 22.5 };
  const table = plumeTable(c);
  const out = plumeField([], c, grid, table);
  assert.ok(out.every(v => v === 0));
  for (let i = 0; i < sources.length; i += 3) {
    assert.equal(plumeField(sources.slice(i, i + 3), c, grid, table, out), out);
  }
  assert.ok(out.some(v => v > 0));
  assert.deepEqual(out, reference(sources, c, grid));
});
