// Бүсчилсэн төлөвлөлтийн шууд явц (planning/districts.py → public/live). Самбар ба газрын зураг нэг төлөв хуваалцана.
import { useSyncExternalStore } from "react";
import type { Feature } from "./netGraphics";
import type { PlanId } from "@/lib/plans";
import { NET_GROUPS, type NetGroup } from "@/lib/agentLayers";

export type DistrictResult = { hh: number; pop: number; bld: number; work: number; kinder: number; school: number; floors: [number, number] | null; far: number | null; dens: number | null; green_pp: number | null;
  window_kept?: number; window_new?: number; fire_kept?: number; fire_new?: number; street_m?: number };
export type District = { id: string; no: number; name: string; type: string; state: "zoned" | "drawing" | "done"; rev: number; why: string; by: string; result: DistrictResult | null;
  at: [number, number]; kept: Record<string, number>; geometry: Feature["geometry"] };
export type Stage = { domain: string; by: string; state: "drawing" | "done" | "stopped"; rev: number; empty?: boolean };
export type Norms = { ok: number; tips: number; left: { domain: string; title: string; ref: string; n: number; total: number | null }[] };
export type Step = { id: string; by: string; why: string; time: string; trial: boolean; zone: string | null; marks: { at: [number, number]; do: string }[]; shapes: { role: string; geometry: Feature["geometry"] }[] };
export type Board = { name: string; work?: { steps: Step[]; now: { by: string; text: string }[] }; norms: Norms | null; types: Record<string, { label: string; color: string }>; stage: Stage[]; zones: District[] };

/** closed: хэрэглэгч өөрөө хаасан бол дахин өөрөө нээгдэхгүй. nets: асаалттай инженерийн чиглэл; hidden: тэдгээрийн нуусан дэд давхарга; base: төлөвлөгөөний өөрийн давхарга */
export type Base = "zone" | "bld" | "street" | "green" | "work";
type State = { plan: PlanId; open: boolean; closed: boolean; board: Board | null; focus: string | null; nets: string[]; emphasis: string | null; hidden: string[]; /** чиглэл → зурагт байгаа дэд давхарга */ present: Record<string, string[]>; base: Record<Base, boolean>; /** сонгосон агентын өөрчлөлт */ step: string | null; /** шинэ өөрчлөлт бүр рүү ойртоно */ follow: boolean };
let state: State = { plan: "soft", open: false, closed: false, board: null, focus: null, nets: [], emphasis: null, present: {}, hidden: NET_GROUPS.flatMap((g) => g.off ?? []), base: { zone: true, bld: true, street: true, green: true, work: true }, step: null, follow: false };
const subs = new Set<() => void>();
export const setDistricts = (patch: Partial<State>) => {
  state = { ...state, ...patch };
  if (patch.nets || patch.hidden || patch.plan || !state.open) state.emphasis = null;
  subs.forEach((f) => f());
};
export const getDistricts = () => state;
export const useDistricts = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, () => state, () => state);

export const live = async <T,>(file: string, plan = state.plan): Promise<T | null> => { try { const r = await fetch(`/live/${plan}/${file}`, { cache: "no-store" }); return r.ok ? await r.json() as T : null; } catch { return null; } };
let text = "", wasBusy = false;
/** Өөр загварын бүсчилсэн төлөвлөлт рүү шилжинэ */
export async function openPlan(plan: PlanId) {
  const board = await live<Board>("index.json", plan);
  if (!board) return;
  text = JSON.stringify(board); wasBusy = false;
  setDistricts({ plan, board, present: {}, open: true, closed: false });
}
/** Самбарыг уншина. Анх нээхэд ажил явж байвал зургийг шууд харуулна. */
export async function refreshDistricts() {
  const plan = state.plan, board = await live<Board>("index.json"), now = JSON.stringify(board);
  if (!board || now === text || plan !== state.plan) return;
  const first = !text; text = now;
  const busy = board.zones.some((z) => z.state === "drawing") || board.stage.some((s) => s.state === "drawing");
  const old = state.board, fresh = !first && board.stage.filter((s) => s.state === "done" && !s.empty && (old?.stage.find((o) => o.domain === s.domain)?.rev ?? 0) < s.rev).at(-1);
  const start = busy && !wasBusy && !state.closed; wasBusy = busy;
  setDistricts({ board, ...(start ? { open: true } : {}), ...(fresh ? { nets: NET_GROUPS.filter((g) => g.domain === fresh.domain).map((g) => g.id) } : {}) });
}
/** Асаалттай, нуугаагүй дэд давхаргууд */
export const shownKeys = (s: Pick<State, "nets" | "hidden">) => NET_GROUPS.filter((g) => s.nets.includes(g.id)).flatMap((g) => g.keys).filter((k) => !s.hidden.includes(k));
/** Чиглэлийн зурагт байгаа дэд давхаргууд */
export const keysOf = (g: NetGroup, present: State["present"]) => g.keys.filter((k) => present[g.domain]?.includes(k) ?? true);
const flip = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
export const toggleNet = (id: string) => setDistricts({ nets: flip(state.nets, id) });
export const toggleKey = (k: string) => setDistricts({ hidden: flip(state.hidden, k) });
export const toggleBase = (k: Base) => setDistricts({ base: { ...state.base, [k]: !state.base[k] } });
/** Тооцоо нь бэлэн, зурагтай чиглэл */
export const ready = (b: Board | null, domain: string) => !!b?.stage.some((x) => x.domain === domain && x.rev && !x.empty);
export const AGENT_NAME: Record<string, string> = { "up-planner": "Төлөвлөгч", "up-social": "Нийгмийн дэд бүтэц", "up-transport": "Зам, явган зам", "up-prep": "Инженерийн бэлтгэл", "up-water": "Ус, бохир", "up-heat": "Дулаан",
  "up-power": "Цахилгаан", "up-green": "Ногоон, орчин", "up-clearance": "Газар чөлөөлөлт", "up-cost": "Өртөг", "up-checker": "Хяналт", "up-coordinator": "Зохицуулагч" };
export const AGENT_COLOR: Record<string, string> = { "up-planner": "#d97706", "up-social": "#c026d3", "up-transport": "#0891b2", "up-green": "#4d7c0f", "up-water": "#2563eb", "up-heat": "#dc2626", "up-power": "#7c3aed", "up-prep": "#0f766e", "up-checker": "#111827" };
/** Зураг дээрх тэмдэг: юу өөрчилсөн */
export const EDIT: Record<string, { sign: string; label: string }> = { drop: { sign: "×", label: "Барилга хассан" }, cut: { sign: "×", label: "Гудамж хассан" }, slide: { sign: "↔", label: "Гудамж шилжүүлсэн" }, wide: { sign: "+", label: "Гудамж өргөсгөсөн" }, low: { sign: "−", label: "Давхар бууруулсан" }, up: { sign: "+", label: "Давхар нэмсэн" }, com: { sign: "Ү", label: "Доод давхар үйлчилгээ" }, work: { sign: "Ү", label: "Үйлчилгээний барилга" }, off: { sign: "×", label: "Байрыг нь чөлөөлсөн" } };
export const STAGE_NAME: Record<string, string> = { zoning: "Бүсчлэл", transport: "Зам, явган зам", prep: "Борооны ус", water: "Ус, бохир", heat: "Дулаан", power: "Цахилгаан", corridor: "Шугамын зурвас", social: "Нийгмийн үйлчилгээ", green: "Ногоон, нар", clearance: "Үе шат", cost: "Өртөг", check: "Хяналт" };
