import type { SuitData } from "../suit";

export type FloodMode = "depth" | "speed" | "arrival" | "hazard";

// Depth, speed and HR thresholds follow Booroljuut/web/lib/twin/flood.ts.
// Arrival is the solver's first wet time in minutes, grouped for this map.
export const FLOOD_BANDS: Record<FloodMode, { min: number; label: string; color: string }[]> = {
  depth: [
    { min: 0.1, label: "0.1–0.3 м", color: "#65d8f0" },
    { min: 0.3, label: "0.3–0.5 м", color: "#1eace5" },
    { min: 0.5, label: "0.5–1 м", color: "#2265ce" },
    { min: 1, label: "≥ 1 м", color: "#162e8d" },
  ],
  speed: [
    { min: 0, label: "< 0.5 м/с", color: "#81e2d0" },
    { min: 0.5, label: "0.5–1.5 м/с", color: "#2cbcb9" },
    { min: 1.5, label: "1.5–3 м/с", color: "#11839e" },
    { min: 3, label: "≥ 3 м/с", color: "#184a7b" },
  ],
  arrival: [
    { min: 0, label: "< 15 мин", color: "#482985" },
    { min: 15, label: "15–30 мин", color: "#6e51c1" },
    { min: 30, label: "30–60 мин", color: "#9387e4" },
    { min: 60, label: "≥ 60 мин", color: "#bdc6f8" },
  ],
  hazard: [
    { min: 0, label: "Бага", color: "#fad47a" },
    { min: 0.75, label: "Дунд", color: "#f19c4e" },
    { min: 1.25, label: "Өндөр", color: "#dc4f49" },
    { min: 2, label: "Онц өндөр", color: "#972953" },
  ],
};

/** Use the panel's 0.1 m footprint in every mode. A legend pick filters the image only. */
export function floodBands(
  grid: Pick<SuitData, "m" | "units" | "mask">,
  blocks: Set<number> | null,
  depth: Float32Array,
  values: Float32Array,
  mode: FloodMode,
  pick: number | null,
) {
  const { mask, units, m } = grid;
  const bands = FLOOD_BANDS[mode];
  const colors = bands.map(b => parseInt(b.color.slice(1), 16));
  const counts = bands.map(() => 0);
  const pixels = new Uint8ClampedArray(mask.length * 4);
  let min = Infinity, max = -Infinity;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || (blocks && !blocks.has(units[i]))) continue;
    if (!Number.isFinite(depth[i]) || depth[i] < 0.1) continue;
    const value = values[i];
    if (!Number.isFinite(value) || value < bands[0].min) continue;
    let band = bands.length - 1;
    while (band > 0 && value < bands[band].min) band--;
    counts[band]++;
    min = Math.min(min, value);
    max = Math.max(max, value);
    if (pick !== null && band !== pick) continue;
    const rgb = colors[band];
    pixels[i * 4] = rgb >> 16;
    pixels[i * 4 + 1] = (rgb >> 8) & 255;
    pixels[i * 4 + 2] = rgb & 255;
    pixels[i * 4 + 3] = 255;
  }
  const cellHa = m.cellGround ** 2 / 1e4;
  return {
    areas: counts.map(n => n * cellHa), pixels,
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
  };
}
