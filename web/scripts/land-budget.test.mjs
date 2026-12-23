import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { read, registerProject } from "./project-modules.mjs";

const hooks = registerProject();
const { CLEARANCE, clearanceQty } = await import("../src/lib/clearance.ts");
const { landBudget } = await import("../src/lib/landBudget.ts");
const { summarizeSite, selectSite, SITE_BANDS } = await import("../src/lib/siteSelection.ts");
const { exchangeHousingMnt, relocCost, relocQty } = await import("../src/lib/model.ts");
const { DEFAULT_COST } = await import("../src/lib/cost.ts");
const { stateOf, withRelocation } = await import("../src/lib/screening.ts");
const { combine, scoreGrid, unitMeans, MODELS, DEFAULT_W } = await import("../src/lib/suit.ts");
hooks.deregister();

const geo=key=>read("../public/data/"+key+".geojson").features.map(f=>f.properties);
const units=geo("units"), buildings=geo("buildings"), gers=geo("gers");
const {assets}=read("../public/data/screening.json");
const ger=units.filter(u=>u.redev);
test("site ranks and score bands use surveyed block areas and omit unscored blocks", () => {
  const grid = Float32Array.from([0.9, 0.75, 0.5, 0.1, NaN]);
  const ids = Uint16Array.from([1, 1, 2, 2, 3]);
  const candidates = [3, 7, 9].map((area_ha, index) => ({ blk: index + 1, area_ha }));
  const summary = summarizeSite(candidates, grid, ids, unitMeans(grid, ids));
  assert.equal(summary.total, 10);
  assert.deepEqual(summary.areas, [1.5, 1.5, 3.5, 0, 3.5]);
  assert.deepEqual(summary.rows.map(r => [r.blk, r.site_ha]), [[1, 3], [2, 0]]);
  assert.ok(Math.abs(summary.mean - 45.75) < .001);
  const cells = Uint8Array.from([1, 2, 0, 0, 0]);
  assert.deepEqual(SITE_BANDS.map(({key}) => selectSite(grid, cells, key).grid.filter(Number.isFinite).length), [2, 1, 1]);
});

test("site comparison totals match the two map masks and the extra review area", () => {
  const features = geo("cleared");
  const get = (key, kind) => features.find(f => f.key === key && f.kind === kind);
  const { total, A, B, added } = CLEARANCE;
  assert.ok(0 < A && A <= B && B <= total);
  assert.ok(Math.abs(total - read("../public/data/meta.json").areaHa) <= .05);
  for (const key of ["A", "B"]) {
    const free = get(key, "free");
    assert.ok(Math.abs(free.area_ha - CLEARANCE[key]) < .006);
    assert.ok(Math.abs(free.share - CLEARANCE[key] / total) < .00006);
    assert.ok(Math.abs(get(key, "mask").area_ha + CLEARANCE[key] - total) < .006);
  }
  assert.ok(Math.abs((get("B", "review")?.area_ha ?? 0) - added) < .006);
});

test("small residential units remain distinct from commercial and industrial sites",()=>{
  const byName=new Map(units.map(u=>[u.name,u]));
  const f=byName.get("F-02"), b=byName.get("B-10");
  for (const u of [f,b]) {
    assert.equal(u.utype,"ger",u.name);
    assert.equal(u.redev,1,u.name);
    assert.ok([1,2,3].includes(u.phase),u.name);
  }
  assert.deepEqual([f.n_ger,f.n_house,f.hh,f.keep_hh],[3,0,3,0]);
  assert.deepEqual([b.n_ger,b.n_house,b.hh,b.keep_hh],[0,1,1,1]);
  const join=read("../public/data/svc_join.json");
  for (const [g,h] of [[gers,buildings],[Object.values(join.g),Object.values(join.b)]]) {
    assert.deepEqual(g.filter(row=>row.blk===f.blk).map(row=>row.redev),[1,1,1]);
    assert.deepEqual(h.filter(row=>row.blk===b.blk).map(row=>[row.ug,row.floors,row.keep,row.redev]),[["house",3,1,0]]);
  }
  assert.equal(clearanceQty([f],assets,3).hh,3);
  assert.equal(clearanceQty([b],assets,3).hh,0);
  for (const name of ["D-14","D-19"]) {
    const u=byName.get(name);
    assert.deepEqual([u.utype,u.hh_low,u.redev],["mixed",0,0],name);
  }
  const industrial=units.filter(u=>u.utype==="industrial");
  assert.deepEqual(industrial.map(u=>u.name).sort(),["C-07","D-04","D-06","H-11","H-12"]);
  assert.ok(industrial.every(u=>!u.redev));
});

