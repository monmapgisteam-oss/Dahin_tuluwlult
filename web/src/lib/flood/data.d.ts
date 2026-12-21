// Үерийн загварын статик өгөгдөл ба тооцооны WebGL2 контекст (data.js) — TS талын төрөл (allowJs: false).
// Дижитал твин (lib/twin/flood) болон барилгын тохиромжийн үнэлгээ (lib/buildingSuitData) толгойгүй тооцоонд ашиглана.
export type FloodMeta = { crs: string; x0: number; y1: number; res: number; W: number; H: number; demF: number; demW: number; demH: number; groundScale: number; wallSub?: number; tuulInflow?: [number, number]; [k: string]: unknown };
export type FloodData = { meta: FloodMeta; dem: Float32Array; lc: Uint8Array; bld: Uint8Array; riv: Uint8Array; wf: Uint8Array | null };
export function loadFloodData(onMsg?: (msg: string) => void, base?: string): Promise<FloodData>;
export function createSolverGL(): WebGL2RenderingContext;
