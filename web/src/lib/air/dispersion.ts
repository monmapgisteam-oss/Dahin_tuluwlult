// Утааны тархалт — Гауссын загвар (Бөөрөлжүүтийн lib/dust/dispersion.ts-ээс). Газрын түвшний 1 цагийн дундаж концентрац.
// Цэвэр функц (браузер, Node тестэд ижил). Концепт шатны хялбаршуулсан загвар — AERMOD-ийг орлохгүй.
//  • σy, σz: Briggs (1973) хөдөөгийн томьёо, Pasquill-Gifford A–F тогтворжилтын анги
//  • Салхины хурд — өндрийн профиль u(z) = u10·(z/10)^p (EPA ISC3 хөдөөгийн p)
//  • Газрын гадаргаас ойх (reflection), тунах хурдаар масс хорогдох (source depletion)
//  • Машины ард үүсэх анхны үүл: EPA Haul Road Workgroup (2012) — дээд хил = 1.7 × машины өндөр,
//    ялгарлын өндөр = дээд хилийн хагас, σz0 = дээд хил / 2.15, σy0 = (замын өргөн + 6 м) / 2.15 — ШАЛГАХ
export type XY = [number, number];

export type Stability = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export const STABILITY: Stability[] = ['A', 'B', 'C', 'D', 'E', 'F'];
export const STABILITY_LABEL: Record<Stability, string> = { A: 'A · маш тогтворгүй', B: 'B · тогтворгүй', C: 'C · бага зэрэг тогтворгүй', D: 'D · саармаг', E: 'E · бага зэрэг тогтвортой', F: 'F · тогтвортой' };
const P_EXP: Record<Stability, number> = { A: 0.07, B: 0.07, C: 0.10, D: 0.15, E: 0.35, F: 0.55 };

/** Briggs хөдөөгийн σy, σz (м), x — салхины дагуух зай (м) */
export function briggsRural(cls: Stability, x: number): { sy: number; sz: number } {
  const y = (a: number) => a * x / Math.sqrt(1 + 0.0001 * x);
  switch (cls) {
    case 'A': return { sy: y(0.22), sz: 0.20 * x };
    case 'B': return { sy: y(0.16), sz: 0.12 * x };
    case 'C': return { sy: y(0.11), sz: 0.08 * x / Math.sqrt(1 + 0.0002 * x) };
    case 'D': return { sy: y(0.08), sz: 0.06 * x / Math.sqrt(1 + 0.0015 * x) };
    case 'E': return { sy: y(0.06), sz: 0.03 * x / (1 + 0.0003 * x) };
    default: return { sy: y(0.04), sz: 0.016 * x / (1 + 0.0003 * x) };
  }
}

/** Стоксын тунах хурд (м/с): d — диаметр (мкм), ρ — нягт (кг/м³) */
export const settling = (dUm: number, rho = 2500) => rho * 9.81 * (dUm * 1e-6) ** 2 / (18 * 1.81e-5);

/** Тоосонцрын анги: тунах хурдыг төлөөлөх диаметрээр (ТААМАГЛАЛ: чулуулгийн тоос ρ = 2.5 т/м³) */
export const SIZE: Record<'tsp' | 'pm10' | 'pm25', { d: number; label: string }> = {
  pm25: { d: 1.5, label: 'PM2.5' }, pm10: { d: 6, label: 'PM10' }, tsp: { d: 15, label: 'TSP' },
};

export type Wake = { H: number; sy0: number; sz0: number };
/** EPA Haul Road Workgroup (2012): машины өндөр, замын өргөнөөс анхны үүл */
export function haulWake(vehicleHeightM: number, roadWidthM: number): Wake {
  const top = 1.7 * vehicleHeightM;
  return { H: 0.5 * top, sy0: (roadWidthM + 6) / 2.15, sz0: top / 2.15 };
}

