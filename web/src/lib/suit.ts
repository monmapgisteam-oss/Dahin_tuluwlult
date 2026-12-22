// Тохиромжийн үнэлгээ (DSM) — Бөөрөлжүүт төслийн «тохиромжийн загвар»-ын зарчим (lib/et/etSuit):
// шалгуур бүр raster (түүхий утга → 0–1 оноо, муруйгаар), эцсийн тохиромж = Σ жин·оноо / Σ жин.
// Түүхий тор: analysis/12_suit.py → /suit (EPSG:3857, үерийн шийдэгчийн нүдтэй давхцана). Үерийн гүн: lib/flood (WebGL2 гүехэн усны шийдэгч).
// Цэвэр функц — DOM/SDK-гүй (зураг будах, шийдэгч ажиллуулахаас бусад).
import { P, SCORE_LEVELS } from "./config";
import type { FloodSolver } from "./flood/solver";

export type Curve = [number, number][];
export function curveScore(c: Curve, v: number) {
  if (v <= c[0][0]) return c[0][1];
  for (let i = 1; i < c.length; i++) { const [x1, y1] = c[i - 1], [x2, y2] = c[i]; if (v <= x2) return y1 + ((y2 - y1) * (v - x1)) / (x2 - x1 || 1); }
  return c[c.length - 1][1];
}
export type ModelId = "slope" | "earth" | "flood" | "sun" | "shelter" | "view" | "elev";
export type ModelDef = { id: ModelId; label: string; unit: string; note: string; hint: string; curve?: Curve; score: (v: number) => number };
/** Үерийн гүний ангилал → оноо (Бөөрөлжүүт lib/buildingSuit FLOOD_CLASSES) — params.json suit.floodClasses [доод гүн м, оноо] */
export const FLOOD_CLASSES = (P.suit.floodClasses as number[][]).map(([min, score], i, a) => ({ min: i === a.length - 1 ? -Infinity : min, score }));
const floodScore = (d: number) => FLOOD_CLASSES.find((c) => d >= c.min)!.score;
const byCurve = (c: Curve) => (v: number) => curveScore(c, v);
/** ТААМАГЛАЛ: муруйнууд концепц шатны; налуу, газар шороо, үер нь Бөөрөлжүүт төслийн муруй. Утга: config/params.json → suit.curves */
const CURVES = P.suit.curves as unknown as Record<Exclude<ModelId, "flood">, Curve>;
export const MODELS: ModelDef[] = [
  { id: "slope", label: "Налуу", unit: "%", note: "гадаргын налуу", hint: "0.5–3% хамгийн тохиромжтой; 25%-иас дээш бол барилгажилтад тохиромжгүй (оноо 0).", curve: CURVES.slope, score: byCurve(CURVES.slope) },
  { id: "earth", label: "Газар шороо", unit: "м", note: "тэгшлэх гүн", hint: "40 × 40 м талбайг хэвтээ тэгшлэх ухалт/дүүргэлтийн дундаж гүн.", curve: CURVES.earth, score: byCurve(CURVES.earth) },
  { id: "flood", label: "Үер", unit: "м", note: "усны дээд гүн", hint: "Тооцооны борооны үерийн симуляцийн хамгийн их гүн (гүехэн усны загвар, DSM гадарга, барилга саад). 1 м-ээс гүн бол оноо 0.", score: floodScore },
  { id: "sun", label: "Нарны тусгал", unit: "%", note: "өвлийн туйл", hint: "12-р сарын 21-нд налуу гадаргад тусах шууд цацраг, хэвтээ сүүдэргүй гадаргатай харьцуулсан хувь (уулын сүүдэр орсон).", curve: CURVES.sun, score: byCurve(CURVES.sun) },
  { id: "shelter", label: "Салхины нөмөр", unit: "°", note: "баруун хойноос", hint: "Өвлийн зонхилох салхины зүгт (баруун хойд) 500 м доторх газрын хаяаны өнцөг — их бол нөмөртэй.", curve: CURVES.shelter, score: byCurve(CURVES.shelter) },
  { id: "view", label: "Харагдац", unit: "%", note: "нээлттэй зүг", hint: "16 зүгээс 600 м дотор газрын хаяа 2°-аас доош байх зүгийн хувь.", curve: CURVES.view, score: byCurve(CURVES.view) },
  { id: "elev", label: "Өндөржилт", unit: "м", note: "нам цэгээс дээш", hint: "Талбайн хамгийн нам цэгээс дээших өндөр — өндөрт усан хангамжийн даралт, зам, шугамын өртөг өснө. ШАЛГАХ: даралтын бүсийн бодит түвшин.", curve: CURVES.elev, score: byCurve(CURVES.elev) },
];
export const MODEL_IDS = MODELS.map((m) => m.id);
export type Weights = Record<ModelId, number>;
/** ТААМАГЛАЛ: анхдагч жин (нийлбэр 100) */
export const DEFAULT_W: Weights = P.suit.weights;
/** Хоригдох нүд: налуу > 25% эсвэл үерийн гүн ≥ 1 м → эцсийн оноо 0 */
export const EXCL_SLOPE = P.suit.exclSlope, EXCL_FLOOD = P.suit.exclFlood;
/** Талбай сонголт: «тохиромжтой» гэж тооцох доод оноо (0–100) ба үерийн тооцооны борооны давтамж */
export const OK_MIN = P.suit.okMin, SITE_T = P.suit.rainT;

