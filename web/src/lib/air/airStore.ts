// Агаарын бохирдлын симуляцийн төлөв: самбар (AirPanel) ба газрын зургийн давхарга хуваалцана.
import { useSyncExternalStore } from "react";

export type AirSeason = "winter" | "autumn" | "spring";
export type AirState = { on: boolean; when: "before" | "after"; season: AirSeason; hour: number; playing: boolean; speed: number; display: "smoke" | "pm"; chimneys: boolean };
let state: AirState = { on: false, when: "before", season: "winter", hour: 19, playing: false, speed: 1, display: "smoke", chimneys: false };
const subs = new Set<() => void>();
export const setAir = (p: Partial<AirState>) => { state = { ...state, ...p }; subs.forEach(f => f()); };
export const useAir = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

// PM2.5 мкг/м³: 15 ДЭМБ (24 цаг), 50 MNS 4585:2016 (24 цаг). Тасралтгүй цэнхэр → шар → улаан, лог масштаб
export const AIR_BANDS: [number, string][] = [[5, "#253f97"], [15, "#3f7fc8"], [30, "#9fd0ea"], [50, "#f6f1bd"], [100, "#f7a34b"], [200, "#d7301f"], [400, "#7f0000"]];
export const getAir = () => state;
