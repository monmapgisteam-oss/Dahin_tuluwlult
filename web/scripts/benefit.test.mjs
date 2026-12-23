// From web, with Node 24+: node --test scripts/benefit.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { read, registerProject } from "./project-modules.mjs";

const hooks = registerProject();
const { DEFAULT_RATES, SELBE_EMISSION, SERVICES, computeBenefit, coverage, environmentalLoad, benefitValue, sumImpacts } = await import("../src/lib/benefit.ts");
const { withRelocation } = await import("../src/lib/screening.ts");
const { scenQty } = await import("../src/lib/model.ts");
const { planReloc } = await import("../src/lib/clearance.ts");
const { PLAN_IDS } = await import("../src/lib/plans.ts");
const { DEFAULT_COST } = await import("../src/lib/cost.ts");
hooks.deregister();

const data = file => read("../public/data/" + file);
const geo = key => data(key + ".geojson").features.map(x => x.properties);
const { keepDid, assets } = data("screening.json");
const units = withRelocation(geo("units"), assets);
const SITES = ["A", "B"];
const land = read("../src/config/planLand.json").sites;
const leaving = Object.fromEntries(SITES.map(site => [site, new Set(land[site].gone.d)]));
const { cols, rows } = data("dwellings.json");
const dw = rows.map((r, i) => {
  const d = Object.fromEntries(cols.map((c, j) => [c, r[j]]));
  return { ...d, d, keep: keepDid.includes(i + 1), gone: { A: leaving.A.has(i + 1), B: leaving.B.has(i + 1) } };
});
const project = { dw, units, meta: data("meta.json"), feats: geo("plans"), streets: geo("plan_streets") };
const radius = Object.fromEntries(SERVICES.map(k => [k, 500]));
const { pop, scenario } = read("../src/config/params.json");
const { hhSize } = pop;
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-5, x + " != " + y);

test("dwelling and plan records map to the exported units without relying on sequential IDs", () => {
  const byUnit = new Map(units.map(u => [u.blk, u]));
  assert.equal(byUnit.size, project.meta.counts.units);
  for (const r of [...dw, ...project.feats, ...project.streets.filter(s => s.cls !== "existing")]) assert.ok(byUnit.has(r.blk), "Unmatched unit " + r.blk);
  for (const u of units) {
    const homes = dw.filter(w => w.blk === u.blk);
    near(homes.reduce((s, w) => s + w.pop, 0) / hhSize, u.hh);
  }
});

test("all site, floor and service variants reconcile with relocation and planning", () => {
  for (const id of PLAN_IDS) for (const site of SITES) {
    const survey = read("../public/benefits/" + id + "." + site + ".json");
    assert.deepEqual(Object.keys(survey.green).sort(), units.map(u => String(u.blk)).sort());
    for (const pubOnly of [false, true]) for (const floorDelta of [-2, 0, 2]) {
      const plan = { id, site, maxPhase: 3, floorDelta };
      const result = computeBenefit(project, units, plan, radius, pubOnly, DEFAULT_RATES, survey);
      assert.equal(result.status, "ready", "Route data are stale for " + JSON.stringify(plan));
      const { before, after, newHh, removedHh } = result.total;
      const housing = scenQty(project.feats, project.streets, units, plan, DEFAULT_COST);
      near(newHh, housing.hh);
      near(removedHh, planReloc(site, units, assets).hh);
      near(before.pop / hhSize, project.meta.hh);
      for (const unit of result.units.values()) near((unit.after.pop - unit.before.pop) / hhSize, unit.homes);
      for (const service of SERVICES) {
        const prior = coverage(before, service), future = coverage(after, service);
        assert.ok(future != null && future >= 0 && future <= 100);
        near(benefitValue(result.total, service), future - prior);
      }
      if (floorDelta !== 0) continue;
      // Independent row-level count catches accidental use of a block centre or a stale set of retained homes.
      const residents = dw.map((w, j) => leaving[site].has(j + 1) ? 0 : w.pop);
      const newHomes = project.feats.filter(f => f.scen === id && f.site === site && f.kind === "bld" && f.role === "res");
      residents.push(...newHomes.map(f => f.area * (f.floors - f.com) * pop.aptNetRatio / scenario.unitM2 * hhSize));
      assert.equal(residents.length, survey.walks.length);
      for (const service of SERVICES) {
        const col = pubOnly && service === "school" ? "schoolpub" : pubOnly && service === "health" ? "healthfam" : service;
        const i = survey.cols.indexOf(col);
        assert.ok(i >= 0);
        const inside = v => Number.isFinite(v) && v >= 0 && v <= radius[service];
        near(before.access[service].reached, dw.reduce((n, w) => n + (inside(w.d[col]) ? w.pop : 0), 0));
        near(after.access[service].reached, survey.walks.reduce((n, row, j) => n + (inside(row[i]) ? residents[j] : 0), 0));
        const matched = result.total.sameHome[service];
        let hh = 0, gained = 0, lost = 0, estimated = 0, gainedEst = 0, lostEst = 0;
        for (let j = 0; j < dw.length; j++) {
          const old = dw[j].d[col], now = survey.walks[j][i];
          if (!residents[j] || old < 0 || now < 0) continue;
          const count = residents[j] / hhSize;
          hh += count;
          if (inside(old) && !inside(now)) lost += count;
          if (inside(now) && !inside(old)) gained += count;
          if ((dw[j].approx | survey.walks[j].at(-1)) & (1 << i)) {
            estimated += count;
            if (inside(old) && !inside(now)) lostEst += count;
            if (inside(now) && !inside(old)) gainedEst += count;
          }
        }
        assert.deepEqual(matched, { hh, gained, lost, estimated, gainedEst, lostEst });
      }
    }
  }
});

