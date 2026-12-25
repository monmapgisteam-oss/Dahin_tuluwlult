/** Байршлын схемийн id нь analysis/05_scenarios.py болон хөдөлгөөний сүлжээнд ижил байна. */
export const PLAN_IDS = ["soft", "super", "local20", "terrain", "hybrid"] as const;
export type PlanId = typeof PLAN_IDS[number];
export const PLAN_NAMES: Record<PlanId, string> = {
  soft: "Зөөлөн хот", super: "Супер блок", local20: "20 минутын хот", terrain: "Налуу дагасан", hybrid: "Холимог",
};
export const PLAN_OPTIONS = PLAN_IDS.map(k => ({ k, label: PLAN_NAMES[k] }));
