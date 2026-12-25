"use client";
// Зураг, тайлбар, самбар гурвын суурь тооцоо. Үлдэх сууцыг нүүлгэлт, үр өгөөжид давхар тоолохгүй.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { P } from "./config";
import { floorsOf, inScope, type ScenOpt } from "./model";
import { planHa } from "./planLand";
import { nf } from "./format";
import { useApp, type Data, type Row } from "./store";

export const SERVICES = ["kinder", "school", "health", "bus"] as const;
export type Service = typeof SERVICES[number];
export type BenefitId = Service | "homes" | "stove" | "latrine" | "green" | "traffic";
export const isService = (id: BenefitId): id is Service => SERVICES.some(s => s === id);
const difference = ["#b75058", "#d99083", "#85929f", "#62b2b1", "#248583"];
const reduction = ["#f9dfc6", "#efb77d", "#e99452", "#ce6728", "#a64517"];
export const BENEFITS: { id: BenefitId; label: string; title: string; ramp: string[] }[] = [
  { id: "homes", label: "Орон сууц", title: "Өрхийн тооны өөрчлөлт", ramp: difference },
  { id: "stove", label: "Агаар · зуух", title: "Зуух хэрэглэхээ болих өрх", ramp: reduction },
  { id: "latrine", label: "Нүхэн жорлон", title: "Нүхэн жорлонгоос шилжих өрх", ramp: reduction },
  { id: "green", label: "Ногоон", title: "Ногоон талбайн өөрчлөлт", ramp: difference },
  { id: "kinder", label: "Цэцэрлэг", title: "Цэцэрлэгийн хүртээмж", ramp: difference },
  { id: "school", label: "Сургууль", title: "Сургуулийн хүртээмж", ramp: difference },
  { id: "health", label: "Эрүүл мэндийн байгууллага", title: "Эрүүл мэндийн байгууллагын хүртээмж", ramp: difference },
  { id: "bus", label: "Нийтийн тээврийн буудал", title: "Нийтийн тээврийн буудлын хүртээмж", ramp: difference },
  { id: "traffic", label: "Хөдөлгөөн", title: "Замын хөдөлгөөн", ramp: ["#94a3b8", "#ef4444", "#facc15", "#16b76a", "#16b76a"] },
];
// Тойрог дүрслэлд л хэрэглэнэ. Хүртээмжийн тооцоо 16_benefits.py-ийн замын сүлжээгээр.
export const DETOUR = 1.3;

// Сэлбэ төслийн lib/bohirdol.ts-ийн ачааллын аргыг хэрэглэв. Хувь, коэффициент нь хувилбарын оролт.
export type Rates = {
  stoveShare: number; heatShare: number; homesPerFlue: number; emission: number | null; replacement: number | null;
  pitShare: number | null; homesPerPit: number | null; sewerShare: number; cleanupShare: number | null;
  sludge: number; nitrogen: number;
};
export const DEFAULT_RATES: Rates = {
  stoveShare: 100, heatShare: 100, homesPerFlue: 1, emission: null, replacement: null,
  pitShare: null, homesPerPit: null, sewerShare: 100, cleanupShare: null, sludge: 0.05, nitrogen: 4.5,
};
// Сэлбэ төслийн уламжлалт зуух, түүхий нүүрсний жишиг. Сонгосон үед л хэрэглэнэ.
export const SELBE_EMISSION = 650 * 16 / 1000; // мг/МЖ × МЖ/кг ÷ 1000 → кг/т
let rates = DEFAULT_RATES;
const watchers = new Set<() => void>();
const subscribe = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
export function setRates(change: Partial<Rates>) {
  rates = { ...rates, ...change };
  watchers.forEach(fn => fn());
}
export const useRates = () => useSyncExternalStore(subscribe, () => rates, () => DEFAULT_RATES);

export const BENEFIT_PERIODS = { before: "Одоо", after: "Дараа", change: "Зөрүү" };
export type BenefitPeriod = keyof typeof BENEFIT_PERIODS;
let period: BenefitPeriod = "change";
export const useBenefitPeriod = () => useSyncExternalStore(subscribe, () => period, (): BenefitPeriod => "change");
export function setBenefitPeriod(next: BenefitPeriod) {
  period = next;
  watchers.forEach(fn => fn());
}

