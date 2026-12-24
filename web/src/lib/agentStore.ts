// Төлөвлөлтийн агентуудын үр дүн (planning/run.py --web → public/agents). Самбар ба газрын зураг нэг төлөв хуваалцана.
import { useEffect, useState, useSyncExternalStore } from "react";
import type { Site } from "./planLand";
import type { PlanId } from "./plans";

export const VERDICTS = ["Нийцсэн", "Зөрсөн", "Өгөгдөл дутуу", "Норм уншаагүй"] as const;
export type Verdict = typeof VERDICTS[number];
export type Cell = number | string | boolean | null;
export type AgentKpi = { key: string; label: string; value: Cell; unit: string; note?: string };
export type AgentCheck = { title: string; value: Cell | Cell[]; op: "<=" | ">=" | "between"; limit: Cell | Cell[]; unit: string; verdict: Verdict;
  clause: string | null; ref: string; mandatory: boolean; where: (string | number)[]; n_bad: number; total?: number; note?: string };
export type AgentAssumption = { key: string; label: string; value: Cell | Cell[]; unit: string; why: string };
export type AgentWorld = { title: string; value: Cell; unit: string; ref: Cell; bench: string; place: string; source: string; url: string; note?: string };
export type AgentQuestion = { q: string; who: string; why: string; decision: string };
export type AgentTable = { title: string; columns: string[]; rows: (Cell | Cell[])[][] };
export type Accepted = { date: string; who: string; why: string };
/** Нэг чиглэлийн товч: 5 загварыг харьцуулах, жагсаалтад тоо харуулах */
export type AgentBrief = { version: number; created: string; count: Record<Verdict, number>; questions: number; kpi: AgentKpi[]; accepted?: Accepted };
export type AgentResult = { domain: string; title: string; version: number; run: string; created: string; summary: string[]; kpi: AgentKpi[]; assumptions: AgentAssumption[];
  checks: AgentCheck[]; world: AgentWorld[]; questions: AgentQuestion[]; tables: Record<string, AgentTable>; layers: Record<string, number>; memo?: string; accepted?: Accepted };
export type AgentIndex = { order: string[]; titles: Record<string, string>; plans: Record<string, Record<string, AgentBrief>> };
/** Дурдсан нормын заалт, олон улсын жишгийн бичвэр (бүх хувилбарт нэг) */
export type AgentRefs = { clauses: Record<string, { code: string; clause: string; page: number | null; meaning: string; quote: string }>; benches: Record<string, { lesson: string }> };

type State = { open: boolean; domain: string; hidden: string[]; emphasis: string | null };
/** Бусдыгаа далдалдаг нягт давхарга: анхнаасаа унтраалттай */
export const OFF = ["enclosure", "light", "inlet", "sun_yard", "clear_parcel"];
let state: State = { open: false, domain: "zoning", hidden: OFF, emphasis: null };
const subs = new Set<() => void>();
export const setAgents = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  if (patch.domain || !state.open || (state.emphasis && state.hidden.includes(state.emphasis))) state.emphasis = null;
  subs.forEach((f) => f());
};
export const useAgents = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

export const agentKey = (scen: { id: PlanId; site: Site }) => `${scen.id}.${scen.site}`;
const files = new Map<string, Promise<unknown>>();
/** Файл байхгүй бол null: тухайн чиглэлийн тооцоо хийгдээгүй гэсэн үг. */
export function loadAgent<T>(path: string): Promise<T | null> {
  let p = files.get(path);
  if (!p) files.set(path, p = fetch(`/agents/${path}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => { files.delete(path); return null; }));
  return p as Promise<T | null>;
}
/** undefined — уншиж байна, null — файл алга */
export function useAgentFile<T>(path: string | null): T | null | undefined {
  const [got, set] = useState<{ path: string; data: T | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    void loadAgent<T>(path).then((data) => { if (live) set({ path, data }); });
    return () => { live = false; };
  }, [path]);
  return got?.path === path ? got.data : undefined;
}
