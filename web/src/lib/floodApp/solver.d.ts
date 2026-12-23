// Гүехэн усны WebGL2 шийдэгч (solver.js, JS хэвээр) — TS талаас толгойгүй (headless) ажиллуулахад хэрэгтэй хэсгийн төрөл (allowJs: false).
// Дижитал твин (lib/twin/flood) болон барилгын тохиромжийн үнэлгээ (lib/buildingSuitData) ашиглана.
import type { FloodData, FloodMeta } from "./data";
export const G: number;
export type FloodForcing = {
  rain: number; rainArea: number; circle: number[]; inflows: number[][];
  infMul: number; hortonK: number; tr: number; wet: number; manning: number; theta: number; drain: number; wallE?: number[];
};
export type Forcing = FloodForcing;
export type SolverStats = { hmax: number; vol: number; wet: number; vmax: number; wetArea?: number };
export class FloodSolver {
  constructor(gl: WebGL2RenderingContext, data: FloodData, opts: { factor: number; buildings: boolean; window?: number[] | null });
  meta: FloodMeta;
  /** Шийдэгчийн нүд (баганын, мөрийн тоо) */
  W: number; H: number;
  /** Торын баруун хойд булан, EPSG:3857 */
  x0: number; y1: number;
  /** Нүдний хэмжээ: Mercator метр, газрын метр */
  cellMerc: number; dx: number;
  F: number; off: number[]; window: number[];
  t: number; steps: number; stepsAtStats: number; stats: SolverStats;
  suggestDt(cfl?: number): number;
  step(dt: number, f: FloodForcing): void;
  reduce(): SolverStats;
  readGrid(): { key: string; W: number; H: number; ground: Float32Array; groundNat: Float32Array; bld: Uint8Array; dx: number; cellMerc: number; x0: number; y1: number };
  /** Нэг сувгийг мөрөөр (мөр 0 = хойд) уншина. 'max' .x = усны дээд гүн, м */
  readLayer(which: "h" | "max", channel: number, onRows: (y: number, n: number, out: Float32Array) => void): void;
  /** Текстурыг бүтнээр (RGBA float, мөр 0 = хойд): 'h' гүн · 'q' зүүн/урд нүүрний урсац (RG) · 'p' · 'gr' · 'wf' */
  readTex(which: "h" | "q" | "p" | "gr" | "wf" | "z", out?: Float32Array): Float32Array;
  probe(cx: number, cy: number): { h: number; v: number; wse: number; z: number; building: boolean; hmax: number; vmax: number; arrival: number; hazard: number };
  reset(): void;
  dispose(): void;
}
