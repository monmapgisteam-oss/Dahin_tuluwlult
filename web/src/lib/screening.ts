import { BLD_USE, SCORE_LEVELS, type StructureGroup } from "./config";
import type { Unit } from "./model";
import { EXCL_FLOOD, EXCL_SLOPE, OK_MIN, levelIdx } from "./suit";

// Нүүлгэлтийн өнгө — давхраар (analysis/15_screening.py → fl / газрын зургийн clr талбар)
export const STATES = [
  { l: "Чөлөөлөх боломжтой", c: "#36b38a", d: "Гэр, 1–2 давхар байшин, туслах барилга" },
  { l: "Нягтлах · үйлчилгээ, үйлдвэр", c: "#e6b647", d: "Үйлчилгээ, үйлдвэр, ангилалгүй нам барилга — нарийвчлан нягтална" },
  { l: "Чөлөөлөх боломжгүй", c: "#d85656", d: "3+ давхар, орон сууц, сургууль, эрүүл мэндийн байгууллага, төрийн, 600 м²-аас том үйлчилгээ" },
];
export type AssetKey = "b" | "g" | "p";
export type Asset = {
  k: AssetKey; id: number; blk: number; kind: string; c1: number; c2: number;
  pid?: number | null; why?: string; area?: number; floors?: number; src?: string;
  status?: string; right?: string; fl?: number; charge?: number; cells?: number[]; net?: number[]; scale?: number;
};
export type Inventory = { assets: Asset[]; keepDid: number[]; cells: number };
export type Focus = { k: AssetKey; id: number } | null;
export type SuitFilter = { block?: number; level: number; kind: "land" | "g" | "b" | "house"; ids: number[] } | null;
export type Screen = { cap: 1 | 2; status: number | null; planOnly: boolean; lot: string | null };
export const INIT_SCREEN: Screen = { cap: 1, status: null, planOnly: false, lot: null };
/** Нүүлгэх · газрын эрх, талбарын төлөвөөр газрын зургийг шүүх: "right:o|p", "status:v|c|o" */
export function lotMatch(a: Asset, key: string) {
  const [kind, v] = key.split(":");
  if (kind === "right") return v === "o" ? a.right === "өмчлөх" : a.right === "эзэмших" || a.right === "ашиглах";
  const cancel = a.status === "Цуцлагдсан" || a.status === "Хугацаа дууссан";
  return v === "v" ? a.status === "Хүчинтэй" : v === "c" ? cancel : a.status !== "Хүчинтэй" && !cancel;
}
export const stateOf = (a: Asset, cap: 1 | 2) => cap === 1 ? a.c1 : a.c2;
/** Нүүлгэлтийн өнгө: 0 ногоон, 1 шар, 2 улаан */
export const clearOf = (a: Asset) => a.fl ?? a.c2;

// Count physical structures, including retained buildings, once per inventory record.
export function countStructures(assets: Asset[], rows: Pick<Unit, "blk">[]) {
  const blocks = new Set(rows.map(r => r.blk));
  const counts: Record<StructureGroup, number> = { ger: 0, house: 0, apt: 0, service: 0, industrial: 0, aux: 0 };
  for (const asset of assets) {
    if (!blocks.has(asset.blk)) continue;
    if (asset.k === "g") counts.ger++;
    if (asset.k === "b") counts[BLD_USE[asset.kind]?.group ?? "aux"]++;
  }
  return counts;
}

export function withRelocation(units: Unit[], assets: Asset[], skip = (a: Asset) => a.c2 === 2 || a.fl === 2): Unit[] {
  // The existing plan and its traffic model cover ger blocks. Only low dwellings
  // that are actually removed contribute to households, rent and demolition.
  const groups = new Map<number, Asset[]>();
  for (const asset of assets) {
    // чөлөөлөх боломжгүй (улаан) барилга, талбар нүүлгэлт, зардалд орохгүй — ийм барилгатай талбар, наалдсан хэсэг ч мөн адил
    if (skip(asset)) continue;
    const group = groups.get(asset.blk) ?? [];
    group.push(asset); groups.set(asset.blk, group);
  }
  return units.map(u => {
    const a = groups.get(u.blk) ?? [];
    const lots = a.filter(x => x.k === "p" && (x.charge ?? 0) > 0);
    const dwellings = a.filter(x => x.k === "g" || x.kind === "house");
    const sumArea = (kind: string) => a.reduce((s, x) => s + (x.k === "b" && x.kind === kind ? x.area! : 0), 0);
    const land = lots.reduce((s, x) => s + x.charge!, 0);
    // 2 давхар байшинтай талбарыг нураана — газрын нэмэгдэл олговортой
    const lots2f = new Set(a.filter(x => x.k === "b" && x.kind === "house" && (x.floors ?? 1) >= 2).map(x => x.pid));
    const land2f = lots.reduce((s, x) => s + (lots2f.has(x.id) ? x.charge! : 0), 0);
    const own = lots.reduce((s, x) => s + (x.right === "өмчлөх" ? x.charge! : 0), 0);
    return { ...u, n_parcel: lots.length, n_valid: lots.filter(x => x.status === "Хүчинтэй").length,
      n_cancel: lots.filter(x => x.status === "Цуцлагдсан" || x.status === "Хугацаа дууссан").length,
      land_m2: land, land_own: own, land_poss: land - own, n_house: dwellings.filter(x => x.kind === "house").length,
      n_ger: dwellings.filter(x => x.k === "g").length, hh_low: dwellings.length,
      untitled_hh: dwellings.filter(x => x.pid == null).length, house_m2: sumArea("house"), aux_m2: sumArea("aux"), land_2f: land2f,
      n_house2: dwellings.filter(x => x.kind === "house" && (x.floors ?? 1) >= 2).length };
  });
}

export function assess(assets: Asset[], score: Float32Array, slope?: Float32Array, flood?: Float32Array) {
  const levels = SCORE_LEVELS.map(() => ({ g: [] as number[], house: [] as number[], b: [] as number[] }));
  const items = new Map<string, { score: number; depth: number | null; excluded: number }>();
  let conflict = 0;
  for (const a of assets) {
    if (!a.cells || a.k === "p") continue;
    let num = 0, den = 0, excluded = 0, depth = 0;
    for (let k = 0; k < a.cells.length; k += 2) {
      const cell = a.cells[k], area = a.cells[k + 1];
      if (!Number.isFinite(score[cell])) continue;
      num += area * score[cell]; den += area;
      if (flood) depth = Math.max(depth, flood[cell]);
      if ((slope && slope[cell] > EXCL_SLOPE) || (flood && flood[cell] >= EXCL_FLOOD)) excluded += area;
    }
    if (!den) continue;
    const avg = num / den, level = levels[levelIdx(avg)];
    level[a.k].push(a.id);
    if (a.kind === "house") level.house.push(a.id);
    if (a.k === "b" && avg * 100 >= OK_MIN && excluded > 0) conflict++;
    items.set(a.k + a.id, { score: avg * 100, depth: flood ? depth : null, excluded: excluded / den * 100 });
  }
  return { levels, items, conflict };
}

export function suitableHa(assets: Asset[], cap: 1 | 2, score: Float32Array) {
  let area = 0;
  for (const a of assets) {
    if (!a.net || stateOf(a, cap) !== 0) continue;
    for (let i = 0; i < a.net.length; i += 2) {
      if (score[a.net[i]] * 100 >= OK_MIN) area += a.net[i+1] * a.scale!;
    }
  }
  return area / 10000;
}
