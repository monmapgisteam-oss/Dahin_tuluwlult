import { useSyncExternalStore } from "react";
import { suitExtent, type SuitMeta } from "../suit";
import { FLOOD_BANDS, type FloodMode } from "./metrics";

export const FLOOD_LABELS: Record<FloodMode, string> = {
  depth: "Усны гүн", speed: "Урсгалын хурд", arrival: "Ус хүрэх хугацаа", hazard: "Аюулын зэрэг",
};
export const FLOOD_UNITS: Record<FloodMode, string> = {
  depth: "м", speed: "м/с", arrival: "мин", hazard: "HR",
};

export function createFloodMap(m: SuitMeta, pixels: Uint8ClampedArray, values: Float32Array,
  mode: FloodMode, T: number, minute: number | null, pick: number | null) {
  const canvas = document.createElement("canvas");
  canvas.width = m.nx;
  canvas.height = m.ny;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(m.nx, m.ny);
  img.data.set(pixels);
  ctx.putImageData(img, 0, 0);
  const peak = { depth: "Усны дээд гүн", speed: "Дээд хурд", arrival: "Ус хүрэх хугацаа", hazard: "Аюулын зэрэг" };
  const title = (minute != null ? "Усны гүн · " + minute + " мин" : peak[mode]) + " · T" + T;
  const bands = FLOOD_BANDS[mode].filter((_, i) => pick == null || pick === i);
  // Both the solver crop and the ArcGIS view use Web Mercator with row zero at the north.
  function sample(x: number, y: number) {
    const i = Math.floor((x - m.x0) / m.cell), j = Math.floor((m.y1 - y) / m.cell);
    if (i < 0 || i >= m.nx || j < 0 || j >= m.ny) return null;
    const k = j * m.nx + i;
    return pixels[k * 4 + 3] ? values[k].toFixed(mode === "arrival" ? 1 : 2) + " " + FLOOD_UNITS[mode] : null;
  }
  return { canvas, ext: suitExtent(m), title, bands, sample };
}

export type FloodMap = ReturnType<typeof createFloodMap>;
// undefined = outside the analysis, null = fetching the matching storm.
let current: FloodMap | null | undefined;
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export function setFloodMap(map?: FloodMap | null) {
  current = map;
  listeners.forEach(fn => fn());
}
export function useFloodMap() {
  return useSyncExternalStore(subscribe, () => current, () => undefined);
}
