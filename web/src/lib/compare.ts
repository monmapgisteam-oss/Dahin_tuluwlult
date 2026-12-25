// Хоёр зураг зэрэгцүүлэх үеийн хуваалцсан төлөв: хулганы цэг, өөрчлөлтийн хувь.
export type CompareSide = "before" | "after";
export type CompareCursor = { point: { x: number; y: number }; from: CompareSide } | null;

let cursor: CompareCursor = null;
const subs = new Set<(c: CompareCursor) => void>();
export function setCompareCursor(c: CompareCursor) { cursor = c; subs.forEach(f => f(c)); }
export function onCompareCursor(f: (c: CompareCursor) => void) { subs.add(f); f(cursor); return () => { subs.delete(f); }; }

/** Одоогоос дараах хүртэлх өөрчлөлт, %. Тооцох боломжгүй бол null. */
export function deltaPct(before?: number | null, after?: number | null): number | null {
  if (before == null || after == null || !Number.isFinite(before) || !Number.isFinite(after)) return null;
  if (before === 0) return after === 0 ? 0 : null;
  return (after - before) / Math.abs(before) * 100;
}

/** «−89%», «+12%», «0%». */
export function fmtDelta(p: number | null) {
  if (p == null) return "—";
  const r = Math.abs(p) < 10 && Math.abs(p) >= .05 ? Math.round(p * 10) / 10 : Math.round(p);
  return r === 0 ? "0%" : (r > 0 ? "+" : "−") + Math.abs(r).toLocaleString("en-US") + "%";
}

/** data-trend: сайжирсан бол "good", муудсан бол "bad". lowerIsBetter = утаа, бохирдол. */
export function trend(p: number | null, lowerIsBetter = true): "good" | "bad" | "same" {
  if (p == null || Math.abs(p) < .05) return "same";
  return (p < 0) === lowerIsBetter ? "good" : "bad";
}