type Access = { people: number; reached: number; metrePeople: number; estimated: number };
type SameHome = { hh: number; gained: number; lost: number; estimated: number; gainedEst: number; lostEst: number };
export type Timepoint = { pop: number; access: Record<Service, Access>; green: number | null };
export type Impact = {
  before: Timepoint; after: Timepoint;
  sameHome: Record<Service, SameHome>;
  newHh: number; removedHh: number; homes: number; lowHh: number; gerHh: number; movingGers: number;
  /** зуухтай өрх (гэр + яндантай байшин, stoves.json) ба тэдгээрээс нүүх нь */
  stoveHh: number; stoveMovingHh: number;
  stove: number; latrine: number | null; green: number | null;
};
export type UnitBenefit = Impact & { blk: number; scope: boolean };
type NewFac = { type: "school" | "kinder"; c: [number, number]; blk: number };
type Radius = Record<Service, number>;
type Survey = {
  cols: string[]; dwellings: number; order: number; walks: number[][]; green: Record<string, [number, number]>;
  greenB: number; greenA: number;
};
export type Benefit = {
  units: Map<number, UnitBenefit>; total: Impact; radius: Radius; fac: NewFac[];
  status: "loading" | "ready" | "error";
};

function timepoint(green: number | null): Timepoint {
  const empty = () => ({ people: 0, reached: 0, metrePeople: 0, estimated: 0 });
  return { green, pop: 0, access: { bus: empty(), kinder: empty(), school: empty(), health: empty() } };
}
const gap = (before: number | null, after: number | null) => before == null || after == null ? null : after - before;
export function coverage(t: Timepoint, key: Service) {
  const a = t.access[key];
  return a.people > 0 ? 100 * a.reached / a.people : null;
}
export function meanDistance(t: Timepoint, key: Service) {
  const a = t.access[key];
  return a.people > 0 ? a.metrePeople / a.people : null;
}
// Бүх хувилбарт ижил хурд хэрэглэнэ. Зайд замын тойролт аль хэдийн орсон.
export function walkMinutes(t: Timepoint, key: Service) {
  const metres = meanDistance(t, key);
  return metres == null ? null : metres / P.scenario.local20.walkMPerMin;
}
export function greenPerPerson(t: Timepoint) {
  return t.green == null || t.pop === 0 ? null : t.green / t.pop;
}

/** Нэг бүлэг өрхийн жилийн ачаалал. Зөвхөн нүүх өрхөөс холболтын тоог авна. */
/** stoveHh: зуухтай өрх (бүх байшин биш, зөвхөн яндантай). Өгөхгүй бол бүх гэр, байшин. */
export function environmentalLoad(households: number, fuel: number, r: Rates, movingHh = households, stoveHh = households, stoveMoving = movingHh) {
  const eligible = Math.min(households, Math.max(0, movingHh));
  const stove = stoveHh * r.stoveShare / 100;
  const heat = Math.min(stoveHh, Math.max(0, stoveMoving)) * r.stoveShare / 100 * (r.heatShare / 100);
  const pit = r.pitShare == null ? null : households * r.pitShare / 100;
  const sewer = r.pitShare == null ? null : eligible * r.pitShare / 100 * (r.sewerShare / 100);
  function quantities(stoves: number, heating: number, pitHomes: number | null) {
    const coal = stoves * fuel;
    const users = pitHomes == null ? null : pitHomes * P.pop.hhSize;
    const pits = pitHomes == null || r.homesPerPit == null || r.homesPerPit < 1 ? null : pitHomes / r.homesPerPit;
    const stovePm = coal === 0 ? 0 : r.emission == null ? null : coal * r.emission;
    const newPm = heating === 0 ? 0 : r.replacement == null ? null : heating * r.replacement;
    return {
      stoves, flues: stoves / r.homesPerFlue, coal, stovePm, newPm,
      pmKg: stovePm == null || newPm == null ? null : stovePm + newPm,
      pitHomes, pits, users, sludge: users == null ? null : users * r.sludge,
      nitrogen: users == null ? null : users * r.nitrogen / 1000,
    };
  }
  const before = quantities(stove, 0, pit);
  const after = quantities(stove - heat, heat, pit == null || sewer == null ? null : pit - sewer);
  // Assume households sharing a pit switch together. Stopping use alone does not remediate a pit.
  const retired = before.pits == null || after.pits == null ? null : before.pits - after.pits;
  const cleaned = retired == null || r.cleanupShare == null ? null : retired * r.cleanupShare / 100;
  const pending = retired == null || cleaned == null ? null : retired - cleaned;
  return { heat, sewer, before, after, retired, cleaned, pending };
}

