// From web: node --test scripts/plans.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PLAN_IDS, PLAN_NAMES } from "../src/lib/plans.ts";

const read = file => JSON.parse(readFileSync(new URL("../" + file, import.meta.url), "utf8"));
const geo = name => read("public/data/" + name + ".geojson").features.map(f => f.properties);
const SITES = ["A", "B"];
/** Талбайд чөлөөлөх ангиллын (clr) дээд хязгаар — analysis/05_scenarios.py SITE_CAP */
const CAP = { A: 0, B: 1 };
const units = geo("units");
const byUnit = new Map(units.map(u => [u.blk, u]));
const { pop, scenario, service, suit } = read("src/config/params.json");
const land = read("src/config/planLand.json");
const cleared = read("src/config/cleared.json");
const grading = read("src/config/planGrading.json");
const report = read("src/config/planTraffic.json");
const features = geo("plans");
const streets = geo("plan_streets");
const buildings = features.filter(f => f.kind === "bld");
const meshes = read("public/scen3d/plans.json").b;
const now = read("public/traffic/plans/now.json");
const dwellings = read("public/data/dwellings.json");
const ids = new Set(PLAN_IDS);
const pairs = PLAN_IDS.flatMap(id => SITES.map(site => [id, site]));
const of = (rows, id, site) => rows.filter(f => f.scen === id && f.site === site);
const close = (a, b, tolerance, label) => assert.ok(Math.abs(a - b) <= tolerance, `${label}: ${a} vs ${b}`);

test("five distinct plans on both sites have building, road, street and tree geometries", () => {
  assert.equal(ids.size, 5);
  for (const layer of ["plans", "plan_roads", "plan_streets", "plan_trees"]) {
    const rows = geo(layer);
    for (const site of SITES) assert.deepEqual(new Set(rows.filter(f => f.site === site).map(f => f.scen)), ids, layer + " " + site);
    assert.ok(rows.every(f => SITES.includes(f.site)), layer);
  }
  const roads = geo("plan_roads");
  for (const [id, site] of pairs) for (const kind of ["road", "walk"]) assert.ok(of(roads, id, site).some(f => f.kind === kind), id + site + kind);
  assert.deepEqual(geo("scen_ground").map(f => f.site).sort(), SITES);
  for (const site of SITES) {
    assert.equal(new Set(PLAN_IDS.map(id => of(buildings, id, site).map(b => b.area).join(","))).size, ids.size, site);
  }
});

test("each proposal is attached to its current analysis unit and to a street block of its own site", () => {
  assert.equal(byUnit.size, units.length);
  const zones = new Map(geo("scen_zones").map(z => [z.zid, z]));
  for (const f of features) {
    assert.ok(byUnit.has(f.blk), "plans blk " + f.blk);
    assert.equal(zones.get(f.zid)?.site, f.site, "zid " + f.zid);
  }
  for (const s of streets) assert.ok(s.cls === "existing" || byUnit.has(s.blk), "street blk " + s.blk);
  const lots = features.filter(f => f.kind === "lot").map(f => f.lot);
  assert.equal(new Set(lots).size, lots.length);
  assert.ok(buildings.every(b => b.lot > 0 && b.floors >= 2 && b.com >= 0 && b.com < b.floors));
});

test("all lots have a valid, balanced terrain calculation", () => {
  const lots = features.filter(f => f.kind === "lot");
  assert.equal(lots.length, Object.keys(grading).length);
  for (const lot of lots) {
    const pad = grading[lot.lot];
    assert.ok(pad && Number.isFinite(pad.level) && pad.cut >= 0);
    assert.ok(Math.abs(pad.cut - pad.fill) <= .01);
  }
});

