import { canEnter, type Network } from './engine';

// Замын нэг уулзвар нь чиглэл тус бүрийг огтолсон хэд хэдэн зангилаанаас
// тогтдог. Хоёр үзүүрт нь тусдаа цуваа багтахгүй холбогчийг хамт чөлөөлнө.
const CONNECTOR_M = 18;
// Гэрлэн дохиогоор тусдаа зохицуулдаг урсгалуудад нэг автобус багтах
// зайтай бол дараагийн зогсох шугамыг тусад нь авч үзнэ.
const SIGNAL_CONNECTOR_M = 12;
const cache = new WeakMap<Network, number[]>();

export function realJunctions(net: Network): number[] {
  const cached = cache.get(net);
  if (cached) return cached;
  const group = net.nodes.map((_, i) => i);
  const signals = new Set(net.signals);
  for (const [ei, bars] of net.stopBars) {
    const e = net.edges[ei];
    if (bars.some(b => b.dir === 1 && e.length - b.s < 45 * net.unitsPerMeter)) signals.add(e.b);
  }
  const seen = new Set<number>();
  for (let i = 0; i < net.nodes.length; i++) {
    if (seen.has(i) || net.nodes[i].out.length < 3) continue;
    const queue = [i];
    seen.add(i);
    for (const node of queue) {
      group[node] = i;
      for (const ei of net.nodes[node].out) {
        const e = net.edges[ei];
        const other = e.a === node ? e.b : e.a;
        const reach = signals.has(node) || signals.has(other) ? SIGNAL_CONNECTOR_M : CONNECTOR_M;
        if (e.dup || e.length > reach * net.unitsPerMeter
          || seen.has(other) || net.nodes[other].out.length < 2) continue;
        seen.add(other);
        queue.push(other);
      }
    }
  }
  cache.set(net, group);
  return group;
}

/** Уулзварын дотор багтсан богино холбоос нь дангаараа гарах зай биш.
 * Ядаж нэг үргэлжлэх замд машины сүүл бүрэн багтах ёстой. */
export function canClearJunction(
  net: Network, groups: number[], first: number, fits: (edge: number) => boolean,
): boolean {
  const group = groups[net.edges[first].a];
  const seen = new Set<number>();
  function visit(i: number): boolean {
    const edge = net.edges[i];
    if (!fits(i)) return false;
    if (groups[edge.b] !== group || net.stopBars.has(i) || edge.length > CONNECTOR_M * net.unitsPerMeter) return true;
    if (seen.has(edge.b)) return false;
    seen.add(edge.b);
    let terminal = true;
    for (const next of net.nodes[edge.b].out) {
      if (!canEnter(net, next, edge.b, i)) continue;
      terminal = false;
      if (visit(next)) return true;
    }
    return terminal;
  }
  return visit(first);
}
