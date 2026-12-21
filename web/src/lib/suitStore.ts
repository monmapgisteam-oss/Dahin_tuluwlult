// Тохиромжийн хэсгийн төлөв (хэсэг солиход хадгалагдана) + газрын зурагт харуулах raster.
import { useSyncExternalStore } from "react";
import { DEFAULT_W, type ModelId, type Weights } from "./suit";

export type SuitState = { W: Weights; shown: ModelId | "final"; T: number; tab: "model" | "result" };
export type SuitImage = { canvas: HTMLCanvasElement; ext: number[]; label: string } | null;
function store<T>(init: T) {
  let v = init; const subs = new Set<() => void>();
  return { get: () => v, set: (n: T) => { v = n; subs.forEach((f) => f()); }, sub: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; } };
}
const state = store<SuitState>({ W: DEFAULT_W, shown: "final", T: 100, tab: "model" });
const image = store<SuitImage>(null);
export const useSuitState = () => [useSyncExternalStore(state.sub, state.get, state.get), (p: Partial<SuitState>) => state.set({ ...state.get(), ...p })] as const;
export const useSuitImage = () => useSyncExternalStore(image.sub, image.get, () => null);
export const setSuitImage = image.set;
