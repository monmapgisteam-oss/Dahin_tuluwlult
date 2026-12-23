// Quickly verify the cached simulation output against all planning and network inputs.
import assert from "node:assert/strict";
import test from "node:test";
import { read, registerProject } from "./project-modules.mjs";

const hooks = registerProject();
const { PLAN_IDS } = await import("../src/lib/plans.ts");
const { DEFAULT_COST } = await import("../src/lib/cost.ts");
const { scenQty } = await import("../src/lib/model.ts");
const { planReloc } = await import("../src/lib/clearance.ts");
hooks.deregister();

const report = read("../src/config/planTraffic.json");
const peak = read("../src/config/peakShift.json");
const { traffic: T } = read("../src/config/params.json");
const net = key => read("../public/traffic/plans/" + key + ".json");
const geo = key => read("../public/data/" + key + ".geojson").features.map(f => f.properties);
const units = geo("units"), { assets } = read("../public/data/screening.json");
const SITES = ["A", "B"];
const plans = geo("plans"), streets = geo("plan_streets");
const now = net("now");

function checkRun(run, households) {
  assert.equal(run.runs, 3);
  assert.ok(Math.abs(run.hh - households) < 0.06);
  assert.ok(run.kmhRange[0] <= run.kmh && run.kmh <= run.kmhRange[1]);
  assert.ok(run.stopped >= 0 && run.stopped <= 100);
  assert.ok(run.tripsH > 0 && run.tripMin > 0);
  const generated = households * T.peakShare * T.carsPerHh;
  // The measuring window may end between two departures.
  assert.ok(Math.abs(run.genH - generated) <= 3600 / T.measureS + 0.1);
  assert.ok(Math.abs(run.served - 100 * run.tripsH / run.genH) < 0.0001);
}

test("baseline traffic uses the project's households and current demand assumptions", () => {
  for (const key of ["warmS", "measureS", "throughPerEntryH", "peakShare", "carsPerHh"]) {
    assert.equal(report[key], T[key]);
  }
  checkRun(report.now.sim, read("../public/data/meta.json").hh);
  assert.equal(report.now.gates, now.portals.length);
  assert.ok(report.now.entries >= report.now.gates);
});

test("peak travel trials change local departures while retaining the same homes, network and external demand",()=>{
  assert.equal(Object.keys(peak.plans).length,PLAN_IDS.length*SITES.length*2);
  for(const k of ["warmS","measureS","throughPerEntryH","peakShare","carsPerHh"]) assert.equal(peak[k],report[k]);
  for(const id of PLAN_IDS) for(const site of SITES) for(const reduction of [20,40]) {
    const original=report.plans[id+"."+site].sim;
    const trial=peak.plans[id+"."+site+"@"+reduction].sim;
    assert.equal(trial.hh,original.hh);
    assert.equal(trial.km,original.km);
    assert.equal(trial.runs,3);
    assert.ok(trial.genH<original.genH && trial.tripsH>0);
    assert.ok(Math.abs(trial.genH-original.genH*(1-reduction/100))<=3600/T.measureS+.1);
  }
});

test("ten network comparisons (five plans, two sites) retain the same households, entry lanes and time base", () => {
  assert.equal(Object.keys(report.plans).length, PLAN_IDS.length * SITES.length);
  for (const id of PLAN_IDS) for (const site of SITES) {
    const option = { id, site, maxPhase: 3, floorDelta: 0 };
    const key = id + "." + site;      // lib/traffic/sim.ts → trafficKey
    const base = report.plans[key];
    const street = net(key);
    const quantity = scenQty(plans, streets, units, option, DEFAULT_COST);
    // Нүүх өрх: вэбийн нүүлгэлтийн тооцоо (planReloc) ба сүлжээний эрэлт (13_traffic.py) ижил өрхийг хасна.
    const households = now.hh - planReloc(site, units, assets).hh + quantity.hh;
    checkRun(base.sim, households);
    checkRun(base.dense, households);
    assert.equal(base.sim.hh, street.hh);
    assert.equal(base.dense.hh, now.alt[key].hh);
    assert.equal(base.sim.genH, base.dense.genH);
    assert.equal(base.dense.km, report.now.sim.km);
    // Одоогийн зам бүгд хэвээр, шинэ гудамж нэмэгдэнэ.
    assert.ok(base.sim.km > report.now.sim.km);
    assert.equal(base.gates, street.portals.length);
    assert.equal(base.entries, report.now.entries);
    assert.ok(base.links >= base.direct && base.direct >= 0 && base.km > 0);
  }
});
