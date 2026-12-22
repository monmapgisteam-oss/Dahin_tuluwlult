// Run with Node 24+ from web: node --test scripts/baseline.test.mjs
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { baseline, floodExposure, residentialExposure, socialReach, vacantSummary, walkingReach } from "../src/lib/baseline.ts";

const json = path => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const { indicators, pop } = json("../src/config/params.json");
const units = json("../public/data/units.geojson").features.map(({ properties }) => ({ ...properties, raw: properties }));
const { cols, rows } = json("../public/data/dwellings.json");
const dwellings = rows.map(row => {
  const d = Object.fromEntries(cols.map((c, i) => [c, row[i]]));
  return { ...d, d };
});

test("all residents, ger districts and low-rise dwellings follow current boundaries", () => {
  const low = ["ger", "house"];
  const all = baseline(units, dwellings, [], indicators, false);
  const districts = units.filter(u => u.utype === "ger");
  const ids = new Set(districts.map(r => r.blk));
  const district = baseline(districts, dwellings, [], indicators, false);
  const houses = baseline(units, dwellings, low, indicators, false);
  const sum = (items, key) => items.reduce((s, r) => s + r[key], 0);
  assert.ok(districts.length > 1);
  assert.equal(all.samplePop, sum(dwellings, "pop"));
  assert.equal(district.samplePop, sum(dwellings.filter(w => ids.has(w.blk)), "pop"));
  assert.equal(houses.samplePop, sum(dwellings.filter(w => low.includes(w.kind)), "pop"));
  assert.equal(district.samplePop / pop.hhSize, sum(districts, "hh"));
  assert.equal(district.raw.far, sum(districts, "gfa") / (district.area * 1e4));
  assert.equal(district.raw.bcr, sum(districts, "fp") / (district.area * 100));
  assert.equal(district.raw.density, district.samplePop / district.area);
  assert.equal(district.raw.green, sum(districts, "green_m2") / district.samplePop);
  assert.equal(houses.raw.density, all.raw.density);
});

test("vacant land is evaluated on its own, weighted by area, and preserves missing values", () => {
  const a = { utype: "vacant", blk: 1, area_ha: 1, site: 0, site_ok: 0, site_ha: 0 };
  const b = { utype: "vacant", blk: 2, area_ha: 3, site: 80, site_ok: 80, site_ha: 2.4 };
  const c = { utype: "vacant", blk: 3, area_ha: 2, site: null, site_ok: null, site_ha: null };
  const v = vacantSummary([a, c, { ...b, utype: "ger" }, b]);
  assert.deepEqual(v.rows.map(r => r.blk), [2, 1, 3]);
  assert.deepEqual([v.area, v.coverage, v.site, v.site_ok, v.site_ha], [6, 4, 60, 60, 2.4]);
  assert.equal(vacantSummary([c]).site_ha, null);
  assert.equal(vacantSummary([a]).site_ha, 0);
});

test("coverage weights occupants, includes the radius and separates missing distances", () => {
  const sample = [
    { pop: 7, d: { school: 500, schoolpub: 700 } },
    { pop: 3.5, d: { school: 800, schoolpub: -1 } },
    { pop: 3.5, d: { school: null } },
  ];
  const ind = [{ id: "school", radius: 500 }];
  const [r] = walkingReach(sample, ind, false);
  assert.deepEqual([r.near, r.outside, r.missing, r.mean], [7, 3.5, 3.5, 600]);
  assert.equal(+r.coverage.toFixed(1), 66.7);
  const [pub] = walkingReach(sample, ind, true);
  assert.deepEqual([pub.known, pub.missing, pub.mean, pub.coverage], [7, 7, 700, 0]);
  assert.equal(walkingReach([], ind, false)[0].coverage, null);
  assert.equal(walkingReach(sample, [{ id: "school", radius: 800 }], false)[0].coverage, 100);
});

test("a full raster includes unassigned streets, but a block selection does not", () => {
  const grid = { mask: [1, 1, 1, 0, 1], units: [0, 1, 1, 1, 2], m: { cellGround: 10 } };
  const water = Float32Array.from([3, 0.1, 1, 4, NaN]);
  assert.deepEqual(floodExposure(grid, water, null), { area: 0.03, wet: 0.03, deep: 0.02, max: 3 });
  assert.deepEqual(floodExposure(grid, water, new Set([1])), { area: 0.02, wet: 0.02, deep: 0.01, max: 1 });
  assert.equal(floodExposure(grid, water, new Set([2])), null);
});