test("an incompatible route file leaves the projected accessibility unknown", () => {
  const plan = { id: "soft", site: "A", maxPhase: 3, floorDelta: 0 };
  const survey = read("../public/benefits/soft.A.json");
  const bad = computeBenefit(project, units, plan, radius, false, DEFAULT_RATES, { ...survey, order: -1 });
  assert.equal(bad.status, "error");
  assert.equal(coverage(bad.total.after, "school"), null);
  assert.equal(bad.total.green, null);
  assert.equal(bad.total.sameHome.school.hh, 0);
  assert.equal(sumImpacts(bad.units.values()).after.green, null);
});

test("unknown emissions and sewerage do not count as zero, replacement heating is included", () => {
  const missing = environmentalLoad(100, 4.5, DEFAULT_RATES);
  assert.equal(missing.before.pmKg, null);
  assert.equal(missing.after.pmKg, null);
  assert.equal(missing.before.users, null);
  const model = environmentalLoad(100, 4.5, {
    ...DEFAULT_RATES, pitShare: 25, homesPerPit: 2.5, sewerShare: 80, emission: 5, replacement: 1.5,
  });
  assert.equal(model.before.pmKg, 2250);
  assert.equal(model.after.pmKg, 150);
  assert.equal(model.before.pits, 10);
  assert.equal(model.after.pits, 2);
  near(model.before.users, 25 * hhSize);
  near(model.after.users, 5 * hhSize);
});

test("only eligible homes switch, while the low-rise cohort keeps unaffected households", () => {
  const plan = { id: "soft", site: "A", maxPhase: 3, floorDelta: 0 };
  const survey = read("../public/benefits/soft.A.json");
  const inputs = { ...DEFAULT_RATES, emission: SELBE_EMISSION, replacement: 0, pitShare: 100, homesPerPit: 1 };
  const result = computeBenefit(project, units, plan, radius, false, inputs, survey);
  const { lowHh, gerHh, movingGers, removedHh, stove, latrine } = result.total;
  const relocation = planReloc("A", units, assets);
  near(gerHh, dw.filter(w => w.kind === "ger").length);
  near(lowHh, dw.filter(w => w.kind === "ger" || w.kind === "house").length);
  near(movingGers, relocation.gers);
  near(removedHh - movingGers, relocation.houses);
  const model = environmentalLoad(lowHh, DEFAULT_COST.coalT, inputs, removedHh);
  const movedOnly = environmentalLoad(removedHh, DEFAULT_COST.coalT, inputs);
  near(model.after.flues, lowHh - removedHh);
  near(model.after.pmKg, (lowHh - removedHh) * DEFAULT_COST.coalT * SELBE_EMISSION);
  near(model.before.pmKg - model.after.pmKg, movedOnly.before.pmKg - movedOnly.after.pmKg);
  near(model.before.stoves - model.after.stoves, stove);
  near(model.before.pitHomes - model.after.pitHomes, latrine);
  assert.equal(model.pending, null);
  // Төлөвлөх талбайтай хэсгүүд: нүүх өрх бүгд эдгээрт байна.
  const scope = units.filter(u => land.A.byUnit[u.blk]);
  const filtered = sumImpacts(scope.map(u => result.units.get(u.blk)));
  near(filtered.before.pop / hhSize, scope.reduce((s, u) => s + u.hh, 0));
  near(filtered.green, scope.reduce((s, u) => s + survey.green[u.blk][1] - survey.green[u.blk][0], 0));
  near(filtered.removedHh, removedHh);
  near(filtered.lowHh - filtered.removedHh, dw.filter(w => !w.gone.A && ["ger", "house"].includes(w.kind) && scope.some(u => u.blk === w.blk)).length);
  const unknown = computeBenefit(project, units, plan, radius, false, DEFAULT_RATES, survey);
  assert.equal(sumImpacts(scope.map(u => unknown.units.get(u.blk))).latrine, null);
});

test("partial connections and shared pits distinguish retired sources from actual cleanup", () => {
  const r = { ...DEFAULT_RATES, stoveShare: 80, heatShare: 50, homesPerFlue: 2,
    pitShare: 50, homesPerPit: 2, sewerShare: 80, cleanupShare: 75, emission: 2, replacement: 6 };
  const { before, after, heat, sewer, retired, cleaned, pending } = environmentalLoad(200, 4, r, 100);
  near(heat, 40);
  near(before.flues, 80);
  near(after.flues, 60);
  near(after.pmKg, 120 * 4 * 2 + 40 * 6);
  near(sewer, 40);
  near(retired, 20);
  near(cleaned, 15);
  near(pending, 5);
  near(after.pits, 30);
  near(after.nitrogen, 60 * hhSize * r.nitrogen / 1000);
  near(after.sludge, 60 * hhSize * r.sludge);
  const none = environmentalLoad(200, 4, r, 0);
  assert.deepEqual(none.before, none.after);
  near(none.retired, 0);
});
