import { AIR_BANDS } from "./airStore";
import { paintCalm, type CalmScene } from "./calm";
import { downwind, windAt, type PlumeCase, type Grid } from "./dispersion";
import type { HourGrid, Stove } from "./fields";

// Geographic metres shared by the source points, concentration raster and flow texture.
export const AIR_SCALE = Math.cos(47.92 * Math.PI / 180);
const clamp = (x: number) => Math.max(0, Math.min(1, x));
function smooth(x: number) {
  const a = clamp(x);
  return a * a * (3 - 2 * a);
}
const stops = AIR_BANDS.map(([value, hex]) => ({
  value, log: Math.log(value), rgb: [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)),
}));

/** The map is transparent at zero. Never modify samples used in the statistics. */
export function paintConcentration(pixels: Uint8ClampedArray, values: Float32Array, grid: Grid) {
  const { nx, ny } = grid;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const c = values[y * nx + x], p = ((ny - 1 - y) * nx + x) * 4;
    if (!(c > 0)) { pixels[p + 3] = 0; continue; }
    let b = 0;
    while (b + 1 < stops.length && c > stops[b + 1].value) b++;
    const a = stops[b], z = stops[Math.min(b + 1, stops.length - 1)];
    const t = a === z ? 0 : clamp((Math.log(c) - a.log) / (z.log - a.log));
    for (let k = 0; k < 3; k++) pixels[p + k] = a.rgb[k] + t * (z.rgb[k] - a.rgb[k]);
    const border = smooth(Math.min(x, y, nx - x - 1, ny - y - 1) / 10);
    pixels[p + 3] = 204 * (1 - Math.exp(-c / 32)) * border;
  }
}

// A repeating, smoothly interpolated noise texture. Its phase stays in ground
// coordinates even if the user pans, zooms or turns the map.
const size = 512, mask = size - 1;
let texture: Float32Array | undefined;
function turbulence() {
  if (texture) return texture;
  const data = new Float32Array(size * size);
  let seed = 1407;
  for (let scale = 64, weight = .65; scale >= 1; scale >>= 1, weight *= .61) {
    const n = size / scale;
    const values = Float32Array.from({ length: n * n }, () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return seed / 2147483648 - 1;
    });
    for (let y = 0; y < size; y++) {
      const j = Math.floor(y / scale), fy = smooth(y / scale - j);
      const row = j * n, next = ((j + 1) % n) * n;
      for (let x = 0; x < size; x++) {
        const i = Math.floor(x / scale), k = (i + 1) % n, fx = smooth(x / scale - i);
        const a = values[row + i] * (1 - fx) + values[row + k] * fx;
        const b = values[next + i] * (1 - fx) + values[next + k] * fx;
        data[y * size + x] += weight * (a * (1 - fy) + b * fy);
      }
    }
  }
  return texture = data;
}
const at = (noise: Float32Array, x: number, y: number) => noise[(Math.floor(y) & mask) * size + (Math.floor(x) & mask)];

// Slight diffusion of the visible haze only. The PM2.5 view uses the original grid.
function haze(values: Float32Array, nx: number) {
  const out = values.slice(), tmp = new Float32Array(out.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 1; i < out.length - 1; i++) tmp[i] = (out[i - 1] + 2 * out[i] + out[i + 1]) * .25;
    for (let i = nx; i < out.length - nx; i++) out[i] = (tmp[i - nx] + 2 * tmp[i] + tmp[i + nx]) * .25;
  }
  const ny = out.length / nx;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const i = y * nx + x;
    out[i] = (1 - Math.exp(-out[i] / 118)) * smooth(Math.min(x, y, nx - 1 - x, ny - 1 - y) / 10);
  }
  return out;
}

export type AirScene = {
  calm?: false; field: HourGrid; grid: Grid; sources: Stove[]; wind: PlumeCase; rate: number;
};
export type AirMapScene = AirScene | CalmScene;

export type StoveLayers = { gers: boolean; buildings: boolean };

// Only local chimney jets follow the structure layers. The field
// still represents all emissions, including sources on hidden layers.
export function visibleStacks(scene: AirScene, layers: StoveLayers): AirScene {
  if (layers.gers && layers.buildings) return scene;
  return { ...scene, sources: scene.sources.filter(s => s.ger ? layers.gers : layers.buildings) };
}

// Sample the original 20 m cell, never the composited colour or the visual haze.
export function sampleAir({ grid, field }: AirMapScene, x: number, y: number) {
  const i = Math.floor((x * AIR_SCALE - grid.x0) / grid.cell);
  const j = Math.floor((y * AIR_SCALE - grid.y0) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.ny) return null;
  return field.values[j * grid.nx + i];
}

