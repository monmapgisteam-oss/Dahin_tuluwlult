import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { registerProject } from "./project-modules.mjs";

const project = registerProject();
const { runFields } = await import("../src/lib/air/fields.ts");
const { plumeField } = await import("../src/lib/air/dispersion.ts");
project.deregister();

const grid = { x0: 0, y0: 0, cell: 20, nx: 12, ny: 10 };
const input = {
  grid,
  cases: Array.from({ length: 24 }, (_, h) => ({
    u10: 3, sector: 11 + h / 24, cls: "D", wake: { H: 4, sy0: 2, sz0: 1.5 }, vs: .0001, maxDist: 200,
  })),
  rates: Array.from({ length: 24 }, (_, h) => h * .004),
  sources: { before: [{ x: 30, y: 90, q: 1 }, { x: 35, y: 105, q: .5 }], after: [] },
  people: [{ k: 0, pop: 4 }, { k: 51, pop: 10 }],
};

function simulate(data, reprioritize = false) {
  const responses = [];
  return new Promise(resolve => {
    const job = runFields(data, 19, "after", response => {
      // A worker detaches each raster before calculating the following hour.
      const transfer = response.type === "hour" ? [response.field.values.buffer] : [];
      responses.push(structuredClone(response, { transfer }));
      if (responses.length === 2 && reprioritize) job.priority(7, "before");
      if (responses.length === 50) resolve(responses);
    });
  });
}

test("seeking prioritizes the chosen hour and preserves both complete daily results", { timeout: 5000 }, async () => {
  const results = await simulate(input, true);
  assert.deepEqual(results.slice(0, 4).map(r => [r.hour, r.when]),
    [[19, "after"], [19, "before"], [7, "before"], [7, "after"]]);
  for (const when of ["before", "after"]) {
    const fields = results.filter(r => r.type === "hour" && r.when === when);
    assert.equal(new Set(fields.map(r => r.hour)).size, 24);
    const sum = new Float64Array(grid.nx * grid.ny);
    for (const { hour, field } of fields) {
      const expected = new Float32Array(sum.length);
      const c = input.cases[hour];
      for (const [offset, weight] of [[-1, .1], [-.5, .2], [0, .4], [.5, .2], [1, .1]]) {
        const v = plumeField(input.sources[when], { ...c, sector: c.sector + offset }, grid);
        for (let k = 0; k < v.length; k++) expected[k] += weight * v[k];
      }
      for (let k = 0; k < expected.length; k++) {
        expected[k] *= input.rates[hour];
        sum[k] += expected[k];
      }
      assert.deepEqual(field.values, expected);
    }
    const average = sum.map(x => x / 24);
    const day = results.find(r => r.type === "day" && r.when === when).day;
    assert.deepEqual(day, {
      max: Math.max(...average),
      over50: average.filter(x => x >= 50).length * .0004,
      over15: average.filter(x => x >= 15).length * .0004,
      pop50: input.people.reduce((n, p) => n + (average[p.k] >= 50 ? p.pop : 0), 0),
    });
    if (when === "before") assert.ok(day.pop50 > 0);
    else assert.equal(day.max, 0);
  }
});

test("matching sources produce identical, independently transferable rasters", { timeout: 5000 }, async () => {
  const results = await simulate({ ...input, sources: {
    before: input.sources.before, after: structuredClone(input.sources.before),
  } });
  const before = results.filter(r => r.when === "before");
  const after = results.filter(r => r.when === "after");
  assert.equal(before.length, 25);
  assert.ok(before[0].field.max > 0);
  assert.notEqual(before[0].field.values.buffer, after[0].field.values.buffer);
  assert.deepEqual(before, after.map(r => ({ ...r, when: "before" })));
});

test("browser fallback and worker use the same source order and field scale", { timeout: 5000 }, async t => {
  const before = Array.from({ length: 132 }, (_, i) => ({ x: 5 + i % 30, y: 70 + i % 50, q: .01 + i % 3 }));
  const data = { ...input, sources: { before, after: [] } };
  const first = () => new Promise(resolve => {
    const job = runFields(data, 11, "before", r => { job.stop(); resolve(r); });
  });
  const worker = await first();
  globalThis.document = {};
  t.after(() => { delete globalThis.document; });
  assert.deepEqual(await first(), worker);
});

test("stopping a job cancels pending map and summary updates", async () => {
  let count = 0;
  const job = runFields(input, 7, "before", () => { count++; job.stop(); });
  await wait(50);
  assert.equal(count, 1);
});
