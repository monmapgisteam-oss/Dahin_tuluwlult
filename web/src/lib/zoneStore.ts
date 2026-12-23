// Одоогийн байдлыг юугаар үнэлж харуулах: нэгж талбар (шинжилгээний хэсэг) эсвэл 2040 ерөнхий төлөвлөгөөний бүс.
import { useSyncExternalStore } from "react";

export type CurrentBy = "parcel" | "zone";
let by: CurrentBy = "parcel";
const subs = new Set<() => void>();
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const setCurrentBy = (v: CurrentBy) => { by = v; subs.forEach((f) => f()); };
export const useCurrentBy = () => [useSyncExternalStore(sub, () => by, () => "parcel" as CurrentBy), setCurrentBy] as const;

/** 2040 бүсийн үнэлгээ (analysis/22_zones2040.py → /data/zones2040.geojson) */
export type Zone = { zid: number; code: string; name: string; area_ha: number; T_FAR: number; T_BCR: number; Pop_dens: number; T_store: number;
  far: number; bcr: number; dens: number; maxfl: number; nb: number; gers: number; ntype: string | null; score: number | null;
  s_urban: number | null; s_logistic: number | null; s_social: number | null; s_hazard: number | null;
  [k: `i_${string}` | `sc_${string}`]: number | null };
/** Газрын зураг ба самбар нэг файлыг уншина; кэшээс хуучин хувилбар авахгүй. */
export const ZONES_URL = "/data/zones2040.geojson?v=3";
let zones: Zone[] | null = null, loading: Promise<void> | null = null;
const zsubs = new Set<() => void>();
export function useZones() {
  if (!zones && !loading && typeof window !== "undefined")
    loading = fetch(ZONES_URL, { cache: "no-store" }).then((r) => r.json()).then((j: { features: { properties: Zone }[] }) => {
      zones = j.features.map((f) => f.properties); zsubs.forEach((f) => f());
    });
  return useSyncExternalStore((f) => { zsubs.add(f); return () => { zsubs.delete(f); }; }, () => zones, () => null);
}

/** Сонгосон бүс — газрын зураг ба самбар хоёр хуваалцана. from: хаанаас сонгосон («map» бол самбар гүйлгэнэ, «panel» бол зураг ойртуулна). */
let sel: { zid: number; from: "map" | "panel" } | null = null;
const ssubs = new Set<() => void>();
export const setZoneSel = (v: typeof sel) => { sel = v; ssubs.forEach((f) => f()); };
export const useZoneSel = () => [useSyncExternalStore((f) => { ssubs.add(f); return () => { ssubs.delete(f); }; }, () => sel, () => null), setZoneSel] as const;
