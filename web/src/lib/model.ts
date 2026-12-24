// Тоо хэмжээ → зардал, орлого. Нүүлгэн шилжүүлэлт (хэсгийн өгөгдлөөс) ба хувилбар (схем геометрээс).
import { P } from "./config";
import { ITEM, type CostParams, type Group } from "./cost";
import { buildHa, planHa, type Site } from "./planLand";
import gradingByLot from "@/config/planGrading.json";

export type Unit = {
  blk: number; name: string; utype: string; area_ha: number; n_bld: number; n_ger: number; fp: number; gfa: number; hh: number; pop: number;
  far: number; bcr: number; density: number | null; green: number | null; green_m2: number;
  bus: number; kinder: number; school: number; health: number; d_bus: number; d_kinder: number; d_school: number; d_health: number;
  arterial: number; streetDensity: number; slope: number; flood: number; steep_pct: number; elev: number;
  redev: boolean; n_parcel: number; land_m2: number; land_own: number; land_poss: number; n_valid: number; n_cancel: number;
  keep_hh: number; keep_fp: number; keep_gfa: number; n_house: number; house_m2: number; aux_m2: number; land_2f: number; n_house2: number; other_gfa: number; hh_low: number; untitled_hh: number;
  /** Талбай сонголт: DSM тохиромжийн дундаж оноо (0–100), «тохиромжтой» нүдний хувь ба талбай (га) — 04_indicators.py */
  site: number | null; site_ok: number | null; site_ha: number | null; site_rank: number | null; phase: number;
};
export type SFeat = { scen: string; /** Талбай сонгох: A | B */ site: Site; /** одоогийн замаар хүрээлэгдсэн блок (scen_zones) */ zid: number;
  kind: "bld" | "lot" | "green"; role: string; floors: number; com: number; lot: number; blk: number; slope: number;
  /** доорх газрын тохиромжийн дундаж оноо (0–100) */ suit: number; area: number;
  /** төв цэг [уртраг, өргөрөг] — store ачаалахдаа геометрээс бодно */ c?: [number, number] };
/** cls = "existing": талбай доторх одоогийн гудамж (хэвээр үлдэнэ, тоо хэмжээнд орохгүй).
 *  Шинэ гудамж: perimeter, collector (гол) · local, inner (дотоод) · link (одоогийн мухар замыг холбосон) · access (барилгад хүрэх нэвтрэх). */
export type SStreet = { scen: string; site: Site; cls: string; blk: number; len: number };
export type Line = { k: string; qty: number; usd: number };

export type Reloc = { ha: number; units: number; parcels: number; hh: number; pop: number; gers: number; houses: number; untitled: number; valid: number; cancel: number; landOwn: number; landPoss: number; houseM2: number; auxM2: number; land2F: number; houses2: number };
export function relocQty(units: Unit[], maxPhase: number): Reloc {
  const r: Reloc = { ha: 0, units: 0, parcels: 0, hh: 0, pop: 0, gers: 0, houses: 0, untitled: 0, valid: 0, cancel: 0, landOwn: 0, landPoss: 0, houseM2: 0, auxM2: 0, land2F: 0, houses2: 0 };
  for (const u of units) {
    if (!u.redev || u.phase > maxPhase) continue;
    r.ha += u.area_ha; r.units++; r.parcels += u.n_parcel; r.hh += u.hh_low; r.gers += u.n_ger; r.houses += u.n_house; r.untitled += u.untitled_hh;
    r.valid += u.n_valid; r.cancel += u.n_cancel; r.landOwn += u.land_own; r.landPoss += u.land_poss; r.houseM2 += u.house_m2; r.auxM2 += u.aux_m2; r.land2F += u.land_2f ?? 0; r.houses2 += u.n_house2 ?? 0;
  }
  r.pop = r.hh * P.pop.hhSize;
  return r;
}
/** Нөхөх олговрыг мөнгөөр авах өрхийн хувьд газар, байшин; орон сууцаар солих өрхөд түр түрээс. */
export function relocCost(q: Reloc, c: CostParams): { lines: Line[]; base: number; admin: number; total: number; inKindHh: number; inKindM2: number } {
  const fraction = Math.max(0,Math.min(100,c.inKindShare)) / 100;
  const cash = 1 - fraction, inKindHh = q.hh * fraction;
  const qty: Record<string, number> = {
    landOwn: q.landOwn * cash, landPoss: q.landPoss * cash, land2F: q.land2F * cash, house: q.houseM2 * cash, aux: q.auxM2, ger: q.gers, yard: q.parcels,
    rent: inKindHh * c.rentMonths, demo: q.houseM2 + q.auxM2,
  };
  const lines = Object.entries(qty).map(([k, v]) => ({ k, qty: v, usd: v * (c.usd[k] ?? ITEM[k].usd) }));
  const base = lines.reduce((s, l) => s + l.usd, 0), admin = base * (c.admin / 100);
  return { lines, base, admin, total: base + admin, inKindHh, inKindM2: inKindHh * c.inKindM2 };
}

