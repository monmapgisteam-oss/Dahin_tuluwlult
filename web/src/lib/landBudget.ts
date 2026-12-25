import { P } from "./config";
import { OK_MIN } from "./suit";

export const LAND_LABELS = ["Боломжит талбар", "Нягтлах талбар", "Бусад газар", "Барилгажаагүй газар"] as const;
export type LandGroup = 0 | 1 | 2 | 3;
export type LandBudget = { groups: number[]; cells: Uint8Array; potential: number };

let pending: Promise<Uint8Array> | undefined;
export function loadLand() {
  return pending ??= fetch("/suit/land.u8").then(async res => {
    if (!res.ok) throw new Error("Талбарын хязгаарлалт ачаалж чадсангүй");
    return new Uint8Array(await res.arrayBuffer());
  }).catch(e=>{pending=undefined;throw e});
}

// One class per cell. 0 is outside the usable area, 1–4 map to LAND_LABELS.
// Only legitimately screened parcels enter the candidate total. Vacant land
// and unmapped claims require separate checks.
export function landBudget(land: Uint8Array, scores: Float32Array, slope: Float32Array, cap: 1|2, cellGround: number): LandBudget {
  if (land.length !== scores.length || slope.length !== scores.length) throw new Error("Торын хэмжээ зөрүүтэй");
  const cells = new Uint8Array(land.length), counts = LAND_LABELS.map(()=>0);
  for (let i=0; i<land.length; i++) {
    const code = land[i];
    if (!code || !(slope[i] < P.scenario.slopeNoBuild) || !(scores[i]*100 >= OK_MIN)) continue;
    const group: LandGroup = code === 5 ? 3 : code === 4 ? 2 : code <= cap ? 0 : 1;
    cells[i] = group + 1;
    counts[group]++;
  }
  const groups = counts.map(n => n * cellGround ** 2 / 10000);
  return { cells, groups, potential: groups[0] + groups[1] };
}
