import { test } from "node:test";
import assert from "node:assert/strict";
import { read, registerProject } from "./project-modules.mjs";

const project = registerProject();
const { windBuildings, currentWindBuildings, indexWindPlans, plannedWindBuildings } =
  await import("../src/lib/air/windBuildings.ts");
project.deregister();

const buildings = read("../public/data/buildings.geojson");
const stoves = read("../public/data/stoves.json");
const plans = read("../public/data/plans.geojson");
const { sites } = read("../src/config/planLand.json");
const current = currentWindBuildings(buildings, stoves.bid);

test("existing obstacles preserve footprint parts and use projected XY and physical model heights", () => {
  const byId = new Map(buildings.features.map(f => [f.properties.bid, f.properties]));
  const stoveIds = new Set(stoves.bid);
  assert.equal(current.length, buildings.features.reduce((n, f) => n + f.geometry.coordinates.length, 0));
  assert.equal(new Set(current.map(b => b.bid)).size, byId.size);
  for (const b of current) {
    const p = byId.get(b.bid);
    assert.equal(b.blk, p.blk);
    assert.equal(b.stove, stoveIds.has(b.bid));
    assert.equal(b.height, b.stove ? (p.floors === 1 ? 5.1 : 8) : Math.max(1, p.floors) * 3.2);
    for (const ring of b.rings) {
      assert.deepEqual(ring[0], ring.at(-1));
      for (const [x,y] of ring) assert.ok(Math.abs(x - 11905663) < 5000 && Math.abs(y - 6094942) < 5000);
    }
  }
});

test("all plans remove the correct buildings and apply the floor adjustment only to residences", () => {
  const index = indexWindPlans(plans);
  for (const [site, config] of Object.entries(sites)) {
    const removed = new Set(config.gone.b);
    const kept = current.filter(b => !removed.has(b.bid));
    for (const id of new Set(plans.features.map(f => f.properties.scen))) {
      const added = plans.features.filter(({properties: p}) =>
        p.scen === id && p.site === site && p.kind === "bld");
      for (const delta of [-4, 0, 2]) {
        const scene = plannedWindBuildings(current, index, site, id, delta);
        assert.equal(scene.length, kept.length + added.length);
        assert.ok(kept.every((b,i) => scene[i] === b));
        added.forEach(({properties: p}, i) => {
          const b = scene[kept.length + i];
          assert.equal(b.blk, p.blk);
          assert.equal(b.height, 3.2 * (p.role === "res" ? Math.max(2, p.floors + delta) : p.floors));
        });
      }
    }
  }
});

test("comparison and changing hours share a single fetch per project file and stable scenario arrays", async t => {
  const files = { "/data/buildings.geojson": buildings, "/data/stoves.json": stoves, "/data/plans.geojson": plans };
  const requests = t.mock.method(globalThis, "fetch", async path => ({ ok: true, json: async () => files[path] }));
  const [a, b] = await Promise.all([windBuildings(), windBuildings()]);
  assert.equal(a, b);
  assert.equal(requests.mock.callCount(), 2);
  const [c, d] = await Promise.all([windBuildings("A", "soft"), windBuildings("A", "soft", 0)]);
  assert.equal(c, d);
  assert.notEqual(c, await windBuildings("A", "soft", 1));
  assert.notEqual(c, await windBuildings("B", "soft"));
  assert.equal(requests.mock.callCount(), 3);
  await assert.rejects(windBuildings("B"));
});
