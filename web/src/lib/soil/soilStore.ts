// Хөрсний бохирдлын симуляцийн төлөв: самбар (SoilPanel), газрын зургийн давхарга, тайлбар хуваалцана.
import { useSyncExternalStore } from "react";

export type SoilState = {
  period: "history" | "future";
  on: boolean; when: "before" | "after"; year: number; playing: boolean; speed: number;
  display: "soil" | "nitrogen"; sources: boolean;
};
let state: SoilState = { on: false, period: "history", when: "before", year: 0, playing: false, speed: 1, display: "soil", sources: false };
const subs = new Set<() => void>();
export const setSoil = (p: Partial<SoilState>) => { state = { ...state, ...p }; subs.forEach(f => f()); };
export const useSoil = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);
export const getSoilYear = () => state.year;

export const SOIL_YEARS = 20;
export const BASE_YEAR = 2026;
export const FIRST_YEAR = BASE_YEAR - SOIL_YEARS;
// Хуримтлагдсан азотын загварын босго, кг N/га. Хэмжилт болон эрүүл ахуйн нормыг орлохгүй.
export const SOIL_LIMIT = 170;
export const SOIL_BANDS: [number, string][] = [[50, "#f4df96"], [SOIL_LIMIT, "#f4b64e"], [500, "#ed7d35"], [1000, "#c34431"], [2000, "#912240"], [4000, "#4a1734"]];
export const SOIL_EARTH = ["#dbc093", "#caa06e", "#ad7e52", "#905d3a", "#673e29", "#39241c"];