export type SuitMeta = { x0: number; y1: number; cell: number; cellGround: number; nx: number; ny: number; i0: number; j0: number; areaHa: number; stats: Record<string, number[]> };
export type SuitData = { m: SuitMeta; mask: Uint8Array; units: Uint16Array; raw: Partial<Record<ModelId, Float32Array>> };
let dataP: Promise<SuitData> | null = null;
export function loadSuit(): Promise<SuitData> {
  return (dataP ??= (async () => {
    const buf = async (n: string) => { const r = await fetch(`/suit/${n}`); if (!r.ok) throw new Error(`/suit/${n} ${r.status}`); return r.arrayBuffer(); };
    const m = (await (await fetch("/suit/meta.json")).json()) as SuitMeta;
    const ids = MODEL_IDS.filter((i) => i !== "flood");
    const [mask, units, ...rs] = await Promise.all([buf("mask.u8"), buf("units.u16"), ...ids.map((i) => buf(`${i}.f32`))]);
    return { m, mask: new Uint8Array(mask), units: new Uint16Array(units), raw: Object.fromEntries(ids.map((i, k) => [i, new Float32Array(rs[k])])) };
  })().catch((e) => { dataP = null; throw e; }));
}

/** Түүхий тор → оноо (0–1); хилийн гадна NaN */
export function scoreGrid(def: ModelDef, raw: Float32Array, mask: Uint8Array) {
  const out = new Float32Array(raw.length).fill(NaN);
  for (let k = 0; k < raw.length; k++) if (mask[k] && raw[k] === raw[k]) out[k] = def.score(raw[k]);
  return out;
}
export type Scores = Partial<Record<ModelId, Float32Array>>;
/** Эцсийн тохиромж: Σ w·s / Σ w — өгөгдөлгүй шалгуур жингээс хасагдана; хоригдсон нүд 0 */
export function combine(scores: Scores, W: Weights, d: SuitData): Float32Array {
  const ids = MODEL_IDS.filter((id) => W[id] > 0 && scores[id]), n = d.mask.length, out = new Float32Array(n).fill(NaN);
  const sl = d.raw.slope, fl = d.raw.flood;
  for (let k = 0; k < n; k++) {
    if (!d.mask[k]) continue;
    if ((sl && sl[k] > EXCL_SLOPE) || (fl && fl[k] >= EXCL_FLOOD)) { out[k] = 0; continue; }
    let tw = 0, ts = 0;
    for (const id of ids) { const v = scores[id]![k]; if (v === v) { tw += W[id]; ts += W[id] * v; } }
    if (tw > 0) out[k] = ts / tw;
  }
  return out;
}
/** Түвшин (SCORE_LEVELS-ийн индекс: 0 = маш сайн … 4 = маш муу) */
export const levelIdx = (s: number) => { const v = s * 100; const i = SCORE_LEVELS.findIndex((L) => v >= L.min); return i < 0 ? SCORE_LEVELS.length - 1 : i; };
/** Түвшин бүрийн талбай, га (SCORE_LEVELS дарааллаар) ба дундаж оноо (0–100) */
export function summarize(v: Float32Array, m: SuitMeta) {
  const areas = SCORE_LEVELS.map(() => 0), ha = (m.cellGround * m.cellGround) / 1e4; let s = 0, n = 0;
  for (let k = 0; k < v.length; k++) if (v[k] === v[k]) { areas[levelIdx(v[k])] += ha; s += v[k]; n++; }
  return { areas, mean: n ? (s / n) * 100 : null };
}
/** Хэсэг (unit) бүрийн дундаж оноо, 0–100 */
export function unitMeans(v: Float32Array, units: Uint16Array) {
  const acc = new Map<number, [number, number]>();
  for (let k = 0; k < v.length; k++) { const u = units[k]; if (!u || v[k] !== v[k]) continue; const a = acc.get(u); if (a) { a[0] += v[k]; a[1]++; } else acc.set(u, [v[k], 1]); }
  return new Map([...acc].map(([u, [s, n]]) => [u, (s / n) * 100]));
}
/** Оноо → түвшний өнгөөр будсан зураг (мөр 0 = хойд); NaN тунгалаг */
export function paint(v: Float32Array, m: SuitMeta, alpha = 215): HTMLCanvasElement {
  const cv = document.createElement("canvas"); cv.width = m.nx; cv.height = m.ny;
  const ctx = cv.getContext("2d")!, img = ctx.createImageData(m.nx, m.ny), px = img.data;
  const rgb = SCORE_LEVELS.map((L) => [1, 3, 5].map((i) => parseInt(L.color.slice(i, i + 2), 16)));
  for (let k = 0; k < v.length; k++) { const s = v[k]; if (s !== s) continue; const c = rgb[levelIdx(s)], o = k * 4; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = alpha; }
  ctx.putImageData(img, 0, 0); return cv;
}
/** Торын хүрээ, EPSG:3857 [xmin, ymin, xmax, ymax] */
export const suitExtent = (m: SuitMeta) => [m.x0, m.y1 - m.ny * m.cell, m.x0 + m.nx * m.cell, m.y1];

