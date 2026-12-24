import { AIR_SCALE } from "./appearance";
import type { createWindField } from "./windField";

export const WIND_COLORS = ["#68bcd8", "#008da7", "#1664c4", "#5140b8", "#802d9d"];
const PALETTE = Array.from({ length: 101 }, (_, i) => {
  const k = i / 25, j = Math.min(Math.floor(k), 3);
  const rgb = [1, 3, 5].map(p => {
    const a = parseInt(WIND_COLORS[j].slice(p,p+2),16), b = parseInt(WIND_COLORS[j+1].slice(p,p+2),16);
    return Math.round(a + (b - a) * (k - j));
  });
  return "#" + rgb.map(c => c.toString(16).padStart(2, "0")).join("");
});

export type Position = { x: number; y: number };
export type Trail = { xy: Float32Array; first: number; last: number; speed: number; seed: number; color: string; opacity: number };
type Field = ReturnType<typeof createWindField>;
export const STEPS = 24;

// Integrate from the seed in both directions. Equal time increments keep motion
// faster on exposed ridges. Each projected vertex has its own ground elevation.
export function traceWind(field: Field, seed: Position, metresPerPixel: number,
  project: (x: number, y: number) => Position | null, phase: number, opacity: number,
  blocked?: (x: number, y: number, x1: number, y1: number) => boolean): Trail | null {
  const { u, v } = field(seed.x, seed.y);
  const speed = Math.hypot(u, v);
  if (!(speed > .01 && metresPerPixel > 0 && Number.isFinite(metresPerPixel))) return null;
  const dt = 8 * metresPerPixel / (AIR_SCALE * speed);
  const xy = new Float32Array((STEPS + 1) * 2);
  const mid = STEPS / 2, centre = project(seed.x, seed.y);
  if (!centre || !Number.isFinite(centre.x + centre.y)) return null;
  xy[2*mid] = centre.x; xy[2*mid+1] = centre.y;
  let first = mid, last = mid;
  for (const dir of [-1, 1]) {
    let { x, y } = seed;
    const step = dt * dir;
    for (let i = mid + dir; i >= 0 && i <= STEPS; i += dir) {
      const a = field(x, y);
      if (a.u === 0 && a.v === 0) break;
      const b = field(x + step * a.u / 2, y + step * a.v / 2);
      const local = Math.hypot(b.u, b.v);
      if (local < .01) break;
      // Keep samples close together when leaving a sheltered cell. End just
      // this half of the streamline if the next step would cross a wall.
      const delta = step * Math.min(1, 1.4 * speed / local);
      const nextX = x + delta * b.u, nextY = y + delta * b.v;
      if (blocked?.(x, y, nextX, nextY)) break;
      x = nextX; y = nextY;
      const pt = project(x, y);
      if (!pt || !Number.isFinite(pt.x + pt.y)) return null;
      xy[2*i] = pt.x; xy[2*i+1] = pt.y;
      if (dir < 0) first = i;
      else last = i;
    }
  }
  if (last-first < 3) return null;
  return { xy, first, last, speed, opacity, seed: phase, color: PALETTE[Math.min(100, Math.round(speed * 10))] };
}

function point(t: Trail, f: number, axis: number) {
  const i = Math.min(STEPS - 1, Math.floor(f)), p = i*2 + axis;
  return t.xy[p] + (t.xy[p+2] - t.xy[p]) * (f - i);
}

// Limit the *visible* length in screen pixels even on a steeply tilted scene.
export function trailStart(t: Trail, head: number) {
  let remaining = Math.min(23, 11 + t.speed * 2.2);
  let cursor = head;
  while (cursor > t.first) {
    const prev = Math.ceil(cursor) - 1;
    const dx = point(t, cursor, 0) - t.xy[prev*2], dy = point(t, cursor, 1) - t.xy[prev*2+1];
    const span = Math.hypot(dx, dy);
    if (span >= remaining) return cursor - (cursor - prev) * remaining / span;
    remaining -= span;
    cursor = prev;
  }
  return t.first;
}

export function paintWind(ctx: CanvasRenderingContext2D, paths: Trail[], time: number) {
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const t of paths) {
    // Animation speed is magnified for readability at district scale.
    const head = (time * 1.85 * t.speed + t.seed * STEPS) % STEPS;
    const alpha = t.opacity * Math.min(1, (head-t.first) / 2, (t.last-head) / 2);
    if (alpha < .035) continue;
    const tail = trailStart(t, head);
    const x = point(t, head, 0), y = point(t, head, 1);
    const tx = point(t, tail, 0), ty = point(t, tail, 1);
    if ((x-tx)**2 + (y-ty)**2 < 9) continue;
    const g = ctx.createLinearGradient(tx, ty, x, y);
    g.addColorStop(0, t.color + "00");
    g.addColorStop(.88, t.color); g.addColorStop(1, t.color);
    ctx.beginPath(); ctx.moveTo(tx, ty);
    for (let k = Math.floor(tail) + 1; k < head; k++) {
      const end = Math.min(k + .5, head);
      ctx.quadraticCurveTo(t.xy[2*k], t.xy[2*k+1], point(t, end, 0), point(t, end, 1));
    }
    ctx.lineTo(x, y);
    ctx.globalAlpha = alpha * .28; ctx.lineWidth = 3.1; ctx.strokeStyle = "#f6ffff"; ctx.stroke();
    ctx.globalAlpha = alpha; ctx.strokeStyle = g; ctx.lineWidth = 1.65; ctx.stroke();
  }
  ctx.globalAlpha = 1;
}
