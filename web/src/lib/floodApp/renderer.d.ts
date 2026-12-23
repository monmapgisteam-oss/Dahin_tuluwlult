// Үерийн усны WebGL дүрслэл (renderer.js) — твины 2D давхаргад хэрэглэх хэсгийн төрөл
export type WaterGrid = { key: string; W: number; H: number; ground: Float32Array; groundNat: Float32Array; bld: Uint8Array; dx: number; cellMerc: number; x0: number; y1: number; F?: number; off?: number[]; fineBld?: Uint8Array; fineW?: number; fineH?: number };
export type WaterFrame = { image?: ImageBitmap | null; source?: TexImageSource | ImageData; win: number[]; ow: number; oh: number; canvas: { width: number; height: number } };
export type WaterDisplay = {
  mode: number; thr: number; opacity: number; hill: number; particles: boolean; buildings: boolean;
  waterStyle: number; arrows: boolean; history: boolean; tmax: number; visDt?: number; sun?: number[];
  /** Whether the packed frame contains a current, directional hydraulic velocity. */
  flowValid?: boolean;
  /** Optional render clock in seconds; fixed for historical and maximum envelopes. */
  animationTime?: number;
};
export class WaterRenderer {
  constructor(gl: WebGL2RenderingContext);
  setGrid(grid: WaterGrid): void;
  upload(frame: WaterFrame, reuse?: boolean, slot?: string): void;
  updateParticles(d: WaterDisplay, visDt: number, restore: () => void, slot?: string): void;
  draw2D(d: WaterDisplay, xf: number[]): void;
  draw3D(d: WaterDisplay & { pxAng?: number }, mvp: Float32Array, eye: number[]): void;
  slots: Record<string, { frame: unknown } | undefined>;
}
