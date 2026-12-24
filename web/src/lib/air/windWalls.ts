import type { WindBuilding } from "./windBuildings";
import type { Position } from "./streamlines";

// A step can skip an entire thin building at district scale. Test the segment,
// not just the two endpoints. Only walls reaching this wind level can block it.
type Edge = { x: number; y: number; dx: number; dy: number };
const TILE = 64;
const key = (col: number, row: number) => col + row * 1_000_000;
const cell = (v: number) => Math.floor(v / TILE);

export function wallIntersections(buildings: readonly WindBuilding[]) {
  const grid = new Map<number, Edge[]>();
  let minCol = Infinity, minRow = Infinity, maxCol = -Infinity, maxRow = -Infinity;
  for (const { rings } of buildings) for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x, y] = ring[j], [x1, y1] = ring[i];
      if (x === x1 && y === y1) continue;
      const edge = { x, y, dx: x1-x, dy: y1-y };
      const left = cell(Math.min(x,x1)), right = cell(Math.max(x,x1));
      const bottom = cell(Math.min(y,y1)), top = cell(Math.max(y,y1));
      minCol = Math.min(minCol, left); maxCol = Math.max(maxCol, right);
      minRow = Math.min(minRow, bottom); maxRow = Math.max(maxRow, top);
      for (let r = bottom; r <= top; r++) {
        for (let c = left; c <= right; c++) {
          const id = key(c,r), bucket = grid.get(id);
          if (bucket) bucket.push(edge);
          else grid.set(id, [edge]);
        }
      }
    }
  }
  return (x: number, y: number, x1: number, y1: number) => {
    // A single step may span kilometres when zoomed out. Only query occupied bounds.
    const left = Math.max(minCol, cell(Math.min(x,x1))), right = Math.min(maxCol, cell(Math.max(x,x1)));
    const bottom = Math.max(minRow, cell(Math.min(y,y1))), top = Math.min(maxRow, cell(Math.max(y,y1)));
    if (left > right || bottom > top) return false;
    const dx = x1 - x, dy = y1 - y;
    for (let r = bottom; r <= top; r++) for (let c = left; c <= right; c++) {
      const bucket = grid.get(key(c,r));
      if (!bucket) continue;
      for (const e of bucket) {
        const det = dx*e.dy - dy*e.dx;
        if (Math.abs(det) < 1e-10) continue;
        const t = ((e.x-x)*e.dy - (e.y-y)*e.dx) / det;
        if (t < 0 || t > 1) continue;
        const s = ((e.x-x)*dy - (e.y-y)*dx) / det;
        if (s >= 0 && s <= 1) return true;
      }
    }
    return false;
  };
}

// The wind canvas is drawn over ArcGIS. Mask the projected walls and roof
// as well, so a path behind a foreground tower never paints onto its facade.
export function wallMask(width: number, height: number, buildings: readonly WindBuilding[],
  project: (x: number, y: number, z: number) => Position | null) {
  const mask = document.createElement("canvas");
  mask.width = width;
  mask.height = height;
  const ctx = mask.getContext("2d")!;
  ctx.lineWidth = 1.6;
  ctx.lineJoin = "round";
  for (const b of buildings) {
    const roof = new Path2D();
    for (const ring of b.rings) {
      const base: Position[] = [], top: Position[] = [];
      for (const [x, y] of ring) {
        const bottom = project(x, y, 0), upper = project(x, y, b.height);
        if (!bottom || !upper) break;
        base.push(bottom); top.push(upper);
      }
      if (top.length !== ring.length || top.length < 3) continue;
      roof.moveTo(top[0].x, top[0].y);
      for (let i = 0, j = top.length-1; i < top.length; j = i++) {
        roof.lineTo(top[i].x, top[i].y);
        ctx.beginPath();
        ctx.moveTo(base[j].x, base[j].y);
        ctx.lineTo(base[i].x, base[i].y);
        ctx.lineTo(top[i].x, top[i].y);
        ctx.lineTo(top[j].x, top[j].y);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      roof.closePath();
    }
    ctx.fill(roof, "evenodd");
    ctx.stroke(roof);
  }
  return mask;
}
