import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerProject, read } from "./project-modules.mjs";

const project = registerProject();
const { airFootprintFilter, houseOutlets, stoveHouseRenderer, HOUSE_FLUE } = await import("../src/lib/air/stoveHouses.ts");
project.deregister();

const stoves = read("../public/data/stoves.json");
test("white building switch preserves 2D stove footprints and avoids duplicate 3D homes", () => {
  const ids = [5, 12, 19];
  assert.equal(airFootprintFilter(ids, false, true), "");
  assert.equal(airFootprintFilter(ids, false, false), "bid IN (5,12,19)");
  assert.equal(airFootprintFilter(ids, true, true), "bid NOT IN (5,12,19)");
  assert.equal(airFootprintFilter(ids, true, false), "1=0");
  assert.equal(airFootprintFilter([], false, false), "1=0");
});

const features = read("../public/data/stove_houses.geojson").features;
const sites = features.map(({ properties, geometry }) => ({
  attributes: properties, geometry: { x: geometry.coordinates[0], y: geometry.coordinates[1] },
}));

test("all stove homes match 2D footprints, dwellings and three-dimensional chimney sources", () => {
  const buildings = read("../public/data/buildings.geojson").features.map(f => f.properties)
    .filter(b => b.hh > 0).sort((a, b) => a.bid - b.bid);
  const ids = new Map(stoves.bid.map((bid, i) => [bid, stoves.dw[i] + 1]));
  const models = new Set(stoveHouseRenderer().uniqueValueInfos.map(s => s.value));
  assert.equal(houseOutlets(sites, null).size, stoves.stoves);
  assert.equal(sites.length, ids.size);
  for (const { attributes: a } of sites) {
    const b = buildings[a.did - 1];
    assert.equal(a.did, ids.get(a.bid));
    assert.equal(b.bid, a.bid);
    assert.equal(b.ug, "house");
    assert.equal(b.blk, a.blk);
    assert.equal(b.floors, a.floors);
    assert.ok(models.has(a.model) && a.model.startsWith(a.floors + "-"));
    assert.ok(a.width > 0 && a.depth > 0 && a.heading >= 0 && a.heading < 360);
  }
});

test("surviving roofs and displayed smoke match relocation and selected blocks for each site", () => {
  const { sites: plans } = read("../src/config/planLand.json");
  for (const plan of Object.values(plans)) {
    const removed = new Set(plan.gone.b);
    const goneDwellings = new Set(plan.gone.d);
    for (const blocks of [null, new Set(), new Set([sites[0].attributes.blk])]) {
      const outlets = houseOutlets(sites, blocks, removed);
      for (const { attributes: a } of sites) {
        assert.equal(outlets.has(a.bid), !goneDwellings.has(a.did) && (!blocks || blocks.has(a.blk)));
      }
    }
  }
});

test("all six GLBs fit their defined axes and terminate at the smoke outlet", () => {
  for (const { value, symbol } of stoveHouseRenderer().uniqueValueInfos) {
    const style = symbol.symbolLayers[0];
    const bytes = readFileSync(new URL("../public" + style.resource.href, import.meta.url));
    assert.equal(bytes.toString("ascii", 0, 4), "glTF");
    const gltf = JSON.parse(bytes.toString("utf8", 20, 20 + bytes.readUInt32LE(12)));
    const position = gltf.accessors[gltf.meshes[0].primitives[0].attributes.POSITION];
    const close = (a,b) => assert.ok(Math.abs(a - b) < .0001, a + " vs " + b);
    close(position.max[0] - position.min[0], style.width);
    close(position.max[2] - position.min[2], style.depth);
    close(position.max[1] - position.min[1], style.height);
    close(position.max[1], value.startsWith("1") ? HOUSE_FLUE.single : HOUSE_FLUE.double);
    close(position.min[1], -HOUSE_FLUE.foundation);
    assert.equal(style.anchor, "origin");
  }
});
