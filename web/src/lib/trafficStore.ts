// Замын хөдөлгөөний симуляцийн төлөв: самбар (Traffic.tsx), газрын зураг (MapCanvas), тайлбар гурав хуваалцана.
import { useSyncExternalStore } from "react";
import { CASES, measure, type CaseId, type Result, type Stats } from "./traffic/sim";

export type TrafficState = {
  scen: string | null;                       // "soft_3" гэх мэт — үр дүн аль хувилбарынх вэ
  results: Partial<Record<CaseId, Result>>;
  busy: CaseId | null; prog: number; err: string;
  view: CaseId; playing: boolean; speed: number;
  live: (Stats & { t: number }) | null;      // тоглуулж буй симуляцийн агшин зуурын байдал
};
let state: TrafficState = { scen: null, results: {}, busy: null, prog: 0, err: "", view: "plan", playing: false, speed: 5, live: null };
const subs = new Set<() => void>();
export const getTraffic = () => state;
export const setTraffic = (p: Partial<TrafficState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useTraffic = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getTraffic, getTraffic);

let token = 0;
let current: Result | undefined;
/** Гурван тохиолдлыг дараалан хэмжинэ (хувилбар солигдвол өмнөх тооцоог орхино). */
export async function runTraffic(scen: string) {
  const my = ++token;
  setTraffic({ scen, results: {}, err: "", live: null, playing: false });
  try {
    for (const c of CASES) {
      setTraffic({ busy: c.id, prog: 0 });
      const r = c.id === "now" && current ? current : await measure(c.id, scen, (p) => { if (my === token) setTraffic({ prog: p }); }, () => my !== token);
      if (my !== token) return;
      if (c.id === "now") current = r;
      setTraffic({ results: { ...state.results, [c.id]: r } });
    }
    setTraffic({ busy: null });
  } catch (e) { if (my === token) setTraffic({ busy: null, err: String((e as Error)?.message ?? e) }); }
}
