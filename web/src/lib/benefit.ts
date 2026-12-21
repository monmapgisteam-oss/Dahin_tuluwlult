"use client";
// Үр өгөөж — сонгосон хувилбар, ээлжийн хүрээнд хэсэг (unit) бүрээр «өмнө → дараа» өөрчлөлт.
// Газрын зураг (MapCanvas), тайлбар (Shell), самбар (Prep) гурав нэг тооцоог хэрэглэнэ.
import { useMemo } from "react";
import { P } from "./config";
import { floorsOf, inScope, type ScenOpt, type SFeat } from "./model";
import { useApp, type Data, type Row } from "./store";

export type BenefitId = "homes" | "stove" | "green" | "kinder" | "school" | "traffic";
export const BENEFITS: { id: BenefitId; label: string; title: string; ramp: string[] }[] = [
  { id: "homes", label: "Орон сууц", title: "Цэвэр нэмэгдэх айл", ramp: ["#cfe1f7", "#9cc2ee", "#5f9be0", "#2f6fc4", "#184a94"] },
  { id: "stove", label: "Утаа", title: "Унтрах зуух", ramp: ["#fde3c8", "#f9bf8a", "#f0934e", "#d9661f", "#a8430c"] },
  { id: "green", label: "Ногоон", title: "Шинэ ногоон байгууламж", ramp: ["#d9f0d3", "#a6dba0", "#6cbf6b", "#35994a", "#14702f"] },
  { id: "kinder", label: "Цэцэрлэг", title: "Цэцэрлэгийн хүртээмж нэмэгдэх", ramp: ["#f6d9ea", "#eeb0d3", "#e282b8", "#cc5199", "#9c2b73"] },
  { id: "school", label: "Сургууль", title: "Сургуулийн хүртээмж нэмэгдэх", ramp: ["#d6e4fb", "#a9c6f5", "#78a3ea", "#4a7fd6", "#285aa8"] },
  { id: "traffic", label: "Замын хөдөлгөөн", title: "Замын хөдөлгөөн", ramp: ["#94a3b8", "#ef4444", "#facc15", "#16b76a", "#16b76a"] },
];
/** ТААМАГЛАЛ: шинэ байгууламж хүртэлх явган зай = шулуун зай × тойрох коэффициент (одоо байгаа нь замын сүлжээгээр хэмжсэн) */
export const DETOUR = 1.3;
export type UnitBenefit = { blk: number; scope: boolean; newHh: number; removedHh: number; homes: number; stove: number; green: number;
  popB: number; popA: number; kinderB: number | null; kinderA: number | null; schoolB: number | null; schoolA: number | null };
export type NewFac = { type: "kinder" | "school"; c: [number, number] };
export type Benefit = {
  units: Map<number, UnitBenefit>; fac: NewFac[]; radius: { kinder: number; school: number };
  total: { newHh: number; removedHh: number; homes: number; stove: number; green: number; popB: number; popA: number; kinderB: number; kinderA: number; schoolB: number; schoolA: number; kinderN: number; schoolN: number };
};
const LOW = new Set(["house", "ger"]);
const metres = (a: [number, number], b: [number, number]) => Math.hypot((a[0] - b[0]) * 111320 * Math.cos((a[1] * Math.PI) / 180), (a[1] - b[1]) * 110540);

