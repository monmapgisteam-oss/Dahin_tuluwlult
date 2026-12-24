import assert from "node:assert/strict";
import test from "node:test";
import { registerProject } from "./project-modules.mjs";

const project = registerProject();
const { withBuildingWind } = await import("../src/lib/air/windWake.ts");
project.deregister();

const east = () => ({ u: 4, v: 0 });
const square = r => [[-r, -r], [r, -r], [r, r], [-r, r], [-r, -r]];
const tower = { rings: [square(10)], height: 20 };
const speed = ({ u, v }) => Math.hypot(u, v);

test("shelter moves to the lee side as the wind turns, then decays with distance", () => {
  const flow = withBuildingWind(east, [tower], 10);
  assert.ok(flow(40, 0).u < flow(-40, 0).u * .5);
  assert.ok(flow(40, 0).u < flow(85, 0).u);
  assert.deepEqual(flow(125, 0), east());
  assert.deepEqual(flow(40, 55), east());
  const reversed = withBuildingWind(() => ({ u: -4, v: 0 }), [tower], 10);
  const north = withBuildingWind(() => ({ u: 0, v: 4 }), [tower], 10);
  assert.equal(reversed(-40, 0).u, -flow(40, 0).u);
  assert.equal(north(0, 40).v, flow(40, 0).u);
  assert.equal(north(0, -40).v, flow(-40, 0).u);
});

test("wind separates around the windward face, and solid areas exclude courtyards", () => {
  const flow = withBuildingWind(east, [tower], 10);
  assert.ok(flow(-14, 5).v > 0 && flow(-14, -5).v < 0);
  assert.ok(flow(-14, 0).u < flow(-14, 5).u);
  assert.equal(speed(flow(0, 0)), 0);
  const court = withBuildingWind(east, [{ ...tower, rings: [square(10), square(3)] }], 10);
  assert.ok(speed(court(0, 0)) > 0);
  assert.equal(speed(court(8, 0)), 0);
});

test("higher streams clear roofs, calm wind stays calm and overlapping wakes stay bounded", () => {
  const low = withBuildingWind(east, [tower], 10);
  const high = withBuildingWind(east, [tower], 30);
  assert.ok(speed(high(0, 0)) > 0);
  assert.ok(high(25, 0).u > low(25, 0).u && high(25, 0).u < 4);
  assert.equal(withBuildingWind(east, [tower], 60), east);
  const row = [tower, tower, tower];
  const dense = withBuildingWind(east, row, 10);
  assert.ok(speed(dense(-14, 7)) <= 4.64);
  assert.equal(speed(dense(40, 0)), speed(low(40, 0)));
  const calm = withBuildingWind(() => ({ u: 0, v: 0 }), row, 10);
  assert.equal(speed(calm(21, 4)), 0);
});