/** Солих байрны барилгын өртөг (₮). Хувилбарын барилгын төсөвт багтдаг тул чөлөөлөх зардалд нэмэхгүй. */
export function exchangeHousingMnt(netM2: number, c: CostParams) {
  return netM2 / P.pop.aptNetRatio * c.usd.gfaRes * c.rate;
}

/** site: Талбай сонгох — A = сул + чөлөөлж болох, B = + нягтлах (05_scenarios.py → planLand.json).
 *  maxPhase нь «Бэлтгэл» табын хэсгийн шүүлтэд л хэрэглэгдэнэ. */
export type ScenOpt = { id: import("./plans").PlanId; floorDelta: number; maxPhase: number; site: Site };
/** Блокийг дэнжлэн тэгшлэх ухалт, дүүргэлт (м³), дундаж түвшин, дэнжийн тоо — analysis/plan_grading.py */
const grading: Record<number, { cut: number; fill: number; level: number; pads: number } | null> = gradingByLot;
export type ScenQty = {
  cutM3: number; fillM3: number; gradedLots: number; lots: number;
  /** төлөвлөх талбай, га · үүнээс барилгажих (тохиромжтой) талбай, га — FAR, BCR, нягтралын суурь */
  zoneHa: number; buildHa: number; /** шинэ орон сууцны суурийн талбайгаар жигнэсэн тохиромжийн оноо */ suit: number; bld: number; fp: number; gfa: number; gfaRes: number; gfaCom: number; gfaPub: number; hh: number; pop: number;
  green: Record<string, number>; greenM2: number; street: Record<string, number>; streetKm: number;
  kinderN: number; schoolN: number; kinderSeats: number; schoolSeats: number; stalls: number; stallsUnder: number; earthM3: number; lotM2: number;
  far: number; bcr: number; density: number; greenPp: number; kinderNeed: number; schoolNeed: number; maxFloors: number;
};
export const floorsOf = (f: SFeat, delta: number) => (f.role === "res" ? Math.max(2, f.floors + delta) : f.floors);
/** Сонгосон хувилбар, талбайн төлөвлөлтийн объект мөн үү. */
export const inScope = (f: { scen: string; site: Site }, o: Pick<ScenOpt, "id" | "site">) => f.scen === o.id && f.site === o.site;

export function scenQty(feats: SFeat[], streets: SStreet[], units: Unit[], o: ScenOpt, c: CostParams): ScenQty {
  const sv = P.service, q: ScenQty = {
    cutM3: 0, fillM3: 0, gradedLots: 0, lots: 0,
    zoneHa: 0, buildHa: 0, suit: 0, bld: 0, fp: 0, gfa: 0, gfaRes: 0, gfaCom: 0, gfaPub: 0, hh: 0, pop: 0, green: {}, greenM2: 0, street: {}, streetKm: 0,
    kinderN: 0, schoolN: 0, kinderSeats: 0, schoolSeats: 0, stalls: 0, stallsUnder: 0, earthM3: 0, lotM2: 0, far: 0, bcr: 0, density: 0, greenPp: 0, kinderNeed: 0, schoolNeed: 0, maxFloors: 0,
  };
  // Хадгалах барилга төлөвлөх талбайн гадна үлддэг тул норм, хэрэгцээг зөвхөн шинэ барилга, шинэ оршин суугчаар тооцно.
  for (const u of units) { q.zoneHa += planHa(o.site, u.blk); q.buildHa += buildHa(o.site, u.blk); }
  let suitArea = 0;
  for (const f of feats) {
    if (!inScope(f, o)) continue;
    if (f.kind === "bld") {
      const fl = floorsOf(f, o.floorDelta); q.bld++; q.fp += f.area; q.gfa += f.area * fl; q.maxFloors = Math.max(q.maxFloors, fl);
      if (f.role === "res") { q.gfaRes += f.area * (fl - f.com); q.gfaCom += f.area * f.com; q.suit += f.area * f.suit; suitArea += f.area; }
      else { q.gfaPub += f.area * fl; if (f.role === "kinder") q.kinderN++; else q.schoolN++; }
    } else if (f.kind === "green") { q.green[f.role] = (q.green[f.role] ?? 0) + f.area; q.greenM2 += f.area; }
    else {
      q.lotM2 += f.area; q.earthM3 += f.area * (Math.min(f.slope, P.scenario.slopeNoBuild) / 100) * c.terraceM;
      q.lots++;
      const pad = grading[f.lot];
      if (pad) { q.cutM3 += pad.cut; q.fillM3 += pad.fill; q.gradedLots++; }
    }
  }
  for (const s of streets) if (inScope(s, o) && s.cls !== "existing") { q.street[s.cls] = (q.street[s.cls] ?? 0) + s.len / 1000; q.streetKm += s.len / 1000; }
  q.hh = (q.gfaRes * P.pop.aptNetRatio) / P.scenario.unitM2; q.pop = q.hh * P.pop.hhSize;
  q.kinderSeats = q.kinderN * sv.kinderSeats; q.schoolSeats = q.schoolN * sv.schoolSeats[o.id];
  q.suit = suitArea ? q.suit / suitArea : 0;
  const residents = q.pop;
  q.kinderNeed = Math.ceil((residents / 1000) * sv.kinderPer1000);
  q.schoolNeed = Math.ceil((residents / 1000) * sv.schoolPer1000);
  const undergroundShare = o.id === "super" ? c.underSuper : o.id === "hybrid" ? (c.underSoft + c.underSuper) / 2 : c.underSoft;
  q.stalls = Math.ceil(q.hh * c.stallPerHh); q.stallsUnder = Math.round(q.stalls * undergroundShare / 100);
  const m2 = q.buildHa * 1e4 || 1;
  // нягтшил, FAR, BCR: барилгажих (тохиромжтой) талбайд. Үерийн зурвас, хамгаалалтын ногоон суурьт орохгүй.
  q.far = q.gfa / m2; q.bcr = (q.fp / m2) * 100; q.density = residents / (q.buildHa || 1); q.greenPp = q.greenM2 / (residents || 1);
  return q;
}