export function computeBenefit(data: Data, rows: Row[], scen: ScenOpt, radius: { kinder: number; school: number }): Benefit {
  const scope = (r: Row) => (r.redev && r.phase <= scen.maxPhase) || (scen.useVacant && r.utype === "vacant");
  const units = new Map<number, UnitBenefit>(), byBlk = new Map(rows.map((r) => [r.blk, r]));
  for (const r of rows) units.set(r.blk, { blk: r.blk, scope: scope(r), newHh: 0, removedHh: 0, homes: 0, stove: 0, green: 0, popB: 0, popA: 0, kinderB: null, kinderA: null, schoolB: null, schoolA: null });
  const feats = data.feats.filter((f) => f.scen === scen.id && inScope(f, scen));
  const fac: NewFac[] = feats.filter((f): f is SFeat & { c: [number, number] } => f.kind === "bld" && (f.role === "kinder" || f.role === "school") && !!f.c).map((f) => ({ type: f.role as "kinder" | "school", c: f.c }));
  const near = (c: [number, number], type: "kinder" | "school") => { let d = Infinity; for (const f of fac) if (f.type === type) d = Math.min(d, metres(c, f.c) * DETOUR); return d; };
  // хүртээмж: [хэсэг, хүн ам, цэцэрлэг хүртэл м, сургууль хүртэл м] — өмнө (одоогийн сууц) ба дараа (үлдэх сууц + шинэ орон сууц)
  const acc = new Map<number, { b: number[]; a: number[] }>();
  const add = (blk: number, pop: number, dk: number, ds: number, after: boolean) => {
    let m = acc.get(blk); if (!m) acc.set(blk, (m = { b: [0, 0, 0], a: [0, 0, 0] }));
    const t = after ? m.a : m.b; t[0] += pop; if (dk <= radius.kinder) t[1] += pop; if (ds <= radius.school) t[2] += pop;
  };
  const dist = (v: number) => (v >= 0 ? v : Infinity);
  for (const w of data.dw) {
    const u = units.get(w.blk); if (!u) continue;
    const dk = dist(w.d.kinder), ds = dist(w.d.school), c: [number, number] = [w.lon, w.lat];
    add(w.blk, w.pop, dk, ds, false);
    if (!(u.scope && LOW.has(w.kind))) add(w.blk, w.pop, Math.min(dk, near(c, "kinder")), Math.min(ds, near(c, "school")), true);
  }
  for (const f of feats) {
    const u = units.get(f.blk); if (!u) continue;
    if (f.kind === "green") u.green += f.area;
    else if (f.kind === "bld" && f.role === "res") {
      const hh = (f.area * (floorsOf(f, scen.floorDelta) - f.com) * P.pop.aptNetRatio) / P.scenario.unitM2; u.newHh += hh;
      const r = byBlk.get(f.blk);
      if (f.c && r) add(f.blk, hh * P.pop.hhSize, Math.min(dist(r.d_kinder), near(f.c, "kinder")), Math.min(dist(r.d_school), near(f.c, "school")), true);
    }
  }
  const total = { newHh: 0, removedHh: 0, homes: 0, stove: 0, green: 0, popB: 0, popA: 0, kinderB: 0, kinderA: 0, schoolB: 0, schoolA: 0, kinderN: fac.filter((f) => f.type === "kinder").length, schoolN: fac.filter((f) => f.type === "school").length };
  const sum = { b: [0, 0, 0], a: [0, 0, 0] };
  for (const [blk, u] of units) {
    const r = byBlk.get(blk)!;
    if (u.scope && r.redev) { u.removedHh = r.hh_low; u.stove = r.hh_low; }
    u.homes = u.newHh - u.removedHh;
    const m = acc.get(blk);
    if (m) {
      u.popB = m.b[0]; u.popA = m.a[0];
      if (m.b[0] > 0) { u.kinderB = (m.b[1] / m.b[0]) * 100; u.schoolB = (m.b[2] / m.b[0]) * 100; }
      if (m.a[0] > 0) { u.kinderA = (m.a[1] / m.a[0]) * 100; u.schoolA = (m.a[2] / m.a[0]) * 100; }
      for (let i = 0; i < 3; i++) { sum.b[i] += m.b[i]; sum.a[i] += m.a[i]; }
    }
    total.newHh += u.newHh; total.removedHh += u.removedHh; total.homes += u.homes; total.stove += u.stove; total.green += u.green;
  }
  total.popB = sum.b[0]; total.popA = sum.a[0];
  total.kinderB = (sum.b[1] / (sum.b[0] || 1)) * 100; total.kinderA = (sum.a[1] / (sum.a[0] || 1)) * 100;
  total.schoolB = (sum.b[2] / (sum.b[0] || 1)) * 100; total.schoolA = (sum.a[2] / (sum.a[0] || 1)) * 100;
  return { units, fac, radius, total };
}

