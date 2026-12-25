// 05: төлөвлөгөөний хэсгүүдийн нэр (planning/master_zones.py). Самбарын товч, зураг хоёр нэг төлөвтэй.
import { useSyncExternalStore } from "react";
import master from "@/config/master.json";
import type { PlanId } from "./plans";

export type PlanZone = { scen: PlanId; no: number; name: string; kind: "center" | "school" | "forest" | "infill" | "home"; hh: number; ha: number; ax: number; ay: number; rings: number[][][] };
export const ZONE_COLOR: Record<PlanZone["kind"], string> = { center: "#8a3fb0", school: "#e2a11f", forest: "#4f8a45", infill: "#7a8494", home: "#2c63ab" };

let on = true;
const subs = new Set<() => void>();
export const setZoneNames = (v: boolean) => { on = v; subs.forEach(f => f()); };
export const useZoneNames = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f); }; }, () => on, () => true);

let cache: Promise<PlanZone[]> | null = null;
type Raw = { properties: Omit<PlanZone, "rings">; geometry: { type: string; coordinates: number[][][] | number[][][][] } };
export const loadPlanZones = () => (cache ??= fetch(`/data/plan_zones.geojson?v=${master.v}`).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
  .then((d: { features: Raw[] }) => d.features.map(f => ({ ...f.properties, rings: f.geometry.type === "Polygon" ? f.geometry.coordinates as number[][][] : (f.geometry.coordinates as number[][][][]).flat() })))
  .catch(e => { cache = null; throw e; }));
