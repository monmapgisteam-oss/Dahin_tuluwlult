// 05: замын ангилал (planning/master_web.py · ways). Самбарын жагсаалт, зураг хоёр нэг төлөвтэй.
import { useSyncExternalStore } from "react";
import master from "@/config/master.json";
import type { PlanId } from "./plans";

export type WayKind = "main" | "local" | "lane" | "bike" | "share" | "walk" | "old";
export const WAYS: { k: WayKind; label: string; color: string; dash?: boolean }[] = [
  { k: "main", label: "Хорооллын гол гудамж", color: "#3a4656" },
  { k: "local", label: "Хорооллын гудамж", color: "#66727f" },
  { k: "lane", label: "Орох зам", color: "#98a2ad" },
  { k: "bike", label: "Дугуйн зам, тусдаа", color: "#dc4a26" },
  { k: "share", label: "Дугуй, машинтай хамт", color: "#dc4a26", dash: true },
  { k: "walk", label: "Явган зам", color: "#c08a1e" },
  { k: "old", label: "Одоогийн зам, хэвээр", color: "#b4bcc6" },
];
export const WAYS_URL = `/data/plan_ways.geojson?v=${master.v}`;

let shown: ReadonlySet<WayKind> = new Set(WAYS.map(w => w.k));
const subs = new Set<() => void>();
const set = (v: ReadonlySet<WayKind>) => { shown = v; subs.forEach(f => f()); };
export const toggleWay = (k: WayKind) => { const n = new Set(shown); if (!n.delete(k)) n.add(k); set(n); };
export const showWays = (v: boolean) => set(new Set(v ? WAYS.map(w => w.k) : []));
export const useWays = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => shown, () => shown);

/** Загвар, ангилал бүрийн урт, м */
export type WayLength = Partial<Record<PlanId, Partial<Record<WayKind, number>>>>;
let cache: Promise<WayLength> | null = null;
export const loadWayLength = () => (cache ??= fetch(WAYS_URL).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
  .then((d: { features: { properties: { scen: PlanId; k: WayKind; m: number } }[] }) => {
    const out: WayLength = {};
    for (const { properties: p } of d.features) { const s = (out[p.scen] ??= {}); s[p.k] = (s[p.k] ?? 0) + p.m; }
    return out;
  }).catch(e => { cache = null; throw e; }));