/** Хэсгийн утга (газрын зурагт будах, эрэмбэлэх). Хүртээмж: дараах − өмнөх, хувийн нэгж (шинэ хэсэгт өмнөх = 0). */
export function benefitValue(u: UnitBenefit, id: BenefitId): number | null {
  if (id === "homes") return u.scope && u.newHh > 0 ? u.homes : null;
  if (id === "stove") return u.stove > 0 ? u.stove : null;
  if (id === "green") return u.green > 0 ? u.green : null;
  if (id === "kinder" || id === "school") { const a = id === "kinder" ? u.kinderA : u.schoolA, b = id === "kinder" ? u.kinderB : u.schoolB; if (a == null) return null; const g = a - (b ?? 0); return g > 0.5 ? g : null; }
  return null;
}
export function benefitText(v: number, id: BenefitId): string {
  const n = (x: number) => Math.round(x).toLocaleString("en-US");
  if (id === "homes") return (v >= 0 ? "+" : "−") + n(Math.abs(v));
  if (id === "stove") return "−" + n(v);
  if (id === "green") return v >= 1e4 ? (v / 1e4).toFixed(1) + " га" : n(v) + " м²";
  return "+" + n(v) + "%";
}
/** 5 ангийн заагууд: хүртээмж — тогтмол; бусад — тэгээс их утгуудын квантил */
export function benefitBreaks(b: Benefit, id: BenefitId): number[] {
  if (id === "kinder" || id === "school") return [20, 40, 60, 80];
  const v = [...b.units.values()].map((u) => benefitValue(u, id)).filter((x): x is number => x != null && x > 0).sort((p, q) => p - q);
  if (v.length < 5) return [1, 2, 3, 4].map((i) => (v[v.length - 1] ?? 1) * (i / 5));
  const nice = (x: number) => { const m = Math.pow(10, Math.max(0, Math.floor(Math.log10(x)) - 1)); return Math.round(x / m) * m; };
  return [0.2, 0.4, 0.6, 0.8].map((q) => nice(v[Math.floor(q * (v.length - 1))]));
}
export const benefitClass = (v: number, breaks: number[]) => { let i = 0; while (i < breaks.length && v >= breaks[i]) i++; return i; };

/** Тайлбарын мөрүүд (ангийн өнгө + хүрээ) */
export function benefitLegend(b: Benefit, id: BenefitId): { c: string; l: string }[] {
  const ramp = BENEFITS.find((x) => x.id === id)!.ramp, br = benefitBreaks(b, id);
  const f = (v: number) => (id === "green" ? (v >= 1e4 ? `${(v / 1e4).toFixed(1)} га` : `${Math.round(v).toLocaleString("en-US")} м²`) : id === "kinder" || id === "school" ? `${v}%` : Math.round(v).toLocaleString("en-US"));
  return ramp.map((c, i) => ({ c, l: i === 0 ? `< ${f(br[0])}` : i === ramp.length - 1 ? `≥ ${f(br[i - 1])}` : `${f(br[i - 1])} – ${f(br[i])}` }));
}
/** Сонгосон хувилбар, ээлжийн үр өгөөж (context-оос) */
export function useBenefit(): Benefit | null {
  const { data, rows, scen, inds } = useApp();
  const rk = inds.find((i) => i.id === "kinder")?.radius ?? 500, rs = inds.find((i) => i.id === "school")?.radius ?? 500;
  return useMemo(() => (data && rows.length ? computeBenefit(data, rows, scen, { kinder: rk, school: rs }) : null), [data, rows, scen, rk, rs]);
}