function emptyImpact(before: number | null, after: number | null): Impact {
  const pair = () => ({ hh: 0, gained: 0, lost: 0, estimated: 0, gainedEst: 0, lostEst: 0 });
  return {
    before: timepoint(before), after: timepoint(after),
    sameHome: { bus: pair(), kinder: pair(), school: pair(), health: pair() },
    newHh: 0, removedHh: 0, homes: 0, lowHh: 0, gerHh: 0, movingGers: 0, stoveHh: 0, stoveMovingHh: 0,
    stove: 0, latrine: null, green: gap(before, after),
  };
}

// A filtered total uses net unit areas. Only the full project includes green space outside the units.
export function sumImpacts(units: Iterable<UnitBenefit>, projectGreen?: [number, number | null]) {
  const total = emptyImpact(0, 0);
  total.latrine = 0;
  for (const u of units) {
    for (const k of ["newHh", "removedHh", "homes", "lowHh", "gerHh", "movingGers", "stoveHh", "stoveMovingHh", "stove"] as const) total[k] += u[k];
    total.latrine = total.latrine == null || u.latrine == null ? null : total.latrine + u.latrine;
    for (const key of SERVICES) {
      const pair = total.sameHome[key], row = u.sameHome[key];
      pair.hh += row.hh; pair.gained += row.gained; pair.lost += row.lost; pair.estimated += row.estimated;
      pair.gainedEst += row.gainedEst; pair.lostEst += row.lostEst;
    }
    for (const when of ["before", "after"] as const) {
      const dest = total[when], src = u[when];
      dest.pop += src.pop;
      dest.green = dest.green == null || src.green == null ? null : dest.green + src.green;
      for (const key of SERVICES) {
        const a = dest.access[key], b = src.access[key];
        a.people += b.people; a.reached += b.reached;
        a.metrePeople += b.metrePeople; a.estimated += b.estimated;
      }
    }
  }
  if (projectGreen) [total.before.green, total.after.green] = projectGreen;
  total.green = gap(total.before.green, total.after.green);
  return total;
}

