// From web: node --test scripts/plans.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PLAN_IDS } from "../src/lib/plans.ts";

const read = file => JSON.parse(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
const geo = name => read("public/data/" + name + ".geojson").features.map(f => f.properties);
const units = geo("units");
const byUnit = new Map(units.map(u => [u.blk, u]));
const moved = [...geo("buildings").filter(b => b.redev && !b.keep), ...geo("gers").filter(g => g.redev).map(g => ({ ...g, hh: 1 }))];
const { pop, scenario } = read("src/config/params.json");
const retained = read("src/config/planRetained.json");
const grading = read("src/config/planGrading.json");
const buildings = geo("plans").filter(f => f.kind === "bld");
const meshes = read("public/scen3d/plans.json").b;
const now = read("public/traffic/plans/now.json");
const ids = new Set(PLAN_IDS);

test("five distinct plans have building, road, street and tree geometries", () => {
  assert.equal(ids.size, 5);
  for (const layer of ["plans", "plan_roads", "plan_streets", "plan_trees"]) {
    assert.deepEqual(new Set(geo(layer).map(f => f.scen)), ids);
  }
  const roads = geo("plan_roads");
  for (const kind of ["road", "walk"]) {
    assert.deepEqual(new Set(roads.filter(f => f.kind === kind).map(f => f.scen)), ids);
  }
  assert.equal(new Set(PLAN_IDS.map(id => buildings.filter(b => b.scen === id).map(b => b.area).join(","))).size, ids.size);
});

test("each proposal is attached to its current analysis unit and phase", () => {
  assert.equal(byUnit.size, units.length);
  for (const layer of ["plans", "plan_streets"]) {
    for (const f of geo(layer)) {
      const u = byUnit.get(f.blk);
      assert.ok(u, layer + " blk " + f.blk);
      assert.equal(f.zone, u.utype);
      assert.equal(f.phase, u.phase);
      assert.ok([1, 2, 3].includes(f.phase));
    }
  }
  for (const blk of Object.keys(retained)) assert.ok(byUnit.get(+blk)?.redev);
});

test("all lots have a valid, balanced terrain calculation", () => {
  const lots = geo("plans").filter(f => f.kind === "lot");
  assert.equal(lots.length, Object.keys(grading).length);
  for (const lot of lots) {
    const pad = grading[lot.lot];
    assert.ok(pad && Number.isFinite(pad.level) && pad.cut >= 0);
    assert.ok(Math.abs(pad.cut - pad.fill) <= .01);
  }
});

for (const id of PLAN_IDS) test(id + " · matching 2D / 3D buildings and traffic for all phase, reserve and floor settings", () => {
  for (const phase of [1, 2, 3]) for (const reserve of [false, true]) {
    const key = id + "_" + phase + (reserve ? "_v" : "");
    const net = read("public/traffic/plans/" + key + ".json");
    assert.ok(net.portals.length && net.edges.length, key);
    const active = buildings.filter(b => b.scen === id && (b.zone === "ger" ? b.phase <= phase : reserve));
    const mesh = meshes.filter(b => b.s === id && (b.z === "ger" ? b.p <= phase : reserve));
    assert.deepEqual(mesh.map(b => [b.fl, b.com, b.role]), active.map(b => [b.floors, b.com, b.role]));
    const displaced = units.filter(u => u.redev && u.phase <= phase)
      .reduce((n, u) => n + u.hh - (retained[u.blk]?.hh ?? 0), 0);
    assert.equal(displaced, moved.filter(b => byUnit.get(b.blk)?.phase <= phase).reduce((n, b) => n + b.hh, 0));
    for (const delta of [-2, -1, 0, 1, 2, 3]) {
      const name = delta ? key + ":" + delta : key;
      const plan = delta ? net.alt[name] : net;
      const dense = now.alt[name];
      const area = active.filter(b => b.role === "res")
        .reduce((m2, b) => m2 + b.area * (Math.max(2, b.floors + delta) - b.com), 0);
      const households = now.hh - displaced + area * pop.aptNetRatio / scenario.unitM2;
      assert.ok(Math.abs(plan.hh - households) < 0.051, name);
      assert.equal(plan.hh, dense.hh, name);
      assert.equal(dense.h.length, now.edges.length);
      if (delta) assert.equal(plan.h.length, net.edges.length);
    }
  }
});
