"use client";
// Preview reuses the live DSM weights and rainfall. Phase assignment remains fixed.
import { loadLand } from "./landBudget";
import { useSuitState } from "./suitStore";
import { useEffect, useState } from "react";
import { MODELS, combine, floodDepth, loadPresets, loadSuit, paint, scoreGrid, suitExtent, unitMeans, type ModelId, type Scores } from "./suit";

export type SiteSuit = {
  land?: Uint8Array; units: Uint16Array; final: Float32Array; shown: Float32Array; slope?: Float32Array; depth?: Float32Array; meta: import("./suit").SuitMeta; canvas: HTMLCanvasElement; ext: number[];
  /** хэсэг (blk) → шалгуур бүрийн дундаж оноо, 0–100 */
  crit: Map<number, Partial<Record<ModelId, number>>>;
  /** вэб дээр бодсон хэсгийн дундаж (units.site-тай тулгах) */
  mean: Map<number, number>;
  rain: string | null;
};
export function useSiteSuit(cand: number[], withLand = false): { site: SiteSuit | null; err: string } {
  const [site, setSite] = useState<SiteSuit | null>(null);
  const [err, setErr] = useState("");
  const key = cand.join(",");
  const [{ W, T }] = useSuitState();
  useEffect(() => {
    setSite(null); setErr("");
    if (!key) return;
    let dead = false;
    (async () => {
      const [d, presets, land] = await Promise.all([loadSuit(), loadPresets(), withLand ? loadLand() : undefined]);
      if (land && land.length !== d.mask.length) throw new Error("Талбарын тор тохирохгүй байна");
      const p = presets.find((x) => x.T === T) ?? null;
      if (!p) throw new Error("Борооны өгөгдөл алга");
      const flood = await floodDepth(p, d);
      const full = { ...d, raw: { ...d.raw, flood: flood?.depth } };
      const scores: Scores = {};
      for (const m of MODELS) { const r = full.raw[m.id]; if (r) scores[m.id] = scoreGrid(m, r, full.mask); }
      const final = combine(scores, W, full), keep = new Set(key.split(",").map(Number));
      const shown = new Float32Array(final.length).fill(NaN);
      for (let k = 0; k < final.length; k++) if (keep.has(d.units[k])) shown[k] = final[k];
      const crit = new Map<number, Partial<Record<ModelId, number>>>();
      for (const m of MODELS) { const s = scores[m.id]; if (!s) continue; for (const [u, v] of unitMeans(s, d.units)) { let c = crit.get(u); if (!c) crit.set(u, (c = {})); c[m.id] = v; } }
      if (!dead) setSite({ land, units: d.units, meta: d.m, final, shown, slope: d.raw.slope, depth: flood.depth, canvas: paint(shown, d.m), ext: suitExtent(d.m), crit, mean: unitMeans(final, d.units), rain: p?.name ?? null });
    })().catch((e) => !dead && setErr(String(e?.message ?? e)));
    return () => { dead = true; };
  }, [key, W, T, withLand]);
  return { site, err };
}
