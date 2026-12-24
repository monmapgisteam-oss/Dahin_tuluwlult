// Сэлбэ · Тохиромжтой байдал · suit/junctionStats.ts
import { canEnter, poseAt, SIGNAL_SNAP_M, type Car, type Network } from './engine';
import { speedBin } from './trafficSnapshot';
import { KTMS_CENTRE, type ktmsApproaches } from "./ktms";

type Hub = { id: number; x: number; y: number; name?: string };
type Approach = { hub: Hub; dir: 1 | -1; s: number };

export type JunctionStat = Hub & {
  queued: number;
  longestWait: number;
  congested: boolean;
};

export type JunctionReport = {
  total: number;
  congested: JunctionStat[];
  busiest: JunctionStat[];
};

// Симуляцын таамаг. Зогсох шугам, эсвэл уулзвар хүртэлх сүүлийн 60 м-ийг хэмжинэ.
// Нэг урт хүлээлтээр түгжрэл зарлахгүй. Босгыг машин бүр тусдаа давсан байх ёстой.
export const APPROACH_M = 60;
export const QUEUE_RULES = [{ cars: 3, seconds: 10 }, { cars: 6, seconds: 5 }] as const;

/** Геометрийн холбоосыг нэг удаа тогтооно. Хэмжилт нь камерын харах хүрээнээс үл хамаарна. */
export function makeJunctionMonitor(net: Network, ktms?: ReturnType<typeof ktmsApproaches>) {
  const u = net.unitsPerMeter;
  const reach = APPROACH_M * u;
  const lights: Hub[] = [];
  const byName = new Map<string, Hub>();
  let total = 0;
  // Нэг дохионы хэд хэдэн зогсох шугам, зэрэгцээ Т уулзвар нэг төвтэй.
  for (const { j, hub } of net.signalLines) {
    if (!hub || (j && byName.has(j))) continue;
    const [x, y] = hub;
    let light = lights.find(p => p.x === x && p.y === y);
    if (!light) {
      light = { id: ++total, x, y, name: j };
      lights.push(light);
    }
    if (j) byName.set(j, light);
  }
  function nearest(x: number, y: number, radius: number) {
    let best: Hub | undefined;
    for (const p of lights) {
      const d = Math.hypot(x - p.x, y - p.y);
      if (d <= radius) { best = p; radius = d; }
    }
    return best;
  }

  const arms = net.nodes.map(n => n.out.filter(ei => !net.edges[ei].dup));
  const at = new Map<number, Hub>();
  const points = net.edges.map((): Approach[] => []);
  for (const [ei, bars] of net.stopBars) {
    const e = net.edges[ei];
    if (e.dup) continue;
    for (const { j, s, dir } of bars) {
      if (!canEnter(net, ei, dir === 1 ? e.a : e.b)) continue;
      const p = poseAt(e, s);
      const hub = j ? byName.get(j) : nearest(p.x, p.y, reach);
      if (!hub) continue;
      points[ei].push({ hub, dir, s });
      const ni = dir === 1 ? e.b : e.a;
      const node = net.nodes[ni];
      // Урт шугамын алс үзүүрт дараагийн тусдаа уулзвар байж болно.
      if (Math.hypot(node.x - hub.x, node.y - hub.y) <= 30 * u) at.set(ni, hub);
    }
  }
  // Three physical merges serve a single named junction in the current view.
  if (ktms) {
    const circle = { id: ++total, name: "КТМС-ийн тойрог", x: KTMS_CENTRE[0], y: KTMS_CENTRE[1] };
    for (const key of ktms.entry.keys()) {
      const edge = net.edges[key >> 1];
      at.set(key & 1 ? edge.a : edge.b, circle);
    }
  }
  net.nodes.forEach(({ x, y }, ni) => {
    const edges = arms[ni];
    if (edges.length < 3 || at.has(ni)) return;
    if (!edges.some(ei => canEnter(net, ei, ni))) return;
    if (!edges.some(ei => canEnter(net, ei, net.edges[ei].a === ni ? net.edges[ei].b : net.edges[ei].a))) return;
    const light = nearest(x, y, SIGNAL_SNAP_M * u);
    if (light) { at.set(ni, light); return; }
    const hub = { id: ++total, x, y };
    at.set(ni, hub);
    if (net.signals.has(ni)) lights.push(hub);
  });

  // Зогсох шугамгүй бол орж буй урсгалыг зангилаа хүртэл тооцно.
  for (const [ni, hub] of at) {
    for (const ei of arms[ni]) {
      const e = net.edges[ei];
      const dir = e.b === ni ? 1 : -1;
      const from = dir === 1 ? e.a : e.b;
      if (at.get(from) === hub || !canEnter(net, ei, from)) continue;
      if (points[ei].some(p => p.dir === dir && p.hub === hub)) continue;
      points[ei].push({ hub, dir, s: dir === 1 ? e.length : 0 });
    }
  }

  // Богино хэсгээр таслагдсан замыг салаагүй бол арагш үргэлжлүүлнэ.
  const approaches = points.map(list => list.slice());
  points.forEach((list, edge) => {
    for (const point of list) {
      let { dir, s } = point;
      let ei = edge;
      while (true) {
        const e = net.edges[ei], from = dir === 1 ? e.a : e.b;
        const distance = dir === 1 ? s : e.length - s;
        if (distance > reach || at.has(from) || arms[from].length !== 2) break;
        const [a, b] = arms[from];
        ei = a === ei ? b : a;
        const prev = net.edges[ei];
        dir = prev.b === from ? 1 : -1;
        if (!canEnter(net, ei, dir === 1 ? prev.a : prev.b) || points[ei].some(p => p.dir === dir)) break;
        s = dir === 1 ? prev.length + distance : -distance;
        approaches[ei].push({ hub: point.hub, s, dir });
      }
    }
  });

  function sample(cars: readonly Car[], waitSeconds: (car: Car) => number): JunctionReport {
    const queues = new Map<Hub, { stat: JunctionStat; counts: number[] }>();
    for (const car of cars) {
      if (car.done || speedBin(car.v) !== 0) continue;
      let hub: Hub | undefined, closest = reach;
      // Нэг машинд зөвхөн урдах хамгийн ойр шугам хамаарна.
      for (const p of approaches[car.e]) {
        if (p.dir !== car.dir) continue;
        const d = (p.s - car.s) * p.dir;
        if (d < 0 || d > closest) continue;
        hub = p.hub;
        closest = d;
      }
      if (!hub) continue;
      let queue = queues.get(hub);
      if (!queue) {
        const stat = { ...hub, queued: 0, longestWait: 0, congested: false };
        queue = { stat, counts: QUEUE_RULES.map(() => 0) };
        queues.set(hub, queue);
      }
      const { stat, counts } = queue;
      const wait = waitSeconds(car);
      stat.queued++;
      stat.longestWait = Math.max(stat.longestWait, wait);
      QUEUE_RULES.forEach((rule, i) => {
        if (wait + 1e-9 >= rule.seconds && ++counts[i] >= rule.cars) stat.congested = true;
      });
    }
    const ranked = Array.from(queues.values(), q => q.stat)
      .sort((a, b) => b.queued - a.queued || b.longestWait - a.longestWait || a.id - b.id);
    return { total, congested: ranked.filter(j => j.congested), busiest: ranked.slice(0, 5) };
  }
  return { sample };
}
