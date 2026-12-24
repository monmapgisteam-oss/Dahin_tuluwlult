import type { Grid, PointSource } from "./dispersion";
import type { When } from "./fields";
import { unitNameAt, type UnitArea } from "../polygons";

export type CalmScene = {
  calm: true;
  grid: Grid;
  hotspot?: { x: number; y: number; unit?: string };
  field: { values: Float32Array; max: number; peak: number | null; highHa: number };
};

// Relative accumulation in still air. The hourly weights and Gaussian widths
// are illustrative. Older smoke contributes less and spreads over a wider area.
const LAYERS = [
  { weight: .6, sigma: 40 },
  { weight: .3, sigma: 70 },
  { weight: .1, sigma: 100 },
];
export const CALM_HIGH = 60;
export const CALM_COLORS = ["#ffe093", "#ffb236", "#ff782d", "#ed3730", "#bf1045", "#700f3d"];

function footprints(grid: Grid, sources: PointSource[]) {
  const { nx, ny, cell, x0, y0 } = grid;
  return LAYERS.map(({ weight, sigma }) => {
    const density = new Float32Array(nx * ny);
    const radius = Math.ceil(4 * sigma / cell);
    const spread = 2 * sigma ** 2;
    for (const s of sources) {
      if (!(s.q > 0)) continue;
      const col = Math.floor((s.x - x0) / cell), row = Math.floor((s.y - y0) / cell);
      const strength = s.q * weight / (2 * Math.PI * sigma ** 2);
      for (let y = Math.max(0, row - radius); y <= Math.min(ny - 1, row + radius); y++) {
        const dy = y0 + (y + .5) * cell - s.y;
        for (let x = Math.max(0, col - radius); x <= Math.min(nx - 1, col + radius); x++) {
          const dx = x0 + (x + .5) * cell - s.x;
          const r2 = dx * dx + dy * dy;
          if (r2 <= 16 * sigma ** 2) density[y * nx + x] += strength * Math.exp(-r2 / spread);
        }
      }
    }
    return density;
  });
}

/** Use the same winter reference across the entire day and both maps.
 * Do not pass still air to the directional plume equation or interpret this
 * dimensionless index as measured PM2.5 or a health threshold. */
export function createCalmModel(grid: Grid, sources: Record<When, PointSource[]>, heat: number[],
  location?: { units: UnitArea[]; mercatorScale: number }) {
  const before = footprints(grid, sources.before), after = footprints(grid, sources.after);
  const hours = heat.map((_, h) => LAYERS.map((_, age) => heat[(h + heat.length - age) % heat.length]));
  const value = (layers: Float32Array[], loads: number[], k: number) =>
    layers[0][k] * loads[0] + layers[1][k] * loads[1] + layers[2][k] * loads[2];
  const cells = grid.nx * grid.ny;
  let reference = 0;
  for (let k = 0; k < cells; k++) {
    if (!before[2][k]) continue;
    for (const loads of hours) reference = Math.max(reference, value(before, loads, k));
  }
  function scene(layers: Float32Array[], hour: number, scale: number): CalmScene {
    const values = new Float32Array(cells);
    let max = 0, peak: number | null = null, high = 0;
    if (scale > 0) for (let k = 0; k < cells; k++) {
      values[k] = Math.min(100, value(layers, hours[hour], k) * scale);
      if (values[k] > max) { max = values[k]; peak = k; }
      if (values[k] >= CALM_HIGH) high++;
    }
    let hotspot: CalmScene["hotspot"];
    if (peak != null && location) {
      const x = (grid.x0 + (peak % grid.nx + .5) * grid.cell) / location.mercatorScale;
      const y = (grid.y0 + (Math.floor(peak / grid.nx) + .5) * grid.cell) / location.mercatorScale;
      const lon = x / 6378137 * 180 / Math.PI, lat = Math.atan(Math.sinh(y / 6378137)) * 180 / Math.PI;
      hotspot = { x, y, unit: unitNameAt(location.units, lon, lat) };
    }
    return { calm: true, grid, hotspot, field: { values, max, peak, highHa: high * grid.cell ** 2 / 10000 } };
  }
  return (hour: number, seasonLoad: number) => {
    const scale = reference > 0 ? 100 * seasonLoad / reference : 0;
    return { before: scene(before, hour, scale), after: scene(after, hour, scale) };
  };
}

const colors = CALM_COLORS.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i+2), 16)));
export function paintCalm(pixels: Uint8ClampedArray, values: Float32Array, { nx, ny }: Grid) {
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const v = values[y * nx + x], p = ((ny - 1 - y) * nx + x) * 4;
    if (!(v > 0)) { pixels[p + 3] = 0; continue; }
    const level = Math.min(1, v / 100) * (colors.length - 1);
    const i = Math.min(colors.length - 2, Math.floor(level)), t = level - i;
    for (let k = 0; k < 3; k++) pixels[p + k] = colors[i][k] * (1 - t) + colors[i+1][k] * t;
    pixels[p + 3] = 219 * (1 - Math.exp(-v / 16));
  }
}
