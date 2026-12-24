import { test } from "node:test";
import assert from "node:assert/strict";
import Graphic from "@arcgis/core/Graphic.js";
import GraphicsLayer from "@arcgis/core/layers/GraphicsLayer.js";
import { registerProject, read } from "./project-modules.mjs";
registerProject();
const { drawOverlay, hitOverlay, layerCounts } = await import("../src/lib/netGraphics.ts");
const layers = () => Object.fromEntries(["area", "edge", "line", "point"].map(k => [k, new GraphicsLayer()]));

test("water and sewer remain individually visible and selectable at both zoom levels", async () => {
  const { features } = read("../public/agents/soft.A/water.geojson");
  const l = layers();
  const lines = features.filter(f => f.geometry.type === "LineString");
  const find = k => l.line.graphics.find(g => g.attributes.k === k);
  drawOverlay(l, Graphic, features, 8192, []);
  assert.equal(l.line.graphics.length, lines.length);
  assert.equal(l.edge.graphics.length, lines.length);
  assert.equal(l.point.graphics.length, features.length - lines.length);
  const water = find("water"), sewer = find("sewer");
  assert.notEqual(water.symbol.color.toHex(), sewer.symbol.color.toHex());
  const view = { hitTest: async () => ({ results: [water, sewer, sewer].map(graphic => ({ graphic })) }) };
  const result = await hitOverlay(view, {}, l);
  assert.deepEqual(result.items, [water, sewer]);
  drawOverlay(l, Graphic, features, 2048, ["water"]);
  assert.ok(find("water").symbol.width > water.symbol.width);
  assert.equal(find("water").symbol.color.a, 1);
  assert.ok(find("sewer").symbol.color.a < .5);
  assert.equal(l.edge.graphics.length, lines.filter(f => f.properties.k === "water").length);
  drawOverlay(l, Graphic, [], 2048, []);
  assert.ok(Object.values(l).every(layer => !layer.graphics.length));
});

test("all agent graphics have valid geometry and renderable symbols", () => {
  const l = layers();
  const { order } = read("../public/agents/index.json");
  for (const domain of order) {
    const { layers: counts } = read(`../public/agents/soft.A/${domain}.json`);
    if (!Object.keys(counts).length) continue;
    const { features } = read(`../public/agents/soft.A/${domain}.geojson`);
    const mapped = layerCounts(features);
    assert.deepEqual(Object.keys(mapped).sort(), Object.keys(counts).sort());
    assert.equal(features.length, Object.values(mapped).reduce((a,b) => a+b, 0));
    if (domain === "transport") assert.equal(mapped.street_class, features.filter(f => f.properties.k === "street_class").length);
    drawOverlay(l, Graphic, features, 8192, []);
    for (const layer of Object.values(l)) for (const g of layer.graphics) {
      assert.ok(g.geometry && g.symbol, domain);
      if (g.geometry.type === "polyline") assert.ok(g.geometry.paths.flat(2).every(Number.isFinite));
    }
  }
});
