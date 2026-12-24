// Агаарын бохирдлын симуляцийн төлөв: самбар (AirPanel) ба газрын зургийн давхарга хуваалцана.
import { useSyncExternalStore } from "react";
import type { Wind, WindDem } from "./windField";

export type AirSeason = "winter" | "autumn" | "spring";
export type AirState = { on: boolean; when: "before" | "after"; season: AirSeason; hour: number; playing: boolean; speed: number; display: "smoke" | "pm" | "calm"; whiteBuildings: boolean };
let state: AirState = { on: false, when: "before", season: "winter", hour: 19, playing: false, speed: 1, display: "smoke", whiteBuildings: false };
const subs = new Set<() => void>();
export const setAir = (p: Partial<AirState>) => { state = { ...state, ...p }; subs.forEach(f => f()); };
export const useAir = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

// PM2.5 мкг/м³: 15 ДЭМБ (24 цаг), 50 MNS 4585:2016 (24 цаг). Тасралтгүй цэнхэр → шар → улаан, лог масштаб
export const AIR_BANDS: [number, string][] = [[5, "#253f97"], [15, "#3f7fc8"], [30, "#9fd0ea"], [50, "#f6f1bd"], [100, "#f7a34b"], [200, "#d7301f"], [400, "#7f0000"]];
export const getAir = () => state;

// Both comparison views share one clock and weather, independently of the PM calculation.
export type WindFlow = {
  wind: Wind; dem: WindDem | null; height: number; start: number; pausedAt: number | null;
};
let flow: WindFlow | null = null;
const windListeners = new Set<() => void>();
export function publishWind(next: WindFlow | null) {
  flow = next;
  windListeners.forEach(notify => notify());
}
export const useWindFlow = () => useSyncExternalStore(
  f => { windListeners.add(f); return () => { windListeners.delete(f); }; }, () => flow, () => null);
export const HOUSE_STOVE = "#c98552";   // яндантай (зуухтай) байшингийн өнгө