test("every scenario's footprint breakdown matches the buildings in each phase including optional reserve",()=>{
  const breakdown=read("../src/config/planFootprints.json");
  const planned=read("../public/data/plans.geojson").features.map(f=>f.properties).filter(f=>f.kind==="bld");
  assert.equal(Object.keys(breakdown).length,5);
  for (const [name,areas] of Object.entries(breakdown)) {
    for (const u of units) {
      const rows=planned.filter(f=>f.scen===name && f.blk===u.blk);
      const values=areas[u.blk]||[0,0,0,0,0];
      assert.equal(values.length,5);
      assert.ok(values.every(v=>Number.isFinite(v)&&v>=0));
      const total=rows.reduce((s,f)=>s+f.area,0);
      assert.ok(Math.abs(values.reduce((s,v)=>s+v,0)-total)<=rows.length*.5+.005);
      assert.ok(rows.every(f=>f.phase===u.phase && f.zone===u.utype));
      if (u.utype!=="vacant") assert.equal(values[4],0);
    }
  }
});
const summarize = (a, phase=3)=>clearanceQty(ger,a,phase);
test("the three clearance classes reconcile with project costs and retained homes at every phase",()=>{
  for (const phase of [1,2,3]) {
    const total = summarize(assets,phase);
    const plan = relocQty(withRelocation(units,assets),phase);
    assert.deepEqual(total,plan);
    // Cross-check both asset-based calculations against the separate GIS inventory.
    const ids=new Set(units.filter(u=>u.utype==="ger" && u.phase<=phase).map(u=>u.blk));
    const gerCount=gers.filter(g=>ids.has(g.blk)).length;
    const houseCount=buildings.filter(b=>ids.has(b.blk) && b.ug==="house" && !b.keep).length;
    assert.deepEqual([total.hh,total.gers,total.houses],[gerCount+houseCount,gerCount,houseCount]);
    for (const cap of [1,2]) {
      const buckets=[0,1,2].map(c=>summarize(assets.filter(a=>stateOf(a,cap)===c),phase));
      assert.equal(buckets[2].hh,0);
      assert.equal(relocCost(buckets[2],DEFAULT_COST).total,0);
      assert.equal(buckets[0].hh+buckets[1].hh,total.hh);
      for(const inKindShare of [0,60,100]) {
        const params={...DEFAULT_COST,inKindShare};
        const partial=buckets.reduce((s,b)=>s+relocCost(b,params).total,0);
        assert.ok(Math.abs(partial-relocCost(plan,params).total)<.00001);
      }
    }
  }
  const q=summarize(assets);
  assert.deepEqual([q.hh,q.gers,q.houses],[1067,389,678]);
  assert.equal(relocCost(q,{...DEFAULT_COST,inKindShare:0}).inKindM2,0);
  assert.equal(relocCost(q,{...DEFAULT_COST,inKindShare:100}).lines.find(x=>x.k==="house").qty,0);
  console.log("Default land clearance, MNT", Math.round(relocCost(q,DEFAULT_COST).total*DEFAULT_COST.rate));
});

test("exchange housing uses gross building area and stays separate from the clearance total", () => {
  const q = summarize(assets);
  const { aptNetRatio } = read("../src/config/params.json").pop;
  const base = relocCost(q, DEFAULT_COST);
  const larger = relocCost(q, { ...DEFAULT_COST, inKindM2: DEFAULT_COST.inKindM2 * 2 });
  assert.equal(larger.total, base.total);
  const built = area => exchangeHousingMnt(area, DEFAULT_COST);
  assert.equal(built(0), 0);
  assert.equal(built(larger.inKindM2), 2 * built(base.inKindM2));
  assert.equal(Math.round(built(100 * aptNetRatio)), 100 * DEFAULT_COST.usd.gfaRes * DEFAULT_COST.rate);
});

