import type { WindBuilding } from "./windBuildings";
import { inside } from "../polygons";

type Field = (x: number, y: number) => { u: number; v: number };
const still = { u: 0, v: 0 };
const cell = 64; // EPSG:3857 metres, approximately 43 ground metres here
const key = (i: number, j: number) => i * 1_000_000 + j;
const smooth = (x: number) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

// Wind-aligned envelope for steering and shelter. Use the actual footprint,
// including courtyards, for the impermeable region inside this envelope.
function obstacle(field: Field, building: WindBuilding, height: number) {
  const { height: h, rings } = building;
  if (!(h > 0 && height < 1.85 * h) || !rings[0]?.length) return;
  let x = 0, y = 0;
  const shell = rings[0];
  for (const p of shell) { x += p[0]; y += p[1]; }
  x /= shell.length; y /= shell.length;
  const { u, v } = field(x, y);
  const speed = Math.hypot(u, v);
  const dx = speed ? u / speed : 1, dy = speed ? v / speed : 0;
  let lo = Infinity, hi = -Infinity, left = Infinity, right = -Infinity;
  for (const p of shell) {
    const a = (p[0] - x) * dx + (p[1] - y) * dy;
    const b = (p[1] - y) * dx - (p[0] - x) * dy;
    lo = Math.min(lo, a); hi = Math.max(hi, a);
    left = Math.min(left, b); right = Math.max(right, b);
  }
  const depth = (hi - lo) / 2, width = (right - left) / 2;
  if (!(depth > 0 && width > 0)) return;
  x += (lo + hi) / 2 * dx - (left + right) / 2 * dy;
  y += (lo + hi) / 2 * dy + (left + right) / 2 * dx;
  const projectedHeight = h * Math.cosh(y / 6378137);
  const scale = Math.min(projectedHeight, 2 * width);
  const approach = 1.5 * scale + .45 * width;
  const reach = 5.5 * scale;
  const margin = .8 * scale;
  return { x, y, dx, dy, depth, width, approach, reach, margin,
    solid: height <= h, strength: 1 - smooth((height / h - 1) / .85), rings };
}

type Obstacle = NonNullable<ReturnType<typeof obstacle>>;

/** Approximate near-building wind for animated streamlines only. Lengths,
 * turning and shelter coefficients are visual assumptions, not a CFD solve.
 * The direction and the spatial bins are rebuilt once per input wind field. */
export function withBuildingWind(field: Field, buildings: readonly WindBuilding[], height: number): Field {
  const cells = new Map<number, Obstacle[]>();
  for (const building of buildings) {
    const o = obstacle(field, building, height);
    if (!o) continue;
    const { x, y, dx, dy, depth, width, reach, approach, margin } = o;
    const shift = (reach - approach) / 2;
    const halfLength = depth + (reach + approach) / 2;
    const halfWidth = width + margin + .12 * reach;
    const ex = Math.abs(dx) * halfLength + Math.abs(dy) * halfWidth;
    const ey = Math.abs(dy) * halfLength + Math.abs(dx) * halfWidth;
    const cx = x + shift * dx, cy = y + shift * dy;
    for (let i = Math.floor((cx - ex) / cell); i <= Math.floor((cx + ex) / cell); i++) {
      for (let j = Math.floor((cy - ey) / cell); j <= Math.floor((cy + ey) / cell); j++) {
        const k = key(i, j), bucket = cells.get(k);
        if (bucket) bucket.push(o);
        else cells.set(k, [o]);
      }
    }
  }
  if (!cells.size) return field;

  return (x, y) => {
    const base = field(x, y);
    const nearby = cells.get(key(Math.floor(x / cell), Math.floor(y / cell)));
    if (!nearby) return base;
    let shelter = 0, turn = 0, edge = 0;
    for (const o of nearby) {
      const along = (x-o.x) * o.dx + (y-o.y) * o.dy;
      const front = -along - o.depth, lee = along - o.depth;
      if (front >= o.approach || lee >= o.reach) continue;
      const cross = (y-o.y) * o.dx - (x-o.x) * o.dy;
      const side = Math.abs(cross) - o.width;
      const spread = .12 * Math.max(0, lee);
      if (side >= o.margin + spread) continue;
      if (o.solid && front <= 0 && lee <= 0 && side <= 0 && inside(o.rings, x, y)) return still;

      // Divert to the nearer end of the windward face, then gradually converge
      // behind the building. Preserve faster flow past the two outside edges.
      const split = Math.tanh(3 * cross / o.width);
      const near = o.strength * smooth(1 - side / o.margin);
      const pressure = near * smooth(1 - front / o.approach) * smooth(1 + front / (2 * o.depth));
      turn += 2.5 * split * pressure;
      shelter = Math.max(shelter, pressure * (.86 - .54 * Math.abs(split)));
      edge = Math.max(edge, near * smooth(1 - Math.abs(side) / o.margin)
        * smooth(1 - Math.max(front, lee) / o.margin));

      // Use the strongest overlapping deficit to avoid over-damping dense blocks.
      const wake = o.strength * smooth(1 - lee / o.reach) * smooth(1 + lee / (2 * o.depth))
        * smooth(1 - (side - spread + .45 * o.width) / (o.margin + .45 * o.width));
      shelter = Math.max(shelter, .82 * wake);
      turn -= .48 * split * wake;
    }
    if (!shelter && !turn && !edge) return base;
    const slope = 3 * Math.tanh(turn / 3);
    const multiplier = (1 - shelter) * (1 + .16 * edge) / Math.sqrt(1 + slope * slope);
    return { u: (base.u - slope * base.v) * multiplier, v: (base.v + slope * base.u) * multiplier };
  };
}