/** Салхи үлээх зүг (0 = хойд, цагийн зүүний дагуу 22.5°-аар) → тоос тархах нэгж вектор */
export function downwind(sector: number): XY {
  const a = (sector * 22.5) * Math.PI / 180;
  return [-Math.sin(a), -Math.cos(a)];
}
export const windAtHeight = (u10: number, z: number, cls: Stability) => u10 * (Math.max(z, 1) / 10) ** P_EXP[cls];
/** Ялгарлын өндөр дэх салхины хурд (м/с), хамгийн багадаа 1 м/с (тайван үед Гауссын загвар хүчингүй) */
export const windAt = (u10: number, z: number, cls: Stability) => Math.max(1, windAtHeight(u10, z, cls));

export type PlumeCase = { u10: number; sector: number; cls: Stability; wake: Wake; vs: number; maxDist: number };
type Table = { step: number; sy: Float64Array; sz: Float64Array; dep: Float64Array; u: number };

/** Зайн дагуух σ, масс хорогдлын хүснэгт (step м-ээр) — тор бүрт дахин тооцохгүй */
export function plumeTable(c: PlumeCase, step = 10): Table {
  const n = Math.ceil(c.maxDist / step) + 1, u = windAt(c.u10, c.wake.H, c.cls);
  const sy = new Float64Array(n), sz = new Float64Array(n), dep = new Float64Array(n);
  let integral = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.max(1, i * step), b = briggsRural(c.cls, x);
    sy[i] = Math.hypot(b.sy, c.wake.sy0); sz[i] = Math.hypot(b.sz, c.wake.sz0);
    // Source depletion: dQ/dx = −√(2/π)·(vs/u)·exp(−H²/2σz²)/σz · Q
    if (i) integral += step * Math.exp(-(c.wake.H ** 2) / (2 * sz[i] ** 2)) / sz[i];
    dep[i] = Math.exp(-Math.sqrt(2 / Math.PI) * (c.vs / u) * integral);
  }
  return { step, sy, sz, dep, u };
}

export type PointSource = { x: number; y: number; q: number }; // q — г/с
export type Grid = { x0: number; y0: number; nx: number; ny: number; cell: number }; // x0,y0 — баруун доод булан

/** Conservative row spans relative to the cell containing a chimney.
 * Each rounded distance bin covers a rectangle in wind coordinates. Project
 * its four-sigma bounds once and reuse them for every chimney. Rounding
 * outwards covers any position within the source cell. */
function plumeSpans(dx: number, dy: number, cell: number, t: Table) {
  const radius = Math.ceil(Math.hypot(t.step * t.sy.length, 4 * t.sy[t.sy.length - 1]) / cell) + 1;
  const left = new Int32Array(2 * radius + 1).fill(radius);
  const right = new Int32Array(left.length).fill(-radius);
  let first = radius, last = -radius;
  for (let k = 0; k < t.sy.length; k++) {
    const distance = k * t.step;
    const width = Math.abs(dy) * 4 * t.sy[k] + Math.abs(dx) * t.step / 2;
    const height = Math.abs(dx) * 4 * t.sy[k] + Math.abs(dy) * t.step / 2;
    const x0 = Math.floor((dx * distance - width) / cell), x1 = Math.ceil((dx * distance + width) / cell);
    const y0 = Math.floor((dy * distance - height) / cell), y1 = Math.ceil((dy * distance + height) / cell);
    first = Math.min(first, y0);
    last = Math.max(last, y1);
    for (let row = y0 + radius; row <= y1 + radius; row++) {
      left[row] = Math.min(left[row], x0);
      right[row] = Math.max(right[row], x1);
    }
  }
  return { first, last, radius, left, right };
}

/** Газрын түвшний концентрац (мкг/м³) — цэгийн эх үүсвэрүүдийн нийлбэр. out[j·nx + i], j = 0 нь өмнөд мөр.
 * Эх үүсвэрийг хэсэгчлэн тооцохдоо өмнөх out хүснэгтэд үргэлжлүүлэн нэмнэ. */
