import params from "@/config/params.json";
import type { Rates } from "../benefit";
import type { Site } from "../planLand";
import type { Dw } from "../store";
import type { History } from "./history";
import { BASE_YEAR, FIRST_YEAR, SOIL_LIMIT, SOIL_YEARS } from "./soilStore";

export const CELL = 4;
export const PIT_BUFFER_M = 15;
export const SOIL_SCALE = Math.cos(47.92 * Math.PI / 180);
const HA = CELL * CELL / 1e4;
const RAD = Math.PI / 180, R = 6378137 * SOIL_SCALE;
// Illustrative assumptions carried over from the original model. LOSS includes
// decay and deep leaching. Integrate constant annual input over each year.
const AGE = 15, RETAIN = .5, LOSS = .12;
const SURVIVAL = Math.exp(-LOSS), INPUT = (1 - SURVIVAL) / LOSS;

export type When = "before" | "after";
/** North-first raster. Origin at upper left corner, horizontal units EPSG:3857, z in metres. */
export type Dem = { z: Float32Array; x0: number; y1: number; res: number; w: number; h: number };
/** South-first, lower left corner, local ground metres (EPSG:3857 × SOIL_SCALE). */
export type Grid = { x0: number; y0: number; nx: number; ny: number; cell: number };
/** Dwelling as proxy for pit location. weight is expected pits, retired a fraction, n retained kg N/year. */
export type Pit = {
  x: number; y: number; ux: number; uy: number; slope: number;
  since: number; pop: number; n: number; weight: number; retired: number;
};
export type Field = {
  g: Grid; values: Float32Array; // kg N/ha
  over: number; zone: number; // ha
  tonnes: number; homes: number; pop: number; max: number;
};
export type Past = {
  field: Field; active: number; households: number; pits: Pit[];
  history: ReturnType<History["hidden"]>;
};
export type SoilModel = {
  timeline: number[]; past: (year: number) => Past | null;
  grid: Grid; pits: Pit[]; elevation: Float32Array | null;
  active: Record<When, number>; curves: Record<When, number[]>;
  field: (when: When, year: number) => Field;
};
type Inputs = Pick<Rates, "nitrogen" | "pitShare" | "homesPerPit" | "sewerShare" | "cleanupShare">;
type Home = Pick<Dw, "lon" | "lat" | "pop" | "kind" | "gone">;

function terrain(g: Grid, dem: Dem | null) {
  if (!dem || !(dem.res > 0) || dem.w < 2 || dem.h < 2 || dem.z.length < dem.w * dem.h) return null;
  const { z, w, h, res } = dem;
  const out = new Float32Array(g.nx * g.ny).fill(NaN);
  let covered = false;
  for (let j = 0; j < g.ny; j++) {
    const v = (dem.y1 - (g.y0 + (j + .5) * CELL) / SOIL_SCALE) / res - .5;
    if (v < -.5 || v >= h - .5) continue;
    const r = Math.max(0, Math.min(h - 2, Math.floor(v))), dy = Math.max(0, Math.min(1, v - r));
    for (let i = 0; i < g.nx; i++) {
      const u = ((g.x0 + (i + .5) * CELL) / SOIL_SCALE - dem.x0) / res - .5;
      if (u < -.5 || u >= w - .5) continue;
      const c = Math.max(0, Math.min(w - 2, Math.floor(u))), dx = Math.max(0, Math.min(1, u - c));
      const k = r * w + c;
      const a = z[k] * (1 - dx) + z[k + 1] * dx;
      const b = z[k + w] * (1 - dx) + z[k + w + 1] * dx;
      const height = a * (1 - dy) + b * dy;
      if (Number.isFinite(height)) {
        out[j * g.nx + i] = height;
        covered = true;
      }
    }
  }
  return covered ? out : null;
}

/** Two local dispersal steps per year. Normalise outgoing weights per cell so
 * terrain redistributes nitrogen without creating or destroying mass.
 * Uncalibrated slope sensitivity, neutral diffusion where terrain is missing. */
function transport(g: Grid, z: Float32Array | null) {
  const { nx, ny } = g, size = nx * ny;
  const offsets = [-nx - 1, -nx, -nx + 1, -1, 0, 1, nx - 1, nx, nx + 1];
  const flat = [.029, .116, .029, .116, .42, .116, .029, .116, .029];
  const weights = new Float32Array(9 * size);
  for (let i = nx + 1; i < size - nx - 1; i++) {
    if (i % nx === 0 || i % nx === nx - 1) continue;
    let sum = 0;
    for (let q = 0; q < 9; q++) {
      const drop = z ? z[i] - z[i + offsets[q]] : 0;
      const slope = Number.isFinite(drop) ? drop / (CELL * (q % 2 ? 1 : Math.SQRT2)) : 0;
      const k = flat[q] * Math.exp(8 * Math.max(-.3, Math.min(.3, slope)));
      weights[9 * i + q] = k;
      sum += k;
    }
    for (let q = 0; q < 9; q++) weights[9 * i + q] /= sum;
  }
  const half = new Float32Array(size);
  function spread(from: Float32Array, to: Float32Array) {
    to.fill(0);
    for (let i = 0; i < size; i++) {
      const mass = from[i];
      if (!mass) continue;
      // Hold the outermost cell ring at the padded grid boundary.
      if (weights[i * 9 + 4] === 0) { to[i] += mass; continue; }
      for (let q = 0; q < 9; q++) to[i + offsets[q]] += mass * weights[i * 9 + q];
    }
  }
  return (start: Float32Array | null, source: Float32Array, years: number) => {
    const v = start ? start.slice() : new Float32Array(size);
    // A source is replenished at its actual position every year, even on hills.
    for (let y = 0; y < years; y++) {
      spread(v, half);
      for (let i = 0; i < size; i++) half[i] = half[i] * SURVIVAL + source[i] * INPUT;
      spread(half, v);
    }
    return v;
  };
}

