import type { Indicator } from "./config";
import type { Asset } from "./screening";
import type { Dw, Row } from "./store";
import type { SuitData } from "./suit";

export type Reach = {
  id: string;
  radius: number;
  known: number;
  near: number;
  outside: number;
  missing: number;
  estimated: number;
  mean: number | null;
  median: number | null;
  p90: number | null;
  gaps: { blk: number; outside: number }[];
  coverage: number | null;
};

/** Keep default DSM suitability distinct from the residential service score. */
export function vacantSummary(scope: Row[]) {
  const rows = scope.filter(r => r.utype === "vacant")
    .sort((a, b) => (b.site ?? -1) - (a.site ?? -1) || a.blk - b.blk);
  let area = 0, measured = 0, score = 0, suitable = 0, share = 0, coverage = 0;
  for (const r of rows) {
    area += r.area_ha;
    if (r.site == null || !Number.isFinite(r.site)) continue;
    measured += r.area_ha;
    score += r.area_ha * r.site;
    if (r.site_ok == null || r.site_ha == null || !Number.isFinite(r.site_ok) || !Number.isFinite(r.site_ha)) continue;
    coverage += r.area_ha;
    share += r.area_ha * r.site_ok;
    suitable += r.site_ha;
  }
  return { rows, area, measured, coverage, site: measured ? score / measured : null,
    site_ok: coverage ? share / coverage : null, site_ha: coverage ? suitable : null };
}

const serviceKey = (id: string, publicOnly: boolean) =>
  publicOnly && id === "school" ? "schoolpub" : publicOnly && id === "health" ? "healthfam" : id;

/** Household-weighted overlap, rather than adding overlapping counts of missing services. */
export function socialReach(dwellings: Dw[], indicators: Indicator[], publicOnly: boolean) {
  const services = indicators.flatMap(({ id, radius }) => radius != null && ["school", "kinder", "health"].includes(id)
    ? [{ key: serviceKey(id, publicOnly), radius }] : []);
  if (services.length !== 3) return null;
  let known = 0, all = 0, none = 0, missing = 0;
  for (const { pop, d } of dwellings) {
    if (!(pop > 0)) continue;
    if (services.some(({ key }) => !Number.isFinite(d[key]) || d[key] < 0)) {
      missing += pop;
      continue;
    }
    known += pop;
    const count = services.filter(({ key, radius }) => d[key] <= radius).length;
    if (count === 3) all += pop;
    if (count === 0) none += pop;
  }
  return { known, all, none, missing };
}

/** Each occupied dwelling counts once per service, including multi-household buildings. */
export function walkingReach(dwellings: Dw[], indicators: Indicator[], publicOnly: boolean): Reach[] {
  return indicators.flatMap(({ id, radius }) => {
    if (radius == null) return [];
    const key = serviceKey(id, publicOnly);
    let known = 0, near = 0, missing = 0, metres = 0, estimated = 0;
    const bit = ["bus","kinder","school","health","schoolpub","healthfam"].indexOf(key);
    const byBlock = new Map<number, number>();
    const distances: { distance: number; pop: number }[] = [];
    for (const { pop, d, approx, blk } of dwellings) {
      const distance = d[key];
      if (!(pop > 0)) continue;
      if (!Number.isFinite(distance) || distance < 0) {
        missing += pop;
        continue;
      }
      if (bit >= 0 && ((approx ?? 0) & (1 << bit))) estimated += pop;
      known += pop;
      metres += pop * distance;
      distances.push({ distance, pop });
      if (distance <= radius) near += pop;
      else byBlock.set(blk, (byBlock.get(blk) ?? 0) + pop);
    }
    // Nearest-rank quantiles: the smallest walking distance covering p of residents.
    distances.sort((a, b) => a.distance - b.distance);
    const quantile = (p: number) => {
      let covered = 0;
      for (const { distance, pop } of distances) {
        covered += pop;
        if (covered >= known * p) return distance;
      }
      return null;
    };
    const gaps = Array.from(byBlock, ([blk, outside]) => ({ blk, outside }))
      .sort((a, b) => b.outside - a.outside || a.blk - b.blk);
    return [{ id, radius, known, near, outside: known - near, missing, estimated,
      median: quantile(.5), p90: quantile(.9), gaps,
      mean: known ? metres / known : null, coverage: known ? near / known * 100 : null }];
  });
}