export function computeBenefit(data: Data, rows: Row[], scen: ScenOpt, radius: Radius,
  pubOnly: boolean, inputs: Rates, survey: Survey | null | undefined): Benefit {
  const feats = data.feats.filter(f => inScope(f, scen));
  const planned = feats.filter(f => f.kind === "bld" && f.role === "res");
  const fac: NewFac[] = [];
  for (const f of feats) {
    if (f.kind === "bld" && f.c && (f.role === "school" || f.role === "kinder")) fac.push({ type: f.role, c: f.c, blk: f.blk });
  }
  // 16_benefits.py-ийн мөрийн дараалал, урт өөрчилсөн үед өөр сууцны зайг оноохгүй.
  let order = 0;
  const append = (x: number) => { order = (31 * order + x) >>> 0; };
  for (const w of data.dw) { append(Math.round(w.lon * 1e6)); append(Math.round(w.lat * 1e6)); }
  for (const f of feats) { append(f.blk); append(Math.trunc(f.area)); }
  const valid = survey && survey.order === order && survey.dwellings === data.dw.length &&
    survey.walks.length === data.dw.length + planned.length ? survey : null;
  // 04_indicators.py writes flags in this order. Projected routes carry their own column names.
  const sourceCols = ["bus", "kinder", "school", "health", "schoolpub", "healthfam"];
  const serviceColumns = SERVICES.map(key => {
    const name = pubOnly && key === "school" ? "schoolpub" : pubOnly && key === "health" ? "healthfam" : key;
    return { key, name, bit: sourceCols.indexOf(name), col: valid?.cols.indexOf(name) ?? -1 };
  });
  const units = new Map<number, UnitBenefit>();
  for (const row of rows) {
    // Төлөвлөх талбайтай хэсэг. Нүүх өрхийг доор сууц тус бүрээр (planLand.json → sites.<талбай>.gone.d) тоолно.
    const g = valid?.green[row.blk];
    const unit = emptyImpact(g?.[0] ?? row.green_m2, g?.[1] ?? null);
    units.set(row.blk, { ...unit, scope: planHa(scen.site, row.blk) > 0, blk: row.blk });
  }
  function add(u: Impact, when: "before" | "after", pop: number, index: number, existing?: Data["dw"][number]) {
    const walk = valid?.walks[index];
    const t = u[when];
    t.pop += pop;
    for (const { key, col, name, bit } of serviceColumns) {
      const distance = when === "before" ? existing?.d[name] : walk?.[col];
      if (distance == null || !Number.isFinite(distance) || distance < 0) continue;
      const a = t.access[key];
      a.people += pop;
      a.metrePeople += pop * distance;
      if (distance <= radius[key]) a.reached += pop;
      const oldEstimate = !!((existing?.approx ?? 0) & (1 << bit));
      const newEstimate = !!(walk && valid && (walk[valid.cols.length] & (1 << col)));
      if (when === "before" ? oldEstimate : newEstimate) a.estimated += pop;
      if (when === "before" || !existing) continue;
      const previous = existing.d[name];
      if (!Number.isFinite(previous) || previous < 0) continue;
      const hh = pop / P.pop.hhSize;
      const p = u.sameHome[key];
      p.hh += hh;
      const estimated = oldEstimate || newEstimate ? hh : 0;
      p.estimated += estimated;
      if (previous > radius[key] && distance <= radius[key]) { p.gained += hh; p.gainedEst += estimated; }
      if (previous <= radius[key] && distance > radius[key]) { p.lost += hh; p.lostEst += estimated; }
    }
  }
  data.dw.forEach((w, i) => {
    const u = units.get(w.blk);
    if (!u) return;
    const low = w.kind === "house" || w.kind === "ger";
    if (low) u.lowHh += w.pop / P.pop.hhSize;
    const stove = w.stove ?? low;
    if (stove) u.stoveHh += w.pop / P.pop.hhSize;
    if (stove && w.gone?.[scen.site]) u.stoveMovingHh += w.pop / P.pop.hhSize;
    if (w.kind === "ger") u.gerHh += w.pop / P.pop.hhSize;
    add(u, "before", w.pop, i, w);
    if (w.gone?.[scen.site]) { u.removedHh += w.pop / P.pop.hhSize; if (w.kind === "ger") u.movingGers++; }
    else add(u, "after", w.pop, i, w);
  });
  planned.forEach((f, i) => {
    const u = units.get(f.blk);
    if (!u) return;
    const hh = f.area * (floorsOf(f, scen.floorDelta) - f.com) * P.pop.aptNetRatio / P.scenario.unitM2;
    u.newHh += hh;
    add(u, "after", hh * P.pop.hhSize, data.dw.length + i);
  });
  for (const u of units.values()) {
    u.homes = u.newHh - u.removedHh;
    const model = environmentalLoad(u.removedHh, 0, inputs, u.removedHh, u.stoveMovingHh);
    u.stove = model.heat;
    u.latrine = model.sewer;
  }
  const total = sumImpacts(units.values(), [valid?.greenB ?? data.meta.greenM2, valid?.greenA ?? null]);
  return { units, total, radius, fac, status: valid ? "ready" : survey === undefined ? "loading" : "error" };
}

export function benefitValue(u: Impact, id: BenefitId): number | null {
  if (isService(id)) return gap(coverage(u.before, id), coverage(u.after, id));
  if (id === "homes") return u.newHh || u.removedHh ? u.homes : null;
  if (id === "stove" || id === "latrine") return u.removedHh ? u[id] : null;
  if (id === "green") return u.before.green || u.after.green ? u.green : null;
  return null;
}

