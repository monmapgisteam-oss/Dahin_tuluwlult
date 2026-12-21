import { canEnter, carLen, signalLineGreen, type Car, type Network, type SignalPlan } from './engine';

type Clearance = {
  /** Хэрчмийн эхнээс саад хүртэлх проекцын зай. Арын бампер орц давсан бол сөрөг. */
  clear: number;
  speed: number;
  red: boolean;
};

const OPEN: Clearance = { clear: Infinity, speed: 0, red: false };
const BLOCKED: Clearance = { clear: 0, speed: 0, red: false };

/**
 * Бодит замд нэг чиглэлийн эгнээ бүр өөрийн шугамтай. Алхам эхлэх үеийн
 * саадыг хадгалж, богино холбогчийн цаадах цуваа, зогсох шугамыг харна.
 * Дагагчийн хагас урт, бамперын зайг хөдөлгүүр нэг удаа хасна.
 */
export function realClearance(net: Network, cars: readonly Car[], time: number, plan: SignalPlan, dt: number) {
  const { edges, nodes, unitsPerMeter } = net;
  const limits = new Array<Clearance | undefined>(edges.length);
  const leaders = new Array<Car | undefined>(edges.length);
  for (const car of cars) {
    if (car.done || car.dir !== 1) continue;
    const clear = car.s - carLen(car) * unitsPerMeter / 2;
    if (clear >= (limits[car.e]?.clear ?? Infinity)) continue;
    limits[car.e] = { clear, speed: car.v, red: false };
    leaders[car.e] = car;
  }
  for (const [ei, bars] of net.stopBars) {
    for (const b of bars) {
      if (b.dir !== 1 || b.s > (limits[ei]?.clear ?? Infinity)) continue;
      if (signalLineGreen(b.code, time, plan, b.j) && signalLineGreen(b.code, time + dt, plan, b.j)) continue;
      // Орц дээрх (s = 0) улаан шугам ч өмнөх хэрчмээс хамаарна.
      limits[ei] = { clear: b.s, speed: 0, red: true };
      leaders[ei] = undefined;
    }
  }

  /** Салаа сонгоогүй дараагийн уулзварт сул гарц байвал нэг дүүрсэн салаа бусдыг хаахгүй. */
  function ahead(ei: number): Clearance {
    const known = limits[ei];
    if (known) return known;
    // Саадгүй тойрог замаар буцаж ирвэл хайлтыг дуусгана.
    limits[ei] = OPEN;
    const edge = edges[ei];
    const arms = nodes[edge.b].out;
    let best: Clearance | undefined;
    let bestEdge = -1;
    for (const next of arms) {
      if (!canEnter(net, next, edge.b, ei)) continue;
      const candidate = ahead(next);
      if (candidate === OPEN) return OPEN;
      if (!best || candidate.clear > best.clear || (candidate.clear === best.clear && candidate.speed > best.speed)) {
        best = candidate;
        bestEdge = next;
      }
    }
    if (!best) return OPEN;
    const result = { clear: edge.length + best.clear, speed: best.speed, red: best.red };
    leaders[ei] = leaders[bestEdge];
    limits[ei] = result;
    return result;
  }

  return (c: Car, next: number, node: number): Clearance => {
    if (!canEnter(net, next, node, c.e)) return BLOCKED;
    const result = ahead(next);
    return leaders[next] === c ? OPEN : result;
  };
}
