"use client";
// Талбай сонголт = тохиромжтой байршил. «Тохиромж» хэсгийн загварыг (lib/suit) АНХДАГЧ жин, тооцооны бороогоор
// (params.json → suit) бодож, нэр дэвшигч хэсгүүдийн дотор л будсан raster-ийг газрын зурагт өгнө.
// Хэсгийн оноо, ээлж нь 04_indicators.py-д яг ижил тооцоогоор гарсан (units.site, phase).
import { useEffect, useState } from "react";
import { DEFAULT_W, MODELS, SITE_T, combine, floodDepth, loadPresets, loadSuit, paint, scoreGrid, suitExtent, unitMeans, type ModelId, type Scores } from "./suit";

export type SiteSuit = {
  canvas: HTMLCanvasElement; ext: number[];
  /** хэсэг (blk) → шалгуур бүрийн дундаж оноо, 0–100 */
  crit: Map<number, Partial<Record<ModelId, number>>>;
  /** вэб дээр бодсон хэсгийн дундаж (units.site-тай тулгах) */
  mean: Map<number, number>;
  rain: string | null;
};
export function useSiteSuit(cand: number[]): { site: SiteSuit | null; err: string } {
  const [site, setSite] = useState<SiteSuit | null>(null);
  const [err, setErr] = useState("");
  const key = cand.join(",");
  useEffect(() => {
    if (!key) return;
    let dead = false;
    (async () => {
      const [d, presets] = await Promise.all([loadSuit(), loadPresets()]);
      const p = presets.find((x) => x.T === SITE_T) ?? null;
      const flood = p ? await floodDepth(p, d).catch(() => null) : null;
      const full = { ...d, raw: { ...d.raw, flood: flood?.depth } };
      const scores: Scores = {};
      for (const m of MODELS) { const r = full.raw[m.id]; if (r) scores[m.id] = scoreGrid(m, r, full.mask); }
      const final = combine(scores, DEFAULT_W, full), keep = new Set(key.split(",").map(Number));
      const shown = new Float32Array(final.length).fill(NaN);
      for (let k = 0; k < final.length; k++) if (keep.has(d.units[k])) shown[k] = final[k];
      const crit = new Map<number, Partial<Record<ModelId, number>>>();
      for (const m of MODELS) { const s = scores[m.id]; if (!s) continue; for (const [u, v] of unitMeans(s, d.units)) { let c = crit.get(u); if (!c) crit.set(u, (c = {})); c[m.id] = v; } }
      if (!dead) setSite({ canvas: paint(shown, d.m), ext: suitExtent(d.m), crit, mean: unitMeans(final, d.units), rain: p?.name ?? null });
    })().catch((e) => !dead && setErr(String(e?.message ?? e)));
    return () => { dead = true; };
  }, [key]);
  return { site, err };
}