export type Fin = {
  lines: Line[]; byGroup: Record<Group, number>; build: number; cont: number; soft: number; reloc: number; total: number;
  revRes: number; revCom: number; revStall: number; revenue: number; net: number; pub: number; dev: number; netDev: number; perM2: number; perHh: number; sellRes: number;
};
export function scenFin(q: ScenQty, rel: ReturnType<typeof relocCost>, o: ScenOpt, c: CostParams): Fin {
  const g = q.green, qty: Record<string, number> = {
    gfaRes: q.gfaRes, gfaCom: q.gfaCom, kinderSeat: q.kinderSeats, schoolSeat: q.schoolSeats,
    roadPerimeter: q.street.perimeter ?? 0, roadCollector: q.street.collector ?? 0, roadLocal: (q.street.local ?? 0) + (q.street.link ?? 0) + (q.street.access ?? 0), roadInner: q.street.inner ?? 0,
    water: q.streetKm, sewer: q.streetKm, heat: q.streetKm, power: q.streetKm, storm: q.streetKm,
    parkHa: ((g.park ?? 0) + (g.slope ?? 0) * 0.3) / 1e4, yardHa: ((g.court ?? 0) + (g.yard ?? 0) + (g.pocket ?? 0)) / 1e4, corridorHa: (g.corridor ?? 0) / 1e4,
    stall: q.stalls - q.stallsUnder, stallUnder: q.stallsUnder, earth: q.earthM3,
  };
  const lines = Object.entries(qty).filter(([, v]) => v > 0).map(([k, v]) => ({ k, qty: v, usd: v * (c.usd[k] ?? ITEM[k].usd) }));
  const byGroup = { reloc: rel.total, build: 0, social: 0, road: 0, utility: 0, green: 0, parking: 0, prep: 0 } as Record<Group, number>;
  for (const l of lines) byGroup[ITEM[l.k].group] += l.usd;
  const build = lines.reduce((s, l) => s + l.usd, 0), cont = build * (c.cont / 100), soft = (build + cont) * (c.soft / 100);
  const total = build + cont + soft + rel.total;
  const sellRes = Math.max(0, q.gfaRes * P.pop.aptNetRatio - rel.inKindM2);
  const revRes = sellRes * c.priceRes, revCom = q.gfaCom * P.pop.aptNetRatio * c.priceCom, revStall = q.stallsUnder * c.priceStall;
  const revenue = revRes + revCom + revStall;
  // төр/нийтийн хөрөнгө оруулалт: сургууль, цэцэрлэг, гудамж, шугам сүлжээ, ногоон, ИБАХ (+ гэнэтийн, зураг төсөл); үлдсэн нь хөрөнгө оруулагчийнх
  const pub = (byGroup.social + byGroup.road + byGroup.utility + byGroup.green + byGroup.prep) * (1 + c.cont / 100) * (1 + c.soft / 100), dev = total - pub;
  return { lines: [...rel.lines, ...lines], byGroup, build, cont, soft, reloc: rel.total, total, revRes, revCom, revStall, revenue, net: revenue - total, pub, dev, netDev: revenue - dev, perM2: total / (q.gfa || 1), perHh: total / (q.hh || 1), sellRes };
}