export function plumeField(sources: PointSource[], c: PlumeCase, g: Grid, T = plumeTable(c),
  out: Float32Array = new Float32Array(g.nx * g.ny)): Float32Array {
  const [dx, dy] = downwind(c.sector), H2 = c.wake.H ** 2, last = T.sy.length - 1;
  if (!sources.length) return out;
  const span = plumeSpans(dx, dy, g.cell, T);
  const vertical = T.sz.map(sz => H2 / (2 * sz * sz));
  const lateral = T.sy.map(sy => 2 * sy * sy);
  for (const s of sources) {
    const k = 1e6 * s.q / (Math.PI * T.u);
    const col = Math.floor((s.x - g.x0) / g.cell), row = Math.floor((s.y - g.y0) / g.cell);
    const endRow = Math.min(g.ny - 1, row + span.last);
    for (let j = Math.max(0, row + span.first); j <= endRow; j++) {
      const py = g.y0 + (j + 0.5) * g.cell - s.y;
      const r = j - row + span.radius, endCol = Math.min(g.nx - 1, col + span.right[r]);
      for (let i = Math.max(0, col + span.left[r]); i <= endCol; i++) {
        const px = g.x0 + (i + 0.5) * g.cell - s.x, x = px * dx + py * dy;
        if (x <= 0 || x > c.maxDist) continue;
        const idx = Math.min(last, Math.round(x / T.step)), sy = T.sy[idx], yc = px * dy - py * dx;
        if (Math.abs(yc) > 4 * sy) continue;
        out[j * g.nx + i] += k / (sy * T.sz[idx]) * Math.exp(-(yc * yc) / lateral[idx] - vertical[idx]) * T.dep[idx];
      }
    }
  }
  return out;
}

/** Нэг цэг дэх концентрац (мкг/м³) */
export function concentrationAt(p: XY, sources: PointSource[], c: PlumeCase, T = plumeTable(c)): number {
  const [dx, dy] = downwind(c.sector), H2 = c.wake.H ** 2, last = T.sy.length - 1;
  let sum = 0;
  for (const s of sources) {
    const px = p[0] - s.x, py = p[1] - s.y, x = px * dx + py * dy;
    if (x <= 0 || x > c.maxDist) continue;
    const idx = Math.min(last, Math.round(x / T.step)), sy = T.sy[idx], sz = T.sz[idx], yc = px * dy - py * dx;
    sum += 1e6 * s.q / (Math.PI * T.u * sy * sz) * Math.exp(-(yc * yc) / (2 * sy * sy) - H2 / (2 * sz * sz)) * T.dep[idx];
  }
  return sum;
}

/** Шугамыг step м-ээр хуваасан цэгүүд (шугамын эх үүсвэрийг цэгийн эх үүсвэрээр ойролцоолно) */
export function resample(path: XY[], step: number): { p: XY; len: number }[] {
  const out: { p: XY; len: number }[] = [];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) { const t = (k + 0.5) / n; out.push({ p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], len: L / n }); }
  }
  return out;
}
/** Замын урт дагуух байрлал (м) → цэг ба чиглэл */
export function along(path: XY[], cum: number[], s: number): { p: XY; dir: XY } {
  const total = cum[cum.length - 1], d = Math.max(0, Math.min(total, s));
  let i = 1; while (i < cum.length - 1 && cum[i] < d) i++;
  const a = path[i - 1], b = path[i], L = cum[i] - cum[i - 1] || 1, t = (d - cum[i - 1]) / L;
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], dir: [(b[0] - a[0]) / L, (b[1] - a[1]) / L] };
}
export const cumulative = (path: XY[]) => path.reduce<number[]>((acc, p, i) => { acc.push(i ? acc[i - 1] + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0); return acc; }, []);
