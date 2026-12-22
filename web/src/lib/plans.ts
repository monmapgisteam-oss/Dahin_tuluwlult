/** Байршлын схемийн id нь analysis/05_scenarios.py болон хөдөлгөөний сүлжээнд ижил байна. */
export const PLAN_IDS = ["soft", "super", "local15", "terrain", "hybrid"] as const;
export type PlanId = typeof PLAN_IDS[number];
export const PLAN_NAMES: Record<PlanId, string> = {
  soft: "Soft City", super: "Superblock", local15: "15 минутын хот", terrain: "Налуу дагасан", hybrid: "Холимог",
};
export const PLAN_OPTIONS = PLAN_IDS.map(k => ({ k, label: PLAN_NAMES[k] }));