// ───────── үер: тооцооны бороо + шийдэгч ─────────
export type RainPreset = { name: string; T: number; total_mm: number; i: number; d: number; shape: string; curve?: [number, number][] };
export async function loadPresets(): Promise<RainPreset[]> {
  const r = await fetch("/flood/design_rain.json"); if (!r.ok) throw new Error("design_rain.json олдсонгүй");
  return ((await r.json()) as { presets: RainPreset[] }).presets;
}
/** Хуримтлагдсан бороо, мм (тооцооны муруй — шугаман завсар) */
function cumRain(p: RainPreset, t_s: number) {
  const tm = Math.min(t_s / 60, p.d), c = p.curve;
  if (!c?.length) return (p.i * tm) / 60;
  for (let k = 1; k < c.length; k++) if (tm <= c[k][0]) { const [m0, v0] = c[k - 1], [m1, v1] = c[k]; return v0 + ((v1 - v0) * (tm - m0)) / (m1 - m0); }
  return c[c.length - 1][1];
}
/** Борооны эрчим, м/с */
function rainRate(p: RainPreset, t_s: number) {
  if (t_s >= p.d * 60) return 0;
  const c = p.curve; if (!c?.length) return p.i / 3.6e6;
  const tm = t_s / 60; let k = 0; while (k < c.length - 2 && tm >= c[k + 1][0]) k++;
  return ((c[k + 1][1] - c[k][1]) / (c[k + 1][0] - c[k][0])) * 60 / 3.6e6;
}
export type FloodResult = { depth: Float32Array; info: { T: number; name: string; totalMm: number; hmax: number; wetHa: number; cellM: number; baked: boolean } };
const floodCache = new Map<number, Promise<FloodResult>>();
const wetHa = (d: Float32Array, s: SuitData) => { let n = 0; for (let k = 0; k < d.length; k++) if (s.mask[k] && d[k] >= 0.1) n++; return (n * s.m.cellGround ** 2) / 1e4; };
/** Үерийн хамгийн их гүн (тохиромжийн торд). Урьдчилан тооцсон файл (/suit/flood_T{T}.u16, см) байвал түүнийг, үгүй бол шийдэгчийг ажиллуулна. */
export function floodDepth(p: RainPreset, s: SuitData, onProgress?: (share: number) => void, force = false): Promise<FloodResult> {
  if (force) floodCache.delete(p.T);
  let pr = floodCache.get(p.T);
  if (!pr) { pr = (force ? Promise.resolve(null) : baked(p, s)).then((b) => b ?? runFlood(p, s, onProgress)); floodCache.set(p.T, pr); pr.catch(() => floodCache.delete(p.T)); }
  return pr;
}
async function baked(p: RainPreset, s: SuitData): Promise<FloodResult | null> {
  const r = await fetch(`/suit/flood_T${p.T}.u16`).catch(() => null); if (!r?.ok) return null;
  const u = new Uint16Array(await r.arrayBuffer()); if (u.length !== s.m.nx * s.m.ny) return null;
  const depth = new Float32Array(u.length); let hmax = 0;
  for (let k = 0; k < u.length; k++) { depth[k] = u[k] / 100; if (s.mask[k] && depth[k] > hmax) hmax = depth[k]; }
  return { depth, info: { T: p.T, name: p.name, totalMm: p.total_mm, hmax, wetHa: wetHa(depth, s), cellM: s.m.cellGround, baked: true } };
}
/** Read a north-up solver texture on the same grid as the suitability and exposure data. */
export function floodLayer(sv: FloodSolver, m: SuitMeta, layer: "h" | "max", channel: number) {
  if (sv.cellMerc !== m.cell || sv.x0 + m.i0 * m.cell !== m.x0 || sv.y1 - m.j0 * m.cell !== m.y1 ||
      m.i0 < 0 || m.j0 < 0 || m.i0 + m.nx > sv.W || m.j0 + m.ny > sv.H) {
    throw new Error("Үерийн загвар ба үнэлгээний тор зөрүүтэй байна.");
  }
  const out = new Float32Array(m.nx * m.ny);
  sv.readLayer(layer, channel, (y, n, rows) => {
    for (let j = Math.max(y, m.j0); j < Math.min(y + n, m.j0 + m.ny); j++) {
      const offset = (j - y) * sv.W + m.i0;
      out.set(rows.subarray(offset, offset + m.nx), (j - m.j0) * m.nx);
    }
  });
  return out;
}