export function signed(n: number | null, digits = 0) {
  if (n == null) return "—";
  const magnitude = Math.abs(n);
  const sign = magnitude < 0.5 * 10 ** -digits ? "" : n < 0 ? "−" : "+";
  return sign + nf(magnitude, digits);
}
export function benefitText(v: number, id: BenefitId) {
  if (id === "green") return Math.abs(v) >= 10000 ? signed(v / 1e4, 1) + " га" : signed(v) + " м²";
  if (isService(id)) return signed(v, 1) + " п.н.";
  if (id === "stove" || id === "latrine") return signed(-v);
  return signed(v);
}

const reductionOnly = (id: BenefitId) => id === "stove" || id === "latrine";
export function benefitBreaks(b: Benefit, id: BenefitId) {
  if (isService(id)) return [-20, -0.05, 0.05, 20];
  const v = Array.from(b.units.values(), u => Math.abs(benefitValue(u, id) ?? 0)).filter(v => v > 0).sort((a, b) => a - b);
  if (reductionOnly(id)) {
    const step = Math.max(1, Math.ceil((v.at(-1) ?? 1) / 5));
    return [step, 2 * step, 3 * step, 4 * step];
  }
  const cut = Math.max(1, Math.round(v[Math.floor(v.length * 0.6)] ?? 1));
  return [-cut, -0.5, 0.5, cut];
}
export const benefitClass = (v: number, breaks: number[]) => { let i = 0; while (i < breaks.length && v >= breaks[i]) i++; return i; };

function levelLegend(ramp: string[], breaks: number[], unit: string) {
  return ramp.map((c, i) => ({
    c, l: (i === 0 ? "< " + nf(breaks[0]) : i === 4 ? "≥ " + nf(breaks[3]) : nf(breaks[i - 1]) + " – <" + nf(breaks[i])) + unit,
  }));
}

export function benefitLegend(b: Benefit, id: BenefitId, br = benefitBreaks(b, id)): { c: string; l: string }[] {
  const ramp = BENEFITS.find(x => x.id === id)!.ramp;
  if (id === "latrine" && b.total.latrine == null) return [{ c: "#85929f", l: "Өрхийн эзлэх хувийг оруулна уу" }];
  if (reductionOnly(id)) return levelLegend(ramp, br, " өрх");
  const unit = id === "green" ? " м²" : id === "homes" ? " өрх" : " пункт";
  const cut = nf(br[3]);
  const labels = ["< −" + cut + unit, "−" + cut + " … 0" + unit, "Өөрчлөлтгүй", "0 … +" + cut + unit, "≥ +" + cut + unit];
  return ramp.map((c, i) => ({ c, l: labels[i] }));
}

export function benefitScope(b: Benefit, rows: Row[], visibleRows: Row[], selected: number | null) {
  const active = visibleRows.find(r => r.blk === selected);
  const filtered = visibleRows !== rows;
  const scope = filtered ? "Шүүсэн " + nf(visibleRows.length) + " квартал" : "Нийт төсөл";
  const summary = active ? b.units.get(active.blk)! : filtered ? sumImpacts(visibleRows.map(r => b.units.get(r.blk)!)) : b.total;
  return { active, filtered, scope, summary };
}

export function mapPair(u: Impact, id: Exclude<BenefitId, "traffic">, r: Rates): [number | null, number | null] {
  if (isService(id)) return [coverage(u.before, id), coverage(u.after, id)];
  if (id === "green") return [u.before.green, u.after.green];
  if (id === "homes") return [u.before.pop / P.pop.hhSize, u.after.pop / P.pop.hhSize];
  const load = environmentalLoad(u.lowHh, 0, r, u.removedHh, u.stoveHh, u.stoveMovingHh);
  return id === "stove" ? [load.before.stoves, load.after.stoves] : [load.before.pitHomes, load.after.pitHomes];
}

// Хоёр зурагт ижил утга ижил өнгөтэй байна. Тэгээс их утгуудаа хамтад нь тав хуваана.
function levelBreaks(values: number[]) {
  values.sort((a, b) => a - b);
  let prev = 0;
  return [1, 2, 3, 4].map(i => {
    const cut = Math.round(values[Math.floor(values.length * i / 5)] ?? 0);
    prev = Math.max(prev + 1, cut);
    return prev;
  });
}