function deposit(g: Grid, load: Float32Array, p: Pit, kg: number) {
  const u = (p.x - g.x0) / CELL - .5, v = (p.y - g.y0) / CELL - .5;
  const col = Math.floor(u), row = Math.floor(v);
  // Bilinear deposition avoids jumping a cell when a source crosses a grid line.
  for (let j = row; j <= row + 1; j++) for (let i = col; i <= col + 1; i++) {
    load[j * g.nx + i] += kg / HA * (1 - Math.abs(i - u)) * (1 - Math.abs(j - v));
  }
}

function sources(g: Grid, pits: Pit[], when: When) {
  const load = new Float32Array(g.nx * g.ny), coverage = new Float32Array(load.length);
  const radius = PIT_BUFFER_M / CELL;
  let active = 0, annual = 0;
  for (const p of pits) {
    const fraction = when === "before" ? 1 : 1 - p.retired;
    const count = p.weight * fraction, kg = p.n * fraction;
    deposit(g, load, p, kg);
    active += count;
    annual += kg;
    const u = (p.x - g.x0) / CELL - .5, v = (p.y - g.y0) / CELL - .5;
    // Expected union of active 15 m buffers. Fractional shares represent
    // probabilities at dwelling locations, not surveyed individual pits.
    for (let j = Math.ceil(v - radius); j <= v + radius; j++) {
      for (let i = Math.ceil(u - radius); i <= u + radius; i++) {
        if ((i - u) ** 2 + (j - v) ** 2 > radius * radius) continue;
        const k = j * g.nx + i;
        coverage[k] += (1 - coverage[k]) * Math.min(1, count);
      }
    }
  }
  return { load, annual, active, zone: coverage.reduce((a, b) => a + b, 0) * HA };
}

