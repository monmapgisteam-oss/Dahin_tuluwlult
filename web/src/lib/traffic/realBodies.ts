import type { Car } from './engine';

type Pose = { x: number; y: number; ux: number; uy: number };
type Body = Pose & { car: Car; half: number; side: number; radius: number };

// Хоёр их биеийн дагуу, хөндлөн тэнхлэгийн аль нэг дээр завсар байвал
// огтлолцохгүй. Автобусны эргэж буй арын булан ч энд багтана.
function overlaps(a: Body, b: Body): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  const radius = a.radius + b.radius;
  if (dx * dx + dy * dy >= radius * radius) return false;
  const cos = Math.abs(a.ux * b.ux + a.uy * b.uy);
  const sin = Math.abs(a.ux * b.uy - a.uy * b.ux);
  return Math.abs(dx * a.ux + dy * a.uy) < a.half + b.half * cos + b.side * sin
    && Math.abs(dy * a.ux - dx * a.uy) < a.side + b.side * cos + b.half * sin
    && Math.abs(dx * b.ux + dy * b.uy) < b.half + a.half * cos + a.side * sin
    && Math.abs(dy * b.ux - dx * b.uy) < b.side + a.side * cos + a.half * sin;
}

/** Нэг алхамд машин бүрийн эхний байрлалыг хадгалж, баталгаажсан
 * хөдөлгөөнийг дараагийн машинаас өмнө бүртгэнэ. Замын дугаар хамаарахгүй. */
export function realBodies(
  unit: number, pose: (c: Car) => Pose, length: (c: Car) => number, width: (c: Car) => number,
) {
  const grid = new Map<number, Body[]>();
  const size = 12 * unit;
  let largest = 0;
  const cell = (x: number, y: number) => x * 1000003 + y;
  const key = (p: Pose) => cell(Math.floor(p.x / size), Math.floor(p.y / size));
  const body = (car: Car): Body => {
    const half = length(car) * unit / 2, side = width(car) * unit / 2;
    return { ...pose(car), car, half, side, radius: Math.hypot(half, side) };
  };
  const insert = (b: Body) => {
    largest = Math.max(largest, b.radius);
    const k = key(b);
    const list = grid.get(k);
    if (list) list.push(b);
    else grid.set(k, [b]);
  };
  const free = (b: Body) => {
    const r = largest + b.radius;
    for (let x = Math.floor((b.x - r) / size); x <= Math.floor((b.x + r) / size); x++) {
      for (let y = Math.floor((b.y - r) / size); y <= Math.floor((b.y + r) / size); y++) {
        const near = grid.get(cell(x, y));
        if (!near) continue;
        for (const other of near) {
          if (b.car !== other.car && overlaps(b, other)) return false;
        }
      }
    }
    return true;
  };

  function add(c: Car) {
    const b = body(c);
    insert(b);
    return b;
  }

  function advance(start: Body): boolean {
    const end = body(start.car);
    if (!free(end)) return false;
    // Том алхам, огцом эргэлтэд хоёр төлөвийн хоорондох замыг ч шалгана.
    const dx = end.x - start.x, dy = end.y - start.y;
    const cos = start.ux * end.ux + start.uy * end.uy;
    const sin = start.ux * end.uy - start.uy * end.ux;
    const sweep = Math.hypot(dx, dy) + start.radius * Math.abs(sin);
    if (sweep > 0.65 * unit || cos < 0.99) {
      const angle = Math.atan2(sin, cos);
      const steps = Math.ceil((Math.hypot(dx, dy) + start.radius * Math.abs(angle)) / (0.5 * unit));
      for (let j = 1; j < steps; j++) {
        const f = j / steps, a = Math.cos(angle * f), b = Math.sin(angle * f);
        if (!free({ ...start, x: start.x + f * dx, y: start.y + f * dy,
          ux: start.ux * a - start.uy * b, uy: start.uy * a + start.ux * b })) return false;
      }
    }
    const bucket = grid.get(key(start))!;
    bucket.splice(bucket.indexOf(start), 1);
    insert(end);
    return true;
  }

  return { add, fits: (c: Car) => free(body(c)), advance };
}
