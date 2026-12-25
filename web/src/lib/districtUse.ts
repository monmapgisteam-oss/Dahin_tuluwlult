// Бүсчилсэн төлөвлөлтийг уншигдахуйц болгоно: бүс бүрт юу хийхийг ҮР ДҮНГЭЭС нь гаргаж, зургийн шошгыг давхцуулахгүй байрлуулна.
import type { District } from "./districtStore";

export type Use = "home" | "work" | "green" | "keep";
export const USE: Record<Use, { label: string; color: string }> = {
  home: { label: "Шинэ сууц нэмэх бүс", color: "#2f6fb8" },
  work: { label: "Үйлчилгээ, ажлын байр нэмэх бүс", color: "#7d55b8" },
  green: { label: "Ногоон болгох бүс", color: "#2f8a5f" },
  keep: { label: "Хэвээр үлдэх бүс", color: "#66758a" },
};
type Zone = Pick<District, "no" | "name" | "type" | "result" | "kept">;
/** Төлөвлөсөн зориулалтаар биш, гарсан үр дүнгээр ангилна: барилга ороогүй бүсийг «сууц» гэж харуулахгүй */
export const useOf = ({ type, result }: Pick<Zone, "type" | "result">): Use | null => !result ? null : result.hh > 0 ? "home" : result.bld > 0 ? "work" : ["green", "slope", "social"].includes(type) ? "green" : "keep";
export const shortOf = (z: Zone) => {
  const u = useOf(z), r = z.result;
  return !u || !r ? "—" : u === "home" ? `${r.hh} айл` : u === "work" ? `Үйлчилгээ · ${r.bld}` : u === "green" ? "Ногоон" : "Хэвээр";
};
export const keptOf = (z: Pick<Zone, "kept">) => Object.values(z.kept).reduce((a, b) => a + b, 0);
export function sentenceOf(z: Zone) {
  const u = useOf(z), r = z.result, kept = keptOf(z);
  if (!u || !r) return "";
  const parts = [r.hh && `${r.hh} айлын сууц`, r.work && `үйлчилгээ, ажлын байрны ${r.work} барилга`, r.school && "сургууль", r.kinder && "цэцэрлэг"].filter(Boolean).join(", ");
  const stay = kept ? ` Одоогийн ${kept} барилга үлдэнэ.` : "";
  return parts ? `Шинээр ${parts} барина.${stay}` : `Шинэ барилга төлөвлөөгүй.${u === "green" ? " Чөлөөлөх газрыг ногоон болгоно." : ""}${stay}`;
}

type Pt = [number, number];
export const inside = ([x, y]: Pt, g: District["geometry"]) => {
  const polys: Pt[][][] = g.type === "MultiPolygon" ? g.coordinates : [g.coordinates];
  return polys.some((rings) => rings.reduce((odd, ring) => ring.reduce((o, [x1, y1], i) => { const [x2, y2] = ring[(i + 1) % ring.length]; return (y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !o : o; }, odd), false));
};

export type Tag = { at: Pt; /** урт хувилбараас богино руу */ texts: string[]; size: number; rank: number; within?: District["geometry"]; must?: boolean };
export type Placed = { at: Pt; text: string; tag: Tag };
const LAT = Math.cos((47.93 * Math.PI) / 180) * 111320, LON = 110574;
/** Шошгыг эрэмбээр нь тавина: бусад шошготой давхцахгүй, шинэ барилгыг аль болох халхлахгүй байрлал сонгоно. Багтахгүй бол богино бичвэр, эцэст нь алгасна. */
export function placeTags(tags: Tag[], avoid: Pt[], scale: number): Placed[] {
  const m = (scale * 0.0254) / 96, px = ([x, y]: Pt): Pt => [(x * LAT) / m, (-y * LON) / m], back = ([x, y]: Pt): Pt => [(x * m) / LAT, (-y * m) / LON];
  const taken: [number, number, number, number][] = [], out: Placed[] = [], block = avoid.map(px);
  const offsets = [0, -26, 26, -52, 52, -80, 80].flatMap((dy) => [0, -40, 40, -85, 85].map((dx): Pt => [dx, dy])).sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  for (const tag of [...tags].sort((a, b) => b.rank - a.rank)) {
    const [cx, cy] = px(tag.at);
    let done = false;
    for (const text of tag.texts) {
      const lines = text.split("\n"), w = Math.max(...lines.map((l) => l.length)) * tag.size * .62 / 2 + 7, h = lines.length * tag.size * .82 + 4;
      let best: { at: Pt; cost: number } | null = null;
      for (const [dx, dy] of tag.within ? offsets : offsets.slice(0, 1)) {
        const x = cx + dx, y = cy + dy, at = back([x, y]);
        if (tag.within && (dx || dy) && !inside(at, tag.within)) continue;
        if (taken.some(([a, b, c, d]) => Math.abs(a - x) < c + w && Math.abs(b - y) < d + h)) continue;
        const cost = block.filter(([a, b]) => Math.abs(a - x) < w + 5 && Math.abs(b - y) < h + 5).length * 30 + Math.hypot(dx, dy);
        if (!best || cost < best.cost) best = { at, cost };
      }
      if (!best) continue;
      const [x, y] = px(best.at); taken.push([x, y, w, h]); out.push({ at: best.at, text, tag }); done = true; break;
    }
    if (!done && tag.must) out.push({ at: tag.at, text: tag.texts.at(-1)!, tag });
  }
  return out;
}