test("walking percentiles, approximation flags and service gaps follow household weights", () => {
  const sample = [
    { blk: 3, pop: 3.5, d: { school: 1100, schoolpub: -1 }, approx: 4 },
    { blk: 2, pop: 10.5, d: { school: 900, schoolpub: 1200 }, approx: 16 },
    { blk: 1, pop: 21, d: { school: 500, schoolpub: 950 } },
    { blk: 8, pop: 70, d: { school: -1, schoolpub: -1 } },
  ];
  const ind = [{ id: "school", radius: 500 }];
  const [r] = walkingReach(sample, ind, false);
  assert.deepEqual([r.median, r.p90, r.estimated, r.missing], [500, 900, 3.5, 70]);
  assert.deepEqual(r.gaps, [{ blk: 2, outside: 10.5 }, { blk: 3, outside: 3.5 }]);
  const [pub] = walkingReach(sample, ind, true);
  assert.deepEqual([pub.median, pub.p90, pub.estimated, pub.missing], [950, 1200, 10.5, 73.5]);
  const [unknown] = walkingReach([sample[3]], ind, true);
  assert.deepEqual([unknown.median, unknown.p90, unknown.gaps], [null, null, []]);
});

test("overlapping social gaps count each household once and exclude incomplete observations", () => {
  const sample = [
    { pop: 7, d: { kinder: 300, school: 500, schoolpub: 650, health: 600, healthfam: 400 } },
    { pop: 3.5, d: { kinder: 400, school: 510, schoolpub: 510, health: 650, healthfam: 600 } },
    { pop: 14, d: { kinder: 500, school: 510, schoolpub: 900, health: null, healthfam: 601 } },
    { pop: 7, d: { kinder: 301, school: 300, schoolpub: -1, health: 600, healthfam: 700 } },
  ];
  const ind = [{ id: "school", radius: 500 }, { id: "kinder", radius: 300 }, { id: "health", radius: 600 }];
  assert.deepEqual(socialReach(sample, ind, false), { known: 17.5, all: 7, none: 3.5, missing: 14 });
  assert.deepEqual(socialReach(sample, ind, true), { known: 24.5, all: 0, none: 14, missing: 7 });
  assert.equal(socialReach(sample, ind.slice(0, 2), true), null);
});

test("flood screening weights footprint area and counts residential structures once in their assigned block", () => {
  const assets = [
    { blk: 1, k: "g", kind: "ger", cells: [1, 1] },
    { blk: 2, k: "b", kind: "house", cells: [0, 90, 2, 10] },
    { blk: 2, k: "b", kind: "house", cells: [0, 91, 2, 9] },
    { blk: 2, k: "b", kind: "mixedres", cells: [0, 80, 1, 12, 2, 8] },
    { blk: 2, k: "p", kind: "house", cells: [2, 1] },
    { blk: 3, k: "b", kind: "aux", cells: [2, 1] },
    { blk: 3, k: "b", kind: "apt", cells: [3, 1] },
  ];
  const depth = Float32Array.from([0, 0.1, 1, NaN]);
  const { types, hotspots } = residentialExposure(assets, depth, null, []);
  assert.deepEqual(types.ger, { assessed: 1, wet: 1, deep: 0, missing: 0 });
  assert.deepEqual(types.house, { assessed: 2, wet: 1, deep: 1, missing: 0 });
  assert.deepEqual(types.multi, { assessed: 1, wet: 1, deep: 0, missing: 1 });
  assert.deepEqual(hotspots, [{ blk: 2, wet: 2, deep: 1 }, { blk: 1, wet: 1, deep: 0 }]);
  assert.deepEqual(residentialExposure(assets, depth, new Set([2]), ["ger", "house"]).hotspots,
    [{ blk: 2, wet: 1, deep: 1 }]);
});

test("modeled rain and walking results reconcile across the real ger district scope", () => {
  const districts = units.filter(r => r.utype === "ger");
  const blocks = new Set(districts.map(r => r.blk));
  const sample = baseline(districts, dwellings, [], indicators, false);
  const { assets } = json("../public/data/screening.json");
  const raw = readFileSync(new URL("../public/suit/flood_T100.u16", import.meta.url));
  const depth = Float32Array.from(new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2), x => x / 100);
  const { types, hotspots } = residentialExposure(assets, depth, blocks, []);
  assert.equal(types.ger.assessed, districts.reduce((n, u) => n + u.n_ger, 0));
  assert.equal(hotspots.reduce((n, r) => n + r.wet, 0), types.ger.wet + types.house.wet + types.multi.wet);
  assert.ok(hotspots.every(r => blocks.has(r.blk)));
  for (const r of sample.access) {
    assert.equal(r.gaps.reduce((n, gap) => n + gap.outside, 0), r.outside);
    assert.equal(r.near + r.outside + r.missing, sample.pop);
    assert.ok(r.p90 >= r.median);
  }
});
