// Оноолт — Сэлбэ порталын `analysis/score.ts`-тэй ижил логик (analysis/common.py-д мөн адил).
import { P, SCORE_LEVELS, NO_DATA, CURRENT_LEVELS, CURRENT_UNSCORED, type Indicator, type Cat } from "./config";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const lerp = (v: number, a: number, b: number) => (b === a ? (v >= a ? 1 : 0) : (v - a) / (b - a));
const atP = (v: number, d: number) => { const k = 10 ** d; return Math.round(v * k) / k; };

/** FAR/BCR-ийн дээд хязгаарыг хэсгийн төрлөөр; төрөлд норм байхгүй бол null (оноогдохгүй). */
export function normFor(ind: Indicator, utype: string, dn: Record<string, { far: number; bcr: number }>): Indicator | null {
  if (!ind.byType) return ind;
  const d = dn[utype];
  if (!d) return null;
  const mx = d[ind.byType];
  return { ...ind, best: mx, hardMax: mx * 2 };
}

export function scoreInd(raw: number | null | undefined, ind: Indicator | null): number | null {
  if (raw == null || !Number.isFinite(raw) || !ind) return null;
  const v = atP(raw, ind.decimals);
  const fail = P.strictNorm ? P.normFailMax : 100;
  if (ind.mode === "higher") {
    const t = ind.target ?? 100;
    return v >= t ? 100 : clamp(lerp(v, ind.hardMin ?? 0, t), 0, 1) * fail;
  }
  if (ind.mode === "lower") {
    const best = ind.best ?? 0, hm = ind.hardMax ?? best * 2;
    if (v <= best) return 100;
    if (v >= hm) return 0;
    return (1 - lerp(v, best, hm)) * fail;
  }
  const { optMin = 0, optMax = 0, hardMin = 0, hardMax = 0 } = ind;
  if (v >= optMin && v <= optMax) return 100;
  if (v < optMin) return clamp(lerp(v, hardMin, optMin), 0, 1) * fail;
  return clamp(1 - lerp(v, optMax, hardMax), 0, 1) * fail;
}

export function passes(raw: number | null | undefined, ind: Indicator | null): boolean | null {
  if (raw == null || !Number.isFinite(raw) || !ind) return null;
  const v = atP(raw, ind.decimals);
  if (ind.mode === "band") return v >= (ind.optMin ?? 0) && v <= (ind.optMax ?? 0);
  if (ind.mode === "higher") return v >= (ind.target ?? 0);
  return v <= (ind.best ?? 0);
}

export function normText(ind: Indicator | null, unit: string): string {
  if (!ind) return "норм хамаарахгүй";
  const u = unit ? ` ${unit}` : "";
  const f = (v?: number) => (v ?? 0).toLocaleString("en-US", { maximumFractionDigits: ind.decimals });
  if (ind.mode === "band") return `${f(ind.optMin)}–${f(ind.optMax)}${u}`;
  if (ind.mode === "higher") return `≥ ${f(ind.target)}${u}`;
  return `≤ ${f(ind.best)}${u}`;
}

export type Scored = { score: number | null; cats: Record<Cat, number | null>; parts: Record<string, number | null> };

export function scoreUnit(raw: Record<string, number | null>, utype: string, inds: Indicator[], dn: Record<string, { far: number; bcr: number }>): Scored {
  const parts: Record<string, number | null> = {};
  const agg = (filter?: Cat) => {
    let s = 0, w = 0, tot = 0;
    for (const ind of inds) {
      if (ind.ref || ind.weight <= 0 || (filter && ind.cat !== filter)) continue;
      tot += ind.weight;
      const sc = scoreInd(raw[ind.id], normFor(ind, utype, dn));
      if (!filter) parts[ind.id] = sc;
      if (sc != null) { s += sc * ind.weight; w += ind.weight; }
    }
    return !w || w / tot + 1e-9 < P.minMeasuredShare ? null : s / w;
  };
  const score = agg();
  return { score, cats: { urban: agg("urban"), logistic: agg("logistic"), social: agg("social"), hazard: agg("hazard") }, parts };
}

export const levelOf = (s: number | null | undefined) => (s == null || !Number.isFinite(s) ? -1 : SCORE_LEVELS.findIndex((L) => Math.round(s) >= L.min && Math.round(s) < L.max));
export const currentGrade = (s: number | null | undefined) => CURRENT_LEVELS[levelOf(s)] ?? CURRENT_UNSCORED;
export const scoreColor = (s: number | null | undefined) => { const i = levelOf(s); return i < 0 ? NO_DATA : SCORE_LEVELS[i].color; };
export const scoreInk = (s: number | null | undefined) => { const i = levelOf(s); return i < 0 ? "#fff" : SCORE_LEVELS[i].ink; };
export const scoreLabel = (s: number | null | undefined) => { const i = levelOf(s); return i < 0 ? "Өгөгдөлгүй" : SCORE_LEVELS[i].label; };
