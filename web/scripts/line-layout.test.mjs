import { test } from "node:test";
import assert from "node:assert/strict";
import { registerProject, read } from "./project-modules.mjs";
registerProject();
const { separateLines } = await import("../src/lib/lineLayout.ts");
const a = [106.91, 47.92], b = [106.911, 47.92], c = [106.912, 47.92];

test("reversed overlaps fan out, reconnect and leave single segments unchanged", () => {
  const lines = [{key:"water", path:[a, b, c]}, {key:"sewer", path:[b, a]}, {key:"heat", path:[a, c]}];
  const original = structuredClone(lines);
  const [water, sewer, heat] = separateLines(lines, 1);
  assert.deepEqual(lines, original);
  assert.deepEqual(heat, [a, c]);
  assert.deepEqual(water.slice(-2), [b, c]);
  assert.deepEqual([water[0], sewer[0], sewer.at(-1)], [a, b, a]);
  assert.ok((water[1][1] - a[1]) * (sewer[1][1] - a[1]) < 0);
  assert.ok(Math.abs(separateLines(lines, .5)[0][1][1] - a[1]) < Math.abs(water[1][1] - a[1]));
});
test("duplicate paths within a single layer and crossings stay in place", () => {
  const lines = [{key:"water", path:[a,a,b]}, {key:"water", path:[b,a]}, {key:"sewer",path:[[106.9105,47.919],[106.9105,47.921]]}];
  assert.deepEqual(separateLines(lines,2), lines.map(l=>l.path));
});
test("real water and sewer lines stay connected across all sites and plans", () => {
  for (const plan of ["soft","super","local20","terrain","hybrid"]) for (const site of ["A","B"]) {
    const data = read(`../public/agents/${plan}.${site}/water.geojson`);
    const lines = data.features.filter(f=>f.geometry.type==="LineString").map(f=>({key:f.properties.k,path:f.geometry.coordinates}));
    const result = separateLines(lines,1.6);
    result.forEach((path,i)=>{
      assert.deepEqual(path[0],lines[i].path[0]);
      assert.deepEqual(path.at(-1),lines[i].path.at(-1));
      assert.ok(path.flat().every(Number.isFinite));
    });
    assert.ok(result.some((path,i)=>path !== lines[i].path));
  }
});