export function makeRaster(scene: AirMapScene, pm: boolean) {
  const { field, grid } = scene, { nx, ny } = grid;
  const factor = pm || scene.calm ? 1 : 4;
  const canvas = document.createElement("canvas");
  canvas.width = nx * factor; canvas.height = ny * factor;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(canvas.width, canvas.height), buf = img.data;
  if (pm || scene.calm) {
    if (scene.calm) paintCalm(buf, field.values, grid);
    else paintConcentration(buf, field.values, grid);
    ctx.putImageData(img, 0, 0);
    return { canvas, animate: null };
  }
  const { wind } = scene;
  const density = haze(field.values, nx);
  const noise = turbulence(), [dx, dy] = downwind(wind.sector);
  const u = windAt(wind.u10, wind.wake.H, wind.cls);
  const cells: number[] = [];
  for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const i = y * nx + x;
    if (density[i] + density[i + 1] + density[i + nx] + density[i + nx + 1] > .012) cells.push(i);
  }
  // Move fine detail faster than the broad haze. Shadows and highlights
  // share the same density field; no particles outside the calculated plume.
  let lastTime = -1;
  function animate(time: number) {
    if (time === lastTime) return;
    lastTime = time;
    const d = u * time * 5;
    for (const i of cells) {
      const ix = i % nx, iy = (i - ix) / nx;
      for (let row = 0; row < factor; row++) {
        const y = iy * factor + row + factor / 2, v = (row + .5) / factor;
        const a = density[i] * (1 - v) + density[i + nx] * v;
        const b = density[i + 1] * (1 - v) + density[i + nx + 1] * v;
        let p = ((canvas.height - 1 - y) * canvas.width + ix * factor + factor / 2) * 4;
        for (let col = 0; col < factor; col++, p += 4) {
          const x = ix * factor + col + factor / 2;
          const mass = a + (b - a) * ((col + .5) / factor);
          const along = x * dx + y * dy - d, across = x * dy - y * dx;
          const curl = at(noise, along * .63 + 150, across * 1.2 + 70);
          const billow = at(noise, along + curl * 15, across * 1.7 + curl * 18);
          const fine = at(noise, along * 2.9 - d * .42, across * 4.7 + billow * 21);
          const n = .65 * billow + .35 * fine;
          const alpha = clamp(mass * (.86 + n * .76 + curl * .21));
          const light = 170 - 69 * alpha + 34 * fine - 38 * billow;
          buf[p] = light + 7 * mass;
          buf[p + 1] = light + 1;
          buf[p + 2] = light + 7 - 13 * mass;
          buf[p + 3] = 208 * alpha;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  return { canvas, animate };
}

/** Short, wispy streams from individual stacks. The tiles are drawn into the
 * same local wind frame, with a stable phase per building. */
export function makeWisps() {
  const noise = turbulence();
  const canvas = document.createElement("canvas");
  const w = 176, h = 80, count = 12;
  canvas.width = w; canvas.height = h * count;
  const ctx = canvas.getContext("2d")!, img = ctx.createImageData(w, h * count);
  let lastTime = -1;
  function update(time: number) {
    if (time === lastTime) return;
    lastTime = time;
    for (let n = 0; n < count; n++) for (let x = 0; x < w; x++) {
      const t = x / w, phase = x - time * 26 + n * 59;
      const curl = at(noise, phase * 2.85, 171 + n * 31);
      const eddy = Math.sin(.105 * phase + n) + .46 * Math.sin(.205 * phase + n * .62);
      // Turbulent displacement and width grow with distance from the flue.
      const center = h / 2 + (1 - Math.exp(-t * 6)) * (curl * 7 + eddy * 5);
      const width = 1.1 + Math.pow(t, .84) * (16 + 4 * curl + 2.8 * Math.sin(.168 * phase));
      const fade = smooth(x / 5) * (1 - smooth(t)) * (.8 + .2 * Math.sin(phase * .125 + n));
      for (let y = 0; y < h; y++) {
        const i = ((n * h + y) * w + x) * 4;
        const roll = at(noise, phase * 3.6 + 10 * curl, n * 17 + y * 5.6);
        const detail = at(noise, phase * 7.2 + roll * 14, n * 21 + y * 9 + curl * 11);
        const v = (y - center) / width + roll * .87 + detail * .34;
        const opacity = Math.exp(-v * v * .72) * fade * (.71 + roll * .52 + detail * .37) * smooth(Math.min(y, h - 1 - y) / 8);
        const light = 80 + detail * 47 - roll * 32 + 23 * Math.tanh(-v) + 50 * t;
        img.data[i] = light + 7; img.data[i + 1] = light + 3; img.data[i + 2] = light;
        img.data[i + 3] = 250 * opacity;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  return { canvas, update, count, w, h };
}
