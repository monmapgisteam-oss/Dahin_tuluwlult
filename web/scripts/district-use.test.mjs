import test from "node:test";
import assert from "node:assert/strict";
import { registerProject } from "./project-modules.mjs";
registerProject();
const { inside, placeTags, sentenceOf, useOf } = await import("../src/lib/districtUse.ts");
const result = (r) => ({ hh: 0, pop: 0, bld: 0, work: 0, kinder: 0, school: 0, ...r });
const box = { type: "Polygon", coordinates: [[[106.95, 47.92], [106.96, 47.92], [106.96, 47.93], [106.95, 47.93], [106.95, 47.92]]] };

test("zone use follows the result, not the intended type", () => {
  assert.equal(useOf({ type: "slope", result: result({}) }), "green");
  assert.equal(useOf({ type: "infill", result: result({}) }), "keep");
  assert.equal(useOf({ type: "social", result: result({ bld: 7, work: 7 }) }), "work");
  assert.equal(useOf({ type: "slope", result: result({ bld: 4, hh: 53 }) }), "home");
  assert.equal(useOf({ type: "new", result: null }), null);
  assert.match(sentenceOf({ no: 6, name: "", type: "slope", kept: { a: 9 }, result: result({}) }), /^Шинэ барилга төлөвлөөгүй/);
});

test("labels never overlap and stay inside their zone", () => {
  const tags = Array.from({ length: 6 }, (_, i) => ({ at: [106.955, 47.925], texts: [`${i}. Нэртэй бүс\n10 айл`, String(i)], size: 11, rank: i, within: box }));
  const placed = placeTags(tags, [], 5000);
  assert.ok(placed.length >= 3);
  assert.equal(placed[0].tag.rank, 5);
  assert.equal(new Set(placed.map((p) => p.at.join())).size, placed.length);
  for (const p of placed) assert.ok(inside(p.at, box));
});