test("plan land is the selected cleared site less existing roads and retained yards", () => {
  close(land.total, cleared.total, .006, "project area");
  const base = Object.fromEntries(["buildings", "gers", "parcels"].map(name => [name[0], geo(name)]));
  const key = { b: "bid", g: "gid", p: "pid" };
  for (const site of SITES) {
    const s = land.sites[site];
    close(s.cleared, cleared[site], .006, site + " cleared");
    close(s.roads + s.other + s.plan, s.cleared, .021, site + " balance");
    close(s.suitable + s.flood + s.protect, s.plan, .021, site + " plan land");
    assert.ok(s.suitable > 0 && s.suitable < s.plan && s.plan < s.cleared);
    const rows = Object.entries(s.byUnit);
    assert.ok(rows.every(([blk, [plan, build]]) => byUnit.has(+blk) && build <= plan + 1e-4 && plan <= byUnit.get(+blk).area_ha + .01));
    close(rows.reduce((ha, [, v]) => ha + v[0], 0), s.plan, .05, site + " by unit");
    close(rows.reduce((ha, [, v]) => ha + v[1], 0), s.suitable, .05, site + " buildable by unit");
    // Чөлөөлөх объект: зөвхөн тухайн талбайд чөлөөлөх ангилалтай нь. Хадгалах (clr 2) объект хэзээ ч орохгүй.
    for (const k of ["b", "g", "p"]) {
      const clr = new Map(base[k].map(r => [r[key[k]], r.clr]));
      assert.equal(new Set(s.gone[k]).size, s.gone[k].length);
      for (const id of s.gone[k]) assert.ok(clr.get(id) <= CAP[site], `${site} ${k}${id} clr ${clr.get(id)}`);
    }
    assert.ok(s.gone.d.every(d => d >= 1 && d <= dwellings.rows.length));
    // Блок (барилга, хашаа багтсан) ба блокийн гаднах ногоон нь төлөвлөх талбайгаас хэтрэхгүй; үлдсэн нь шинэ гудамжны зурвас.
    const outside = new Set(["park", "pocket", "corridor", "slope"]);
    for (const id of PLAN_IDS) {
      const total = of(features, id, site).filter(f => f.kind === "lot" || (f.kind === "green" && outside.has(f.role)))
        .reduce((ha, f) => ha + f.area / 1e4, 0);
      assert.ok(total <= s.plan + .05 && total >= .8 * s.plan, `${id}.${site} uses ${total} of ${s.plan} ha`);
    }
  }
  for (const k of ["b", "g", "p", "d"]) {
    const wider = new Set(land.sites.B.gone[k]);
    assert.ok(land.sites.A.gone[k].every(id => wider.has(id)), "B includes A " + k);
  }
});

// A талбай нь чөлөөт зохиомж (planning/master.py): хэрэглэгч 2026-12-24-нд нормын хязгаараас чөлөөлсөн.
// Нормын гурван шалгалт зөвхөн 05_scenarios.py-ийн дүрмээр үүссэн B талбайд үйлчилнэ.
const RULED = "B";
test("rule-based plans: homes stand only on suitable ground and step down on weaker or steeper ground", () => {
  for (const b of buildings.filter(b => b.site === RULED)) {
    assert.ok(b.slope < scenario.slopeNoBuild, `${b.scen}.${b.site} lot ${b.lot} slope ${b.slope}`);
    if (b.role !== "res") continue;
    // Суурийн доорх дундаж оноо: тохиромжтой (≥ okMin) нүднүүдэд суусан тул дундаж нь босгоос доош орохгүй.
    assert.ok(b.suit >= suit.okMin, `${b.scen}.${b.site} lot ${b.lot} suit ${b.suit}`);
    if (b.suit < scenario.suitFull) assert.ok(b.floors <= scenario[b.scen].floorsLow, `${b.scen} suit ${b.suit} floors ${b.floors}`);
    if (b.slope >= scenario.slopeLowRise) assert.ok(b.floors <= scenario.lowRiseFloors[b.scen], `${b.scen} slope ${b.slope} floors ${b.floors}`);
    assert.ok(b.floors <= Math.max(scenario[b.scen].floorsHigh, scenario[b.scen].floorsMid, scenario[b.scen].floorsLow));
  }
  // Сургууль, цэцэрлэгийн тусгай талбай тэгш, тохиромжтой газарт.
  for (const lot of features.filter(f => f.site === RULED && f.kind === "lot" && f.role !== "res")) {
    assert.ok(lot.slope < scenario.slopeLowRise && lot.suit >= suit.okMin, `${lot.scen}.${lot.site} ${lot.role} lot ${lot.lot}`);
  }
});

test("rule-based plans: schools and kindergartens cover the new population", () => {
  for (const [id, site] of pairs.filter(([, site]) => site === RULED)) {
    const rows = of(buildings, id, site);
    const people = rows.filter(b => b.role === "res").reduce((m2, b) => m2 + b.area * (b.floors - b.com), 0) * pop.aptNetRatio / scenario.unitM2 * pop.hhSize;
    const school = rows.filter(b => b.role === "school").length * service.schoolSeats[id];
    const kinder = rows.filter(b => b.role === "kinder").length * service.kinderSeats;
    assert.ok(school >= people / 1000 * service.schoolPer1000, `${id}.${site} school seats ${school}`);
    assert.ok(kinder >= people / 1000 * service.kinderPer1000, `${id}.${site} kindergarten seats ${kinder}`);
  }
});

