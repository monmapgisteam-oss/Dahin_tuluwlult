import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { read, registerProject } from "./project-modules.mjs";

const hooks = registerProject();
const { assess, countStructures, suitableHa, stateOf, withRelocation } = await import("../src/lib/screening.ts");
const { BLD_USE } = await import("../src/lib/config.ts");
const { MODELS, DEFAULT_W, combine, scoreGrid, summarize } = await import("../src/lib/suit.ts");
hooks.deregister();
const { assets, cells } = read("../public/data/screening.json");
const geo = name => read("../public/data/" + name + ".geojson").features.map(f => f.properties);

test("overview counts mapped buildings and gers separately from households in the selected blocks", () => {
  const units = geo("units"), buildings = geo("buildings"), gers = geo("gers");
  assert.deepEqual(countStructures(assets, units), {
    ger: 418, house: 813, apt: 78, service: 348, industrial: 79, aux: 1003,
  });
  const empty = { ger: 0, house: 0, apt: 0, service: 0, industrial: 0, aux: 0 };
  for (const rows of [[], units.filter(u => u.n_ger > 0), ...units.map(u => [u])]) {
    const scope = new Set(rows.map(r => r.blk));
    const expected = { ...empty, ger: gers.filter(g => scope.has(g.blk)).length };
    for (const b of buildings) if (scope.has(b.blk)) expected[BLD_USE[b.ug].group]++;
    assert.deepEqual(countStructures(assets, rows), expected);
  }
});

test("both floor settings reconcile with parcel, building and ger map features", () => {
  const join = read("../public/data/svc_join.json");
  for (const [k, layer] of Object.entries({p:"parcels", b:"buildings", g:"gers"})) {
    const records = new Map(assets.filter(a => a.k === k).map(a => [a.id, a]));
    for (const dataset of [geo(layer), Object.values(join[k])]) {
      assert.equal(records.size, dataset.length);
      for (const row of dataset) {
        const a = records.get(row[k + "id"]);
        assert.equal(row.blk, a.blk);
        assert.equal(row.scan1, stateOf(a,1));
        assert.equal(row.scan2, stateOf(a,2));
        if (a.c1 === 2) assert.equal(a.c2, 2);
        if (a.k === "b" && a.floors >= 3) assert.equal(a.c1, 2);
      }
    }
  }
  const groups = cap => [0,1,2].map(i => assets.filter(a => a.k === "p" && stateOf(a,cap) === i).length);
  assert.deepEqual(groups(1), [248,1052,70]);
  assert.deepEqual(groups(2), [291,1009,70]);
});

test("retained households are excluded from estimated relocation and rent", () => {
  const units = geo("units").filter(u => u.redev);
  const sum = (list, field) => list.reduce((s, x) => s+x[field], 0);
  const active = withRelocation(units, assets);
  const zone = new Set(units.map(r => r.blk));
  const ger = geo("gers").filter(g => zone.has(g.blk));
  const allHomes = geo("buildings").filter(b => zone.has(b.blk) && b.ug === "house");
  const moving = allHomes.filter(b => !b.keep);
  assert.equal(sum(active,"n_ger"),ger.length);
  assert.equal(sum(active,"n_house"),moving.length);
  assert.equal(sum(active,"hh_low"),ger.length + moving.length);
  assert.equal(sum(units,"hh_low") - sum(active,"hh_low"),allHomes.length - moving.length);
});

test("default T100 suitability partitions assets and area consistently with the 4 m grid", () => {
  const bin = name => {
    const b = readFileSync(new URL("../public/suit/" + name, import.meta.url));
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
  };
  const mask = new Uint8Array(bin("mask.u8"));
  assert.equal(mask.length, cells);
  const raw = {}, scores = {};
  for (const def of MODELS) {
    const v = def.id === "flood" ? Float32Array.from(new Uint16Array(bin("flood_T100.u16")), x=>x/100) : new Float32Array(bin(def.id+".f32"));
    assert.equal(v.length, cells);
    raw[def.id] = v;
    scores[def.id] = scoreGrid(def, v, mask);
  }
  const grid = combine(scores, DEFAULT_W, { mask, raw });
  const { areas } = summarize(grid, read("../public/suit/meta.json"));
  const ids = new Uint16Array(bin("units.u16"));
  const units = geo("units");
  const cellsByUnit = new Map(units.map(u=>[u.blk,[0,0]]));
  for (let i=0;i<grid.length;i++) {
    if (!ids[i] || !Number.isFinite(grid[i])) continue;
    const bins = cellsByUnit.get(ids[i]);
    assert.ok(bins);
    bins[0]++;
    if (grid[i]*100>=65) bins[1]++;
  }
  for (const u of units) {
    const [all, suitable] = cellsByUnit.get(u.blk);
    assert.ok(all>0);
    if (u.site == null) continue;
    assert.ok(u.site_ha>=0 && u.site_ha<=u.area_ha);
    assert.ok(Math.abs(u.site_ha - u.area_ha*suitable/all)<.002, u.name);
  }
  const { levels, conflict } = assess(assets, grid, raw.slope, raw.flood);
  assert.equal((areas[0]+areas[1]).toFixed(2), "135.85");
  for (const [key,n] of Object.entries({g:418,house:813,b:2321})) {
    assert.equal(new Set(levels.flatMap(l => l[key])).size, n);
  }
  assert.equal(levels[0].g.length + levels[1].g.length, 321);
  assert.equal(levels[0].house.length + levels[1].house.length, 675);
  assert.equal(conflict,96);
  assert.equal(suitableHa(assets,1,grid).toFixed(2),"7.75");
  assert.equal(suitableHa(assets,2,grid).toFixed(2),"9.44");
});