export function createSoilModel(dw: readonly Home[], site: Site, rates: Inputs, dem: Dem | null, history?: History): SoilModel | null {
  const homes = dw.map((w, i) => ({ ...w, since: history?.starts[i] ?? BASE_YEAR - AGE + 1 }))
    .filter(w => Number.isFinite(w.lon) && Math.abs(w.lat) < 86 && w.pop > 0)
    .map(w => ({ ...w, x: R * w.lon * RAD, y: R * Math.asinh(Math.tan(w.lat * RAD)) }));
  const candidates = homes.filter(w => w.kind === "ger" || w.kind === "house");
  if (!candidates.length) return null;
  const xs = candidates.map(w => w.x), ys = candidates.map(w => w.y);
  const west = Math.min(...xs), south = Math.min(...ys);
  const pad = Math.ceil(150 / CELL);
  const grid: Grid = {
    x0: west - (pad + .5) * CELL, y0: south - (pad + .5) * CELL, cell: CELL,
    nx: Math.ceil((Math.max(...xs) - west) / CELL) + 2 * pad + 1,
    ny: Math.ceil((Math.max(...ys) - south) / CELL) + 2 * pad + 1,
  };
  const { nx, ny, x0, y0 } = grid;
  const elevation = terrain(grid, dem);
  const percent = (v: number) => Math.max(0, Math.min(100, v)) / 100;
  // Unknown survey inputs use an explicit illustrative one-pit-per-home scenario.
  const share = percent(rates.pitShare ?? 100), shared = Math.max(1, rates.homesPerPit ?? 1);
  const cleanup = percent(rates.cleanupShare ?? 0), sewer = percent(rates.sewerShare);
  const pits: Pit[] = share === 0 ? [] : candidates.map(({ x, y, pop, gone, since }) => {
    const i = Math.floor((y - y0) / CELL) * nx + Math.floor((x - x0) / CELL);
    const gx = elevation ? (elevation[i - 1] - elevation[i + 1]) / (2 * CELL) : 0;
    const gy = elevation ? (elevation[i - nx] - elevation[i + nx]) / (2 * CELL) : 0;
    const slope = elevation && Number.isFinite(elevation[i] + gx + gy) ? Math.hypot(gx, gy) : 0;
    return {
      x, y, pop, since, slope, ux: slope ? gx / slope : 0, uy: slope ? gy / slope : 0,
      n: pop * share * Math.max(0, rates.nitrogen) * RETAIN,
      weight: pop / params.pop.hhSize * share / shared, retired: gone?.[site] ? sewer : 0,
    };
  });
  const before = sources(grid, pits, "before"), after = sources(grid, pits, "after");
  const active = { before: before.active, after: after.active };
  const integrated = (years: number) => (1 - Math.exp(-LOSS * years)) / LOSS;
  // Calendar snapshots include the year of entry. Legacy inventory and all annual
  // totals use the same retention and decay as the raster, including pre-2006 loads.
  function inventory(year: number, cleaning = 0) {
    let kg = 0;
    for (const p of pits) if (p.since <= year)
      kg += p.n * (1 - cleaning * p.retired) * integrated(year - p.since + 1);
    return kg / 1000;
  }
  const timeline = history ? Array.from({ length: SOIL_YEARS + 1 }, (_, i) => inventory(FIRST_YEAR + i)) : [];
  function curve(initial: number, annual: number) {
    return Array.from({ length: SOIL_YEARS + 1 }, (_, y) =>
      initial * Math.exp(-LOSS * y) + annual * integrated(y) / 1000);
  }
  const curves = {
    before: curve(inventory(BASE_YEAR), before.annual),
    after: curve(inventory(BASE_YEAR, cleanup), after.annual),
  };
  const advance = transport(grid, elevation);
  const snapshots = new Map<number, Past>();
  // Always deposit in the same order, including when rebuilding a cached year's
  // load. Float32 additions at overlapping cells depend on that order.
  const chronological = [...pits].sort((a, b) => a.since - b.since);
  const first = Math.min(FIRST_YEAR, chronological[0]?.since ?? FIRST_YEAR);
  // Add each cohort only once. Keep the same grid for all frames. With cleanup,
  // replay just the retained fraction of each source's historical load, so that
  // neighbouring sources sharing a cell keep their own inventory.
  function reconstruct(year: number, cleaning = 0) {
    let from = first - 1, state: Float32Array | null = null;
    if (!cleaning) for (const [t, past] of snapshots) {
      if (t <= year && t > from) { state = past.field.values; from = t; }
    }
    const load = new Float32Array(nx * ny);
    let next = 0;
    for (let t = from + 1; t <= year; t++) {
      while (next < chronological.length && chronological[next].since <= t) {
        const p = chronological[next++];
        deposit(grid, load, p, p.n * (1 - cleaning * p.retired));
      }
      state = advance(state, load, 1);
    }
    return state!;
  }

  function summarize(values: Float32Array, zone: number, tonnes: number, calendarYear = BASE_YEAR): Field {
    let over = 0, max = 0, pop = 0;
    for (const v of values) {
      if (v >= SOIL_LIMIT) over++;
      if (v > max) max = v;
    }
    for (const home of homes) {
      if (home.since > calendarYear) continue;
      const col = Math.floor((home.x - x0) / CELL), row = Math.floor((home.y - y0) / CELL);
      if (col >= 0 && col < nx && row >= 0 && row < ny && values[row * nx + col] >= SOIL_LIMIT) pop += home.pop;
    }
    return { g: grid, values, max, over: over * HA, zone, tonnes, homes: pop / params.pop.hhSize, pop };
  }

  function past(year: number) {
    if (!history || !Number.isInteger(year) || year < FIRST_YEAR || year > BASE_YEAR) return null;
    const hit = snapshots.get(year);
    if (hit) return hit;
    const selected = pits.filter(p => p.since <= year);
    const source = year === BASE_YEAR ? before : sources(grid, selected, "before");
    const field = summarize(reconstruct(year), source.zone, timeline[year - FIRST_YEAR], year);
    const households = homes.reduce((sum, h) => sum + (h.since <= year ? h.pop : 0), 0) / params.pop.hhSize;
    const snapshot = { field, households, pits: selected, active: source.active, history: history.hidden(year) };
    // Retain checkpoints and the current year for sequential playback and seeking.
    for (const t of snapshots.keys()) if (t !== FIRST_YEAR && t !== BASE_YEAR && t % 5) snapshots.delete(t);
    snapshots.set(year, snapshot);
    return snapshot;
  }

  const cache = { before: new Map<number, Field>(), after: new Map<number, Field>() };
  function field(when: When, year: number): Field {
    const y = Number.isFinite(year) ? Math.max(0, Math.min(SOIL_YEARS, Math.round(year))) : 0;
    const saved = cache[when], source = when === "before" ? before : after;
    const hit = saved.get(y);
    if (hit) return hit;
    let values: Float32Array;
    if (y === 0) {
      if (when === "before") values = past(BASE_YEAR)?.field.values ?? advance(null, before.load, AGE);
      else if (!cleanup || active.before === active.after) values = field("before", 0).values;
      else values = reconstruct(BASE_YEAR, cleanup);
    } else {
      let start = 0;
      for (const t of saved.keys()) if (t < y && t > start) start = t;
      values = advance(field(when, start).values, source.load, y - start);
    }
    // For forecasts, the same 2026 receptors are used on both sides.
    const result = summarize(values, source.zone, curves[when][y]);
    for (const t of saved.keys()) if (t % 5 !== 0) saved.delete(t);
    saved.set(y, result);
    return result;
  }
  return { grid, pits, active, curves, timeline, field, elevation, past };
}