test("the 20-minute city puts every new home within a 20-minute walk of a school and a kindergarten", () => {
  assert.ok(ids.has("local20") && !ids.has("local15"));
  assert.match(PLAN_NAMES.local20, /20 минут/);
  const p = scenario.local20;
  assert.equal(p.walkMin, 20);
  const reach = p.walkMin * p.walkMPerMin;
  for (const site of SITES) {
    const survey = read(`public/benefits/local20.${site}.json`);
    const homes = of(buildings, "local20", site).filter(b => b.role === "res");
    const walks = survey.walks.slice(survey.dwellings);
    assert.equal(walks.length, homes.length);
    for (const service of ["school", "kinder"]) {
      const col = survey.cols.indexOf(service);
      const far = walks.filter(w => !(w[col] >= 0 && w[col] <= reach));
      assert.equal(far.length, 0, `${site} ${service}: ${far.length} homes beyond ${reach} m (max ${Math.max(...walks.map(w => w[col]))} m)`);
    }
  }
});

test("existing roads are all retained and every new street branches from them", () => {
  const classes = read("src/config/params.json").traffic.cls.map(c => c.k);
  const length = e => e.p.slice(1).reduce((m, q, i) => m + Math.hypot(q[0] - e.p[i][0], q[1] - e.p[i][1]), 0) / now.upm / 1000;
  const km = net => {
    const out = { old: 0, added: 0 };
    for (const e of net.edges) out[classes[e.c].startsWith("s_") ? "added" : "old"] += length(e);
    return out;
  };
  const before = km(now);
  assert.equal(before.added, 0);
  for (const [id, site] of pairs) {
    const key = id + "." + site, net = read("public/traffic/plans/" + key + ".json");
    const after = km(net);
    const planned = of(streets, id, site).filter(s => s.cls !== "existing").reduce((m, s) => m + s.len, 0) / 1000;
    assert.ok(of(streets, id, site).some(s => s.cls === "existing"), key + " shows the retained streets");
    // Одоогийн зам богиносохгүй: сүлжээ = одоогийн зам + шинэ гудамж.
    close(after.old, before.old, .15, key + " existing road km");
    close(after.added, planned, .25, key + " new street km");
    // Шинэ гудамж бүхэлдээ одоогийн замтай холбогдсон, гарцтай сүлжээнд орсон.
    const stats = report.plans[key];
    assert.ok(stats.links >= 10, key + " junctions with existing roads " + stats.links);
    close(stats.km, planned, .25, key + " connected new street km");
    close(stats.sim.km, report.now.sim.km + stats.km, .3, key + " network km");
  }
});

for (const [id, site] of pairs) test(`${id}.${site} · matching 2D / 3D buildings and traffic demand for all floor settings`, () => {
  const key = id + "." + site;
  const net = read("public/traffic/plans/" + key + ".json");
  assert.ok(net.portals.length && net.edges.length, key);
  const active = of(buildings, id, site);
  const mesh = meshes.filter(b => b.s === id && b.t === site);
  assert.deepEqual(mesh.map(b => [b.fl, b.com, b.role]), active.map(b => [b.floors, b.com, b.role]));
  const cols = dwellings.cols.indexOf("pop");
  const displaced = land.sites[site].gone.d.reduce((n, d) => n + dwellings.rows[d - 1][cols] / pop.hhSize, 0);
  for (const delta of [-2, -1, 0, 1, 2, 3]) {
    const name = delta ? key + ":" + delta : key;
    const plan = delta ? net.alt[name] : net;
    const dense = now.alt[name];
    const area = active.filter(b => b.role === "res")
      .reduce((m2, b) => m2 + b.area * (Math.max(2, b.floors + delta) - b.com), 0);
    const households = now.hh - displaced + area * pop.aptNetRatio / scenario.unitM2;
    assert.ok(Math.abs(plan.hh - households) < 0.11, name + " " + plan.hh + " vs " + households);
    assert.equal(plan.hh, dense.hh, name);
    assert.equal(dense.h.length, now.edges.length);
    if (delta) assert.equal(plan.h.length, net.edges.length);
  }
});