/** Housing filters change whose journeys are measured. Land-use ratios still count the entire selected area. */
export function baseline(scope: Row[], dwellings: Dw[], homes: string[], indicators: Indicator[], publicOnly: boolean) {
  const blocks = new Set(scope.map(r => r.blk));
  const residents = dwellings.filter(d => blocks.has(d.blk) && d.pop > 0);
  const sample = homes.length ? residents.filter(d => homes.includes(d.kind)) : residents;
  const pop = residents.reduce((sum, d) => sum + d.pop, 0);
  const samplePop = sample.reduce((sum, d) => sum + d.pop, 0);
  const access = walkingReach(sample, indicators, publicOnly);
  const social = socialReach(sample, indicators, publicOnly);
  const sum = (get: (r: Row) => number) => scope.reduce((s, r) => s + get(r), 0);
  const area = sum(r => r.area_ha);
  const gfa = sum(r => r.gfa), fp = sum(r => r.fp), greenM2 = sum(r => r.green_m2);
  const mean = (key: string) => {
    let weight = 0, total = 0;
    for (const r of scope) {
      const v = r.raw[key];
      if (v == null || !Number.isFinite(v)) continue;
      weight += r.area_ha;
      total += v * r.area_ha;
    }
    return weight ? total / weight : null;
  };
  const raw: Row["raw"] = {
    far: area ? gfa / (area * 1e4) : null,
    bcr: area ? fp / (area * 100) : null,
    density: area && pop ? pop / area : null, green: pop ? greenM2 / pop : null,
    arterial: mean("arterial"), streetDensity: mean("streetDensity"), slope: mean("slope"), flood: mean("flood"),
  };
  // Retain the single-unit catchment and other local definitions used in map scoring.
  if (scope.length === 1) Object.assign(raw, scope[0].raw);
  for (const a of access) raw[a.id] = a.coverage;
  return { area, pop, samplePop, access, social, raw, gfa, fp, greenM2 };
}

/** Flag potential exposure at a ger point or across a material share of a building's mapped footprint.
 * Includes all residential buildings in the selected blocks, not all auxiliary structures.
 * Counts refer to structures, not to households or confirmed inundation.
 */
export const FLOOD_FOOTPRINT_SHARE = 0.1;
export function residentialExposure(assets: Asset[], depth: Float32Array, blocks: Set<number> | null, homes: string[]) {
  const row = () => ({ assessed: 0, wet: 0, deep: 0, missing: 0 });
  const types = { ger: row(), house: row(), multi: row() };
  const byBlock = new Map<number, { blk: number; wet: number; deep: number }>();
  for (const a of assets) {
    if (a.k === "p" || (blocks && !blocks.has(a.blk)) || (homes.length && !homes.includes(a.kind))) continue;
    const group = a.k === "g" ? types.ger : a.kind === "house" ? types.house :
      a.kind === "apt" || a.kind === "mixedres" ? types.multi : null;
    if (!group) continue;
    let measured = 0, wet = 0, deep = 0;
    const cells = a.cells ?? [];
    for (let i = 0; i < cells.length; i += 2) {
      const value = depth[cells[i]], area = cells[i + 1];
      if (!Number.isFinite(value) || value < 0 || !(area > 0)) continue;
      measured += area;
      if (value >= 0.1) wet += area;
      if (value >= 1) deep += area;
    }
    if (!measured) { group.missing++; continue; }
    group.assessed++;
    if (wet / measured < FLOOD_FOOTPRINT_SHARE) continue;
    group.wet++;
    const site = byBlock.get(a.blk) ?? { blk: a.blk, wet: 0, deep: 0 };
    site.wet++;
    if (deep / measured >= FLOOD_FOOTPRINT_SHARE) { group.deep++; site.deep++; }
    byBlock.set(a.blk, site);
  }
  const hotspots = Array.from(byBlock.values()).sort((a, b) => b.wet - a.wet || b.deep - a.deep || a.blk - b.blk);
  return { types, hotspots };
}

/** Raster and vector areas differ along the boundary. Include unassigned street cells only for a full-site query. */
export function floodExposure(grid: Pick<SuitData, "m" | "mask" | "units">, depth: Float32Array, blocks: Set<number> | null) {
  const ha = grid.m.cellGround ** 2 / 1e4;
  let seen = 0, wet = 0, deep = 0, max = 0;
  for (let i = 0; i < grid.mask.length; i++) {
    if (!grid.mask[i] || (blocks && !blocks.has(grid.units[i]))) continue;
    const value = depth[i];
    if (!Number.isFinite(value) || value < 0) continue;
    seen++;
    if (value >= 0.1) wet++;
    if (value >= 1) deep++;
    max = Math.max(max, value);
  }
  return seen ? { area: seen * ha, wet: wet * ha, deep: deep * ha, max } : null;
}
