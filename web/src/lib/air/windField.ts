import { downwind, windAtHeight, type PlumeCase } from "./dispersion";

export type Wind = Pick<PlumeCase, "u10" | "sector" | "cls">;
/** North-first EPSG:3857 cells. Origin is the upper-left corner, heights in metres. */
export type { Dem as WindDem } from "../projectDem";
import type { Dem as WindDem } from "../projectDem";

/** Undisturbed speed at height above ground. Calm winds remain calm. */
export function referenceSpeed(wind: Pick<Wind, "u10" | "cls">, height: number) {
  return windAtHeight(Math.max(0, wind.u10), height, wind.cls);
}

// Cache terrain only. The same data serve both maps, all hours and all heights.
const terrainCache = new WeakMap<WindDem, ReturnType<typeof terrain>>();

function terrain(dem: WindDem) {
  const { w, h, res, x0, y1, z } = dem;
  if (!(res > 0) || w < 5 || h < 5 || z.length !== w * h) return null;
  const metres = res / Math.cosh((y1 - res * h / 2) / 6378137);
  // Average roughly 20 m patches, preserving the orientation of the source grid.
  const stride = Math.max(1, Math.round(20 / metres));
  const nx = Math.floor(w / stride), ny = Math.floor(h / stride);
  if (nx < 5 || ny < 5) return null;
  const mean = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    let sum = 0;
    for (let r = 0; r < stride; r++) {
      const start = (j * stride + r) * w + i * stride;
      for (let k = start; k < start + stride; k++) {
        const value = z[k];
        sum += value > -500 && value < 9000 ? value : NaN;
      }
    }
    mean[j * nx + i] = sum / (stride * stride);
  }

  const east = new Float32Array(mean.length), north = new Float32Array(mean.length);
  const ridge = new Float32Array(mean.length);
  const span = 2 * stride * metres;
  for (let j = 2; j < ny - 2; j++) for (let i = 2; i < nx - 2; i++) {
    const k = j * nx + i;
    const e = mean[k + 2], w = mean[k - 2], n = mean[k - 2 * nx], s = mean[k + 2 * nx];
    if (!Number.isFinite(mean[k] + e + w + n + s)) continue;
    east[k] = (e - w) / (2 * span);
    north[k] = (n - s) / (2 * span);
    ridge[k] = (mean[k] - (e + w + n + s) / 4) / span;
  }
  return { east, north, ridge, x0, y1, nx, ny, step: res * stride };
}

/** Horizontal illustration, sampled in EPSG:3857, returning east/north m/s.
 * Bounded slope steering and shelter coefficients are visual assumptions.
 * These vectors are independent of the pollution calculation. */
export function createWindField(wind: Wind, height: number, dem?: WindDem | null) {
  const speed = referenceSpeed(wind, height);
  const [dx, dy] = downwind(wind.sector);
  const base = { u: speed * dx, v: speed * dy };
  if (!dem || !speed) return () => base;
  if (!terrainCache.has(dem)) terrainCache.set(dem, terrain(dem));
  const t = terrainCache.get(dem);
  if (!t) return () => base;
  const { x0, y1, step, nx, ny, east, north, ridge } = t;
  const influence = Math.exp(-Math.max(0, height - 10) / 60);
  return (x: number, y: number) => {
    const c = (x - x0) / step - .5, r = (y1 - y) / step - .5;
    if (!(c >= 1 && c < nx - 2 && r >= 1 && r < ny - 2)) return base;
    const i = Math.floor(c), j = Math.floor(r), k = j * nx + i;
    const a = c - i, b = r - j;
    // Border and missing samples have zero correction. Interpolate into them.
    const sample = (v: Float32Array) =>
      (v[k] * (1 - a) + v[k + 1] * a) * (1 - b) +
      (v[k + nx] * (1 - a) + v[k + nx + 1] * a) * b;
    const gx = sample(east), gy = sample(north);
    const along = dx * gx + dy * gy, across = dx * gy - dy * gx;
    // Deflect around uphill terrain, accelerate over crests and shelter lee slopes.
    const turn = -.38 * influence * Math.tanh(8 * across) * (.65 + .35 * Math.tanh(10 * along));
    const local = speed * (1 + .35 * influence * Math.tanh(12 * sample(ridge) + 5 * Math.min(0, along)));
    const forward = local / Math.sqrt(1 + turn * turn);
    return { u: forward * (dx - turn * dy), v: forward * (dy + turn * dx) };
  };
}