export function benefitMap(b: Benefit, id: BenefitId, when: BenefitPeriod, r: Rates) {
  if (id === "traffic") return null;
  const def = BENEFITS.find(x => x.id === id)!;
  const change = when === "change";
  const values = new Map<number, number>();
  const samples: number[] = [];
  for (const u of b.units.values()) {
    if (change) {
      const v = benefitValue(u, id);
      if (v != null) values.set(u.blk, v);
    } else {
      const pair = mapPair(u, id, r);
      for (const v of pair) if (v != null && v > 0) samples.push(v);
      const v = pair[when === "before" ? 0 : 1];
      if (v != null) values.set(u.blk, isService(id) ? Math.round(v * 10) / 10 : Math.round(v));
    }
  }
  const breaks = change ? benefitBreaks(b, id) : isService(id) ? [20, 40, 60, 80] : levelBreaks(samples);
  const ramp = change || reductionOnly(id) ? def.ramp : id === "homes"
    ? ["#e2edf9", "#a8cbeb", "#6da7d7", "#3e7bb4", "#224e86"]
    : ["#e0f1eb", "#a1dac9", "#64bcb0", "#30968e", "#13695f"];
  const unit = isService(id) ? "%" : id === "green" ? " м²" : " өрх";
  const name = isService(id) ? def.title : id === "homes" ? "Өрхийн тоо" : id === "green" ? "Ногоон талбай"
    : id === "stove" ? "Зуухаар галладаг өрх" : "Нүхэн жорлон ашигладаг өрх";
  const title = change ? def.title : name + " · " + BENEFIT_PERIODS[when];
  const legend = change || (id === "latrine" && r.pitShare == null) ? benefitLegend(b, id, breaks) : levelLegend(ramp, breaks, unit);
  const labels: Record<number, string> = {};
  const colors = new Map<number, string>();
  for (const [blk, v] of values) {
    colors.set(blk, ramp[benefitClass(v, breaks)]);
    if (change) labels[blk] = benefitText(v, id);
    else if (v > 0 || isService(id)) labels[blk] = isService(id) ? nf(v, 1) + "%" : nf(v) + (id === "green" ? " м²" : "");
  }
  return { title, legend, colors, labels, ramp, period: when };
}

export function useBenefitMap(b: Benefit | null, id: BenefitId, side?: "before" | "after") {
  const singlePeriod = useBenefitPeriod();
  const when = side ?? singlePeriod;
  const r = useRates();
  return useMemo(() => b && benefitMap(b, id, when, r), [b, id, when, r]);
}

// Самбар, тайлбар болон зураг ижил түлхүүртэй файлыг нэг удаа уншина.
const cache = new Map<string, Promise<Survey>>();
export function loadSurvey(key: string): Promise<Survey> {
  let task = cache.get(key);
  if (!task) {
    task = fetch("/benefits/" + key + ".json").then(response => {
      if (!response.ok) throw Error(String(response.status));
      return response.json() as Promise<Survey>;
    }).catch(e => { cache.delete(key); throw e; });
    cache.set(key, task);
  }
  return task;
}
export function useBenefit(): Benefit | null {
  const { data, rows, scen, inds, pubOnly, section, prepView } = useApp();
  const inputs = useRates();
  const key = section === "prep" && prepView === "benefit" ?
    scen.id + "." + scen.site : null;
  const [loaded, setLoaded] = useState<{ key: string; value: Survey | null } | null>(null);
  useEffect(() => {
    if (!key) return;
    let active = true;
    const finish = (value: Survey | null) => { if (active) setLoaded({ key, value }); };
    loadSurvey(key).then(finish, () => finish(null));
    return () => { active = false; };
  }, [key]);
  return useMemo(() => {
    if (!data || !rows.length || !key) return null;
    const radius = Object.fromEntries(SERVICES.map(k => [k, inds.find(i => i.id === k)?.radius ?? 500])) as Radius;
    return computeBenefit(data, rows, scen, radius, pubOnly, inputs, loaded?.key === key ? loaded.value : undefined);
  }, [data, rows, scen, key, inputs, loaded, inds, pubOnly]);
}
