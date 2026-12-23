// Төлөвлөх газар ба чөлөөлөх объект: analysis/05_scenarios.py → config/planLand.json.
// «Бэлтгэл → Талбай сонгох»-ын талбай (A: сул ба чөлөөлж болох, B: + нягтлах) бүрээс одоогийн зам,
// хадгалах хорооллын хашааг хассан төлөвлөх талбай.
import land from "@/config/planLand.json";

export type Site = "A" | "B";
/** Шинжилгээний давхарга (3D, замын хөдөлгөөн, үр өгөөж) энэ талбайгаар бодогдсон. */
export const BASE_SITE: Site = "A";
type SiteLand = {
  /** га: сонгосон талбай · одоогийн зам · төлөвлөх талбай · хадгалах хорооллын хашаа, зай */
  cleared: number; roads: number; plan: number; other: number;
  /** төлөвлөх талбайгаас: барилгажих (тохиромжийн оноо ≥ okMin, хязгаарлалтгүй) · үерийн зурвас · хамгаалалтын ногоон */
  suitable: number; flood: number; protect: number;
  /** хэсэг (blk) → [төлөвлөх талбай, барилгажих талбай], га */
  byUnit: Record<string, number[]>;
  /** чөлөөлөх барилга (bid), гэр (gid), нэгж талбар (pid), нүүх сууц (dwellings.json-ийн мөрийн дугаар, 1-ээс) */
  gone: { b: number[]; g: number[]; p: number[]; d: number[] };
};
/** total: төслийн хилийн талбай, га */
export const PLAN_LAND: { total: number; sites: Record<Site, SiteLand> } = land;
const sets = (site: Site) => {
  const g = PLAN_LAND.sites[site].gone;
  return { b: new Set(g.b), g: new Set(g.g), p: new Set(g.p), d: new Set(g.d) };
};
const GONE: Record<Site, ReturnType<typeof sets>> = { A: sets("A"), B: sets("B") };

/** Төлөвлөлтөөр чөлөөлөгдөх объект мөн үү (k: b барилга, g гэр, p нэгж талбар, d сууц). */
export const isGone = (site: Site, k: "b" | "g" | "p" | "d", id: number) => GONE[site][k].has(id);
/** Хэсгийн төлөвлөх талбай, га. */
export const planHa = (site: Site, blk: number) => PLAN_LAND.sites[site].byUnit[blk]?.[0] ?? 0;
/** Хэсгийн барилгажих (тохиромжтой) талбай, га — FAR, BCR, нягтралын суурь. */
export const buildHa = (site: Site, blk: number) => PLAN_LAND.sites[site].byUnit[blk]?.[1] ?? 0;