type FloodRecorder = { step: (sv: FloodSolver) => void; finish: (sv: FloodSolver) => void };
/** Бөөрөлжүүт lib/buildingSuitData runFlood-ийн адил: бороо дуусаад 1 цаг урсгана; хөрс «хуурай», Manning ×1, ус зайлуулалт 10 мм/ц */
export async function runFlood(p: RainPreset, s: SuitData, onProgress?: (share: number) => void, recorder?: FloodRecorder): Promise<FloodResult> {
  const [{ loadFloodData, createSolverGL }, { FloodSolver }] = await Promise.all([import("./flood/data.js"), import("./flood/solver.js")]);
  const data = await loadFloodData();
  const gl = createSolverGL(), sv = new FloodSolver(gl, data, { factor: (data.meta.factor as number) ?? 2, buildings: true, window: null });
  try {
    const tEnd = (p.d + 60) * 60, rainArea = sv.W * sv.H * sv.dx * sv.dx;
    const forcing = (t: number) => ({ rain: rainRate(p, t), rainArea, circle: [0, 0, 0, 0], inflows: [] as number[][], infMul: 1, hortonK: 2 / 3600, tr: t, wet: cumRain(p, t), manning: 1, theta: 0.8, drain: 10, wallE: [1, 0] });
    sv.reduce();
    recorder?.step(sv);
    while (sv.t < tEnd - 1e-3) {
      const t0 = performance.now();
      while (sv.t < tEnd - 1e-3 && performance.now() - t0 < 40) {
        sv.step(Math.min(sv.suggestDt(), tEnd - sv.t + 1e-3), forcing(sv.t));
        if (sv.steps - sv.stepsAtStats >= 25) sv.reduce();
        recorder?.step(sv);
      }
      onProgress?.(sv.t / tEnd);
      await new Promise((r) => setTimeout(r, 0));
    }
    sv.reduce();
    recorder?.finish(sv);
    const depth = floodLayer(sv, s.m, "max", 0); let hmax = 0;
    for (let k = 0; k < depth.length; k++) if (s.mask[k] && depth[k] > hmax) hmax = depth[k];
    return { depth, info: { T: p.T, name: p.name, totalMm: p.total_mm, hmax, wetHa: wetHa(depth, s), cellM: Math.round(sv.dx * 10) / 10, baked: false } };
  } finally { sv.dispose(); gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}

// Хөгжүүлэлтийн туслах: үерийг шийдэгчээр тооцож /suit/flood_T{T}.u16 (см) болгон хадгалахад (web/scripts/bake-flood.mjs)
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  (window as unknown as Record<string, unknown>).__bakeHistory = async (T: number) => {
    const { bakeHistory } = await import("./flood/history");
    const [s, ps] = await Promise.all([loadSuit(), loadPresets()]);
    const p = ps.find(x => x.T === T);
    if (!p) throw new Error("preset");
    return bakeHistory(p, s, v => { (window as unknown as Record<string, unknown>).__bakeProg = v; });
  };
  (window as unknown as Record<string, unknown>).__bakeFlood = async (T: number) => {
    const [s, ps] = await Promise.all([loadSuit(), loadPresets()]); const p = ps.find((x) => x.T === T); if (!p) throw new Error("preset");
    const t0 = performance.now(), f = await runFlood(p, s, (v) => { (window as unknown as Record<string, unknown>).__bakeProg = v; });
    const u = new Uint16Array(f.depth.length); for (let k = 0; k < u.length; k++) u[k] = Math.min(65535, Math.floor(f.depth[k] * 100 + 1e-4));
    const b = new Uint8Array(u.buffer); let bin = ""; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return JSON.stringify({ info: f.info, sec: Math.round((performance.now() - t0) / 1000), b64: btoa(bin) });
  };
}
