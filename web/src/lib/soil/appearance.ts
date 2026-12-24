import { SOIL_SCALE, type Field, type Pit, type When } from "./model";
import { SOIL_BANDS, SOIL_EARTH, type SoilState } from "./soilStore";

export type SoilScene = {
  field: Field; elevation: Float32Array | null; pits: Pit[]; when: When;
  history?: { year: number; gers: number[]; buildings: number[] };
};
type Frame = Partial<Record<When, SoilScene>> & { when: When };
let frame: Frame | null = null;
const listeners = new Set<() => void>();

export function publishSoil(next: Frame | null) {
  frame = next;
  listeners.forEach(notify => notify());
}
export function observeSoil(side: When | undefined, draw: (scene: SoilScene | null) => void) {
  const notify = () => draw(frame?.[side ?? frame.when] ?? null);
  listeners.add(notify);
  notify();
  return () => { listeners.delete(notify); };
}

// The probe and statistics use the original south-first, metre-based field, never display colours.
export function sampleSoil({ g, values }: Field, x: number, y: number) {
  const i = Math.floor((x * SOIL_SCALE - g.x0) / g.cell);
  const j = Math.floor((y * SOIL_SCALE - g.y0) / g.cell);
  return i >= 0 && j >= 0 && i < g.nx && j < g.ny ? values[j * g.nx + i] : null;
}

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));

// One colour for every whole kg/ha, interpolated between the same anchors as the legend.
function ramp(stops: string[]) {
  const colors = stops.map(rgb);
  return Array.from({ length: SOIL_BANDS.at(-1)![0] + 1 }, (_, v) => {
    const hi = Math.max(1, SOIL_BANDS.findIndex(([n]) => n >= v));
    const a = SOIL_BANDS[hi - 1][0], b = SOIL_BANDS[hi][0];
    return colors[hi - 1].map((c, i) => mix(c, colors[hi][i], clamp((v - a) / (b - a))));
  });
}
const earth = ramp(SOIL_EARTH), nitrogen = ramp(SOIL_BANDS.map(([, c]) => c));

// Fixed, tileable soil grain. Multiple scales break up the stain edges without moving
// them between frames. Neither this texture nor the terrain lighting changes the model.
const TILE = 512;
let grain: Float32Array | undefined;
function soilGrain() {
  if (grain) return grain;
  const noise = new Float32Array(TILE * TILE);
  let seed = 731;
  for (const step of [64, 32, 16, 8, 4, 2, 1]) {
    const n = TILE / step;
    const values = Float32Array.from({ length: n * n }, () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return (seed / 2147483648 - 1) * (step === 1 ? .36 : .26);
    });
    for (let y = 0; y < TILE; y++) {
      const j = Math.floor(y / step), dy = smooth(y / step - j), next = (j + 1) % n;
      for (let x = 0; x < TILE; x++) {
        const i = Math.floor(x / step), dx = smooth(x / step - i), right = (i + 1) % n;
        noise[y * TILE + x] += mix(mix(values[j*n+i], values[j*n+right], dx),
          mix(values[next*n+i], values[next*n+right], dx), dy);
      }
    }
  }
  return grain = noise;
}

function lighting({ elevation: z, field: { g } }: SoilScene) {
  if (!z) return null;
  const shade = new Float32Array(z.length);
  for (let j = 1; j < g.ny - 1; j++) for (let i = 1; i < g.nx - 1; i++) {
    const k = j * g.nx + i;
    const slope = (z[k + 1] - z[k - 1] + z[k - g.nx] - z[k + g.nx]) / (2 * g.cell);
    if (Number.isFinite(slope)) shade[k] = Math.max(-.25, Math.min(.25, slope * .56));
  }
  return shade;
}

export function paintSoil(pixels: Uint8ClampedArray, scene: SoilScene, display: SoilState["display"], scale: number) {
  const { values, g: { nx, ny } } = scene.field;
  const natural = display === "soil", palette = natural ? earth : nitrogen;
  const noise = natural ? soilGrain() : null, shade = natural ? lighting(scene) : null;
  const width = nx * scale, height = ny * scale;
  pixels.fill(0);
  for (let y = 0; y < height; y++) {
    const v = Math.max(0, (y + .5) / scale - .5);
    const j = Math.floor(v), dy = v - j, north = Math.min(ny - 1, j + 1) * nx;
    const row = (height - 1 - y) * width;
    for (let x = 0; x < width; x++) {
      const u = Math.max(0, (x + .5) / scale - .5);
      const i = Math.floor(u), dx = u - i, east = Math.min(nx - 1, i + 1);
      const a = j * nx + i, b = j * nx + east, c = north + i, d = north + east;
      const raw = mix(mix(values[a], values[b], dx), mix(values[c], values[d], dx), dy);
      if (raw < .5) continue;
      const texture = noise ? noise[(y % TILE) * TILE + x % TILE] : 0;
      const light = shade ? mix(mix(shade[a], shade[b], dx), mix(shade[c], shade[d], dx), dy) : 0;
      const level = raw * (1 + .24 * texture);
      const color = palette[Math.max(0, Math.min(palette.length - 1, Math.round(level)))];
      const brightness = 1 + light - .15 * texture;
      const k = 4 * (row + x);
      pixels[k] = color[0] * brightness;
      pixels[k+1] = color[1] * brightness;
      pixels[k+2] = color[2] * brightness;
      pixels[k+3] = natural ? 224 * (1 - Math.exp(-level / 125)) * (1 + .105 * texture)
        : 230 * smooth(clamp(raw / SOIL_BANDS[0][0]));
    }
  }
}

export function makeSoilRaster(scene: SoilScene, display: SoilState["display"]) {
  const { nx, ny } = scene.field.g;
  const scale = display === "soil" ? Math.max(1, Math.min(4, Math.floor(3072 / Math.max(nx, ny)))) : 1;
  const canvas = document.createElement("canvas");
  canvas.width = nx * scale;
  canvas.height = ny * scale;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(canvas.width, canvas.height);
  paintSoil(image.data, scene, display, scale);
  ctx.putImageData(image, 0, 0);
  return canvas;
}
