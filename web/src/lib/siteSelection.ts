import { SCORE_LEVELS } from "./config";
import { LAND_LABELS, type LandGroup } from "./landBudget";
import type { Unit } from "./model";
import { levelIdx, OK_MIN } from "./suit";

export const SITE_BANDS = [
  { key: "good", label: "Тохиромжтой", from: 0, to: 2, range: `≥${OK_MIN}` },
  { key: "fair", label: "Нөхцөлтэй", from: 2, to: 3, range: "45–64" },
  { key: "poor", label: "Тохиромжгүй", from: 3, to: 5, range: "<45" },
] as const;
export type LandChoice = LandGroup | "potential";
export type SiteChoice = LandChoice | typeof SITE_BANDS[number]["key"];

// A/B are project-wide polygons. These selections only affect the scored candidate grid.
export function selectSite(shown: Float32Array, cells: Uint8Array, choice: SiteChoice) {
  if (typeof choice === "number" || choice === "potential") {
    const match = (cell: number) => choice === "potential" ? cell === 1 || cell === 2 : cell === choice + 1;
    return {
      label: choice === "potential" ? "Боломжит ба нягтлах талбар" : LAND_LABELS[choice],
      grid: shown.map((score, i) => match(cells[i]) ? score : NaN),
    };
  }
  const band = SITE_BANDS.find(b => b.key === choice)!;
  return { label: band.label, grid: shown.map(score => {
    const i = levelIdx(score);
    return i >= band.from && i < band.to ? score : NaN;
  }) };
}

// Scale the score bins to each block's surveyed area. Parcel eligibility uses the
// separate landBudget grid, which also excludes steep slopes and retained land.
export function summarizeSite(candidates: Unit[], shown: Float32Array, units: Uint16Array, means: Map<number, number>) {
  const areas = SCORE_LEVELS.map(() => 0);
  const counts = new Map<number, { n: number; ok: number; bins: number[] }>();
  for (let i = 0; i < shown.length; i++) {
    const score = shown[i];
    if (!Number.isFinite(score)) continue;
    const id = units[i];
    const stat = counts.get(id) ?? { n: 0, ok: 0, bins: SCORE_LEVELS.map(() => 0) };
    stat.n++;
    if (score * 100 >= OK_MIN) stat.ok++;
    stat.bins[levelIdx(score)]++;
    counts.set(id, stat);
  }
  const rows = candidates.flatMap(r => {
    const stat = counts.get(r.blk), site = means.get(r.blk);
    if (!stat || site == null) return [];
    stat.bins.forEach((n, k) => { areas[k] += r.area_ha * n / stat.n; });
    return [{ ...r, site, site_ok: 100 * stat.ok / stat.n, site_ha: r.area_ha * stat.ok / stat.n }];
  }).sort((a, b) => b.site - a.site);
  const total = rows.reduce((sum, r) => sum + r.area_ha, 0);
  const mean = total ? rows.reduce((sum, r) => sum + r.site * r.area_ha, 0) / total : null;
  return { areas, rows, total, mean };
}