test("rule-based plans: new streets extend existing dead ends, reach every building and keep cul-de-sacs short", () => {
  const raw = name => read("public/data/" + name + ".geojson").features;
  const land = scenario.land, known = new Set(["perimeter", "collector", "local", "inner", "link", "access", "existing"]);
  const classes = new Set(read("src/config/params.json").traffic.cls.map(c => c.k));
  // Орон нутгийн метр: уртраг, өргөргийг талбайн төвийн орчимд хавтгайд буулгана.
  const K = 111320, lat0 = 47.93, kx = K * Math.cos(lat0 * Math.PI / 180);
  const xy = ([lon, lat]) => [lon * kx, lat * K];
  const parts = g => (g.type === "LineString" ? [g.coordinates] : g.type === "MultiLineString" ? g.coordinates : g.type === "Polygon" ? g.coordinates : g.coordinates.flat()).map(r => r.map(xy));
  const segments = rings => rings.flatMap(r => r.slice(1).map((b, i) => [r[i], b]));
  const pointSeg = (p, [a, b]) => {
    const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  const segSeg = (s, t) => Math.min(pointSeg(s[0], t), pointSeg(s[1], t), pointSeg(t[0], s), pointSeg(t[1], s));
  const old = raw("roads").filter(f => ["arterial", "local", "service"].includes(f.properties.cls)).flatMap(f => segments(parts(f.geometry)));
  const lines = raw("plan_streets"), shapes = raw("plans").filter(f => f.properties.kind === "bld");
  for (const f of lines) assert.ok(known.has(f.properties.cls), "street class " + f.properties.cls);
  for (const cls of known) if (cls !== "existing") assert.ok(classes.has("s_" + cls), "traffic class s_" + cls);
  const CELL = 60, cell = v => Math.floor(v / CELL);
  for (const [id, site] of pairs.filter(([, site]) => site === RULED)) {
    const key = id + "." + site, mine = f => f.properties.scen === id && f.properties.site === site;
    const added = lines.filter(f => mine(f) && f.properties.cls !== "existing");
    const len = cls => added.filter(f => f.properties.cls === cls).reduce((m, f) => m + f.properties.len, 0);
    assert.ok(len("link") >= 300, key + " links existing dead ends, m " + len("link"));
    // Нэвтрэх (мухар байж болох) гудамж accessMaxM-ээс урт биш.
    for (const f of added.filter(f => f.properties.cls === "access")) {
      const m = segments(parts(f.geometry)).reduce((sum, [a, b]) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0);
      assert.ok(m <= land.accessMaxM + 2, key + " access street length " + m.toFixed(1));
    }
    // Барилга бүр одоогийн зам эсвэл шинэ гудамжнаас farBuildM-ээс холгүй.
    const grid = new Map();
    for (const seg of [...old, ...added.flatMap(f => segments(parts(f.geometry)))]) {
      for (let i = cell(Math.min(seg[0][0], seg[1][0])); i <= cell(Math.max(seg[0][0], seg[1][0])); i++)
        for (let j = cell(Math.min(seg[0][1], seg[1][1])); j <= cell(Math.max(seg[0][1], seg[1][1])); j++) {
          const k = i + ":" + j; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(seg);
        }
    }
    let worst = 0, far = 0, count = 0;
    for (const f of shapes.filter(mine)) {
      const edges = segments(parts(f.geometry)), xs = edges.map(e => e[0][0]), ys = edges.map(e => e[0][1]);
      const near = new Set(), pad = land.farBuildM + 5;
      for (let i = cell(Math.min(...xs) - pad); i <= cell(Math.max(...xs) + pad); i++)
        for (let j = cell(Math.min(...ys) - pad); j <= cell(Math.max(...ys) + pad); j++) for (const seg of grid.get(i + ":" + j) ?? []) near.add(seg);
      let d = Infinity;
      for (const seg of near) for (const e of edges) d = Math.min(d, segSeg(e, seg));
      assert.ok(d <= land.farBuildM + 1.5, key + " building " + d.toFixed(1) + " m from a street");
      worst = Math.max(worst, d); far += d > 30; count++;
    }
    assert.ok(count > 0 && far / count <= .03, key + " buildings beyond 30 m of a street: " + far + "/" + count + " (max " + worst.toFixed(1) + " m)");
  }
});