test("parcel lookup counts each linked charge once, and adds unlinked housing only once",()=>{
  const lots=new Map(assets.filter(a=>a.k==="p").map(a=>[a.id,[a]]));
  const singles=[];
  for (const a of assets) if(a.k!=="p") {
    if(a.pid==null) singles.push(a);
    else lots.get(a.pid).push(a);
  }
  const groups=[...lots.values(),singles].map(a=>summarize(a));
  const total=summarize(assets);
  for(const k of ["landOwn","landPoss","houses","gers","auxM2","houseM2","parcels","untitled"])
    assert.ok(Math.abs(groups.reduce((s,v)=>s+v[k],0)-total[k])<.00001,k);
});

test("Selbe snapshot only uses matching denominators and separates incomplete contracts",()=>{
  const {clearance,housing,school,kinder}=read("../src/config/selbe.json");
  assert.deepEqual(clearance.map(r=>r.id),[74,75,76,77]);
  assert.equal(clearance.reduce((s,r)=>s+r.budget,0),482081945223);
  assert.equal(clearance.filter(r=>r.contract===null).length,2);
  assert.deepEqual([housing.homes,school.seats,kinder.seats],[8575,3780,1200]);
});

test("land budget excludes slopes, masked and low-scoring cells, even at a two-storey cap",()=>{
  const plan=landBudget(Uint8Array.from([1,2,3,4,5,0,1,2,3]),Float32Array.from([1,1,1,1,1,1,0.6,1,NaN]),Float32Array.from([0,0,0,0,0,0,0,22,0]),2,4);
  assert.deepEqual(Array.from(plan.cells),[1,1,2,3,4,0,0,0,0]);
});

test("project suitability budget partitions the T100 map into disjoint, phase-filterable classes",()=>{
  const bin = name=>Uint8Array.from(readFileSync(new URL("../public/suit/"+name,import.meta.url))).buffer;
  const land=new Uint8Array(bin("land.u8")), ids=new Uint16Array(bin("units.u16")), mask=new Uint8Array(bin("mask.u8"));
  const {cellGround}=read("../public/suit/meta.json");
  const scores={},raw={};
  for (const m of MODELS) {
    raw[m.id]=m.id==="flood"?Float32Array.from(new Uint16Array(bin("flood_T100.u16")), x=>x/100):new Float32Array(bin(m.id+".f32"));
    scores[m.id]=scoreGrid(m,raw[m.id],mask);
  }
  const values=combine(scores,DEFAULT_W,{mask,raw});
  const unitsById=new Map(units.map(u=>[u.blk,u]));
  let last=0;
  for (const phase of [1,2,3]) {
    const grid=values.map((v,i)=>{
      const u=unitsById.get(ids[i]);
      return u && (u.utype==="vacant" || (u.redev && u.phase<=phase))?v:NaN;
    });
    const a=landBudget(land,grid,raw.slope,1,cellGround), b=landBudget(land,grid,raw.slope,2,cellGround);
    assert.ok(Math.abs(a.potential-b.potential)<1e-8);
    assert.ok(b.groups[0]>=a.groups[0]);
    assert.ok(a.potential>=last && a.groups[3]>0);
    for (const key of [0, 1, 2, 3, "potential"]) {
      const selected = selectSite(grid, a.cells, key).grid;
      const ha = selected.filter(Number.isFinite).length * cellGround ** 2 / 10000;
      assert.ok(Math.abs(ha - (key === "potential" ? a.potential : a.groups[key])) < 1e-8);
    }
    last=a.potential;
    for(let i=0; i<a.cells.length; i++) {
      if(!a.cells[i]) continue;
      assert.ok(grid[i]*100>=65 && raw.slope[i]<22);
      assert.equal(a.cells[i]===4,unitsById.get(ids[i]).utype==="vacant");
    }
    if (phase===3) console.log("Usable ha, green / review / other / reserve",a.groups.map(n=>n.toFixed(2)));
  }
});
