import assert from "node:assert/strict";
import test from "node:test";
import { read, registerProject } from "./project-modules.mjs";

const hooks = registerProject();
const { DEFAULT_RATES, benefitMap, benefitValue, benefitText, benefitLegend, benefitScope, sumImpacts, walkMinutes } = await import("../src/lib/benefit.ts");
const { syncViews } = await import("../src/lib/compareViews.ts");
hooks.deregister();

const { pop: { hhSize } } = read("../src/config/params.json");
const rates = { ...DEFAULT_RATES, stoveShare: 80, heatShare: 50, pitShare: 50, sewerShare: 80 };
const unit = (blk, hh, added, moved) => {
  const u = sumImpacts([]);
  u.before.pop = hh * hhSize;
  u.after.pop = (hh + added - moved) * hhSize;
  u.before.green = hh * 20;
  u.after.green = (hh + added) * 20;
  u.before.access.school = { people: 100, reached: 20 };
  u.after.access.school = { people: 100, reached: 80 };
  return { ...u, blk, lowHh: hh, stoveHh: hh, stoveMovingHh: moved, newHh: added, removedHh: moved, homes: added - moved,
    green: u.after.green - u.before.green, stove: moved * 0.4, latrine: moved * 0.4 };
};
const group = [unit(1, 100, 180, 50), unit(2, 230, 0, 0), unit(3, 10, 30, 10), unit(4, 20, 10, 0)];
const b = { units: new Map(group.map(u => [u.blk, u])), total: sumImpacts(group) };

test("citizen summaries and both maps use the selected area and population-weighted walking time", () => {
  const left = unit(1, 3, 0, 0), right = unit(2, 1, 0, 0);
  const speed = read("../src/config/params.json").scenario.local20.walkMPerMin;
  Object.assign(left.before.access.school, { people: 3, metrePeople: 3 * 2 * speed });
  Object.assign(right.before.access.school, { people: 1, metrePeople: 10 * speed });
  const units = [left, right], project = { units: new Map(units.map(u => [u.blk, u])), total: sumImpacts(units) };
  const minutes = (group, selected) => walkMinutes(benefitScope(project, units, group, selected).summary.before, "school");
  assert.equal(minutes(units, null), 4);
  assert.equal(minutes(units, 2), 10);
  assert.equal(minutes([left], 2), 2);
  assert.equal(minutes([], null), null);
});

test("camera links propagate position, zoom and rotation both ways and stop on close", () => {
  const changes = new Map();
  let active, copies = 0;
  const observe = (read, changed) => {
    read();
    const v = active;
    changes.set(v, changed);
    return { remove: () => changes.delete(v) };
  };
  const view = scale => ({
    ready: true, scale, rotation: 0, center: { x: 1, y: 2 },
    get destroyed() { active = this; return false; },
    get viewpoint() { return { clone: () => ({ scale: this.scale, rotation: this.rotation, center: { ...this.center } }) }; },
    set viewpoint(v) { copies++; Object.assign(this, v); changes.get(this)?.(); },
  });
  const a = view(5000), b = view(2200);
  const off = syncViews(a, b, observe);
  assert.equal(b.scale, 5000);
  b.center.x = 20; b.rotation = 12; changes.get(b)();
  assert.deepEqual(a.viewpoint.clone(), b.viewpoint.clone());
  a.scale = 1200; changes.get(a)();
  assert.equal(b.scale, 1200);
  assert.equal(copies, 3);
  off();
  assert.equal(changes.size, 0);
});

test("side-by-side benefit maps use one scale per metric and show levels for the same household group", () => {
  for (const [id, now, next] of [
    ["homes", "100", "230"], ["green", "2,000 м²", "5,600 м²"], ["school", "20.0%", "80.0%"],
    ["stove", "80", "60"], ["latrine", "50", "30"],
  ]) {
    const before = benefitMap(b, id, "before", rates), after = benefitMap(b, id, "after", rates);
    assert.equal(before.labels[1], now);
    assert.equal(after.labels[1], next);
    assert.equal(before.legend.length, 5);
    assert.deepEqual(before.legend, after.legend);
    if (id === "homes") assert.equal(before.colors.get(2), after.colors.get(1));
    const diff = benefitMap(b, id, "change", rates);
    assert.equal(diff.labels[1], benefitText(benefitValue(group[0], id), id));
    assert.deepEqual(diff.legend, benefitLegend(b, id));
  }
  assert.equal(benefitMap(b, "traffic", "before", rates), null);
});

test("unknown coverage, sewerage and green space leave blocks uncoloured", () => {
  const row = { ...sumImpacts([]), blk: 9, lowHh: 12, removedHh: 8, latrine: null };
  row.after.green = null;
  const missing = { units: new Map([[row.blk, row]]), total: row };
  for (const id of ["school", "latrine", "green"]) {
    const view = benefitMap(missing, id, "after", DEFAULT_RATES);
    assert.equal(view.colors.size, 0);
    assert.equal(view.labels[9], undefined);
  }
  assert.equal(benefitMap(missing, "latrine", "after", DEFAULT_RATES).legend.length, 1);
});
