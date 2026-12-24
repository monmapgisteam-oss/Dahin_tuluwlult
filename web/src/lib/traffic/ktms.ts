import { carLen, MIN_GAP_M, subKey, TURN_SMOOTH_M, type Car, type Network, type Pt } from "./engine";
import { ktmsLanes } from "./ktmsLanes";
import type { TrafficDay } from "./diurnal";
import { speedBin } from "./trafficSnapshot";

export const KTMS_CENTRE: Pt = [11904625, 6094740];

// 2023-10-13, Sansar (KTMS), traffic control centre, report p.29,
// 07:30–08:30 counts stated in the text, not measured capacities or a live feed.
// https://mra.mn/wp-content/uploads/2024/08/e13ccb52-43a7-4901-99df-8502bd87f76a.pdf#page=29
// UBHub anchors run upstream from each merge. The last point is before
// the next upstream signal, so its queue isn't attributed to the roundabout.
const ARMS = [
  { name: "Б.Дорж", count: 2179, setback: 16, ring: [11904664,6094699],
    path: [[11904680,6094756],[11904749,6094707],[11904777,6094692],[11904869,6094625],
      [11904967,6094563],[11905015,6094527],[11905052,6094506]] },
  { name: "Дарь-Эх", count: 2110, setback: 14, ring: [11904603,6094798],
    path: [[11904573,6094762],[11904507,6094839],[11904178,6094984]] },
  { name: "Туннель", count: 1921, setback: 3, ring: [11904585,6094737],
    path: [[11904636,6094678],[11904656,6094618],[11904686,6094449],
      [11904693,6094383],[11904698,6094361],[11904712,6094244]] },
];

const key = (edge: number, dir: number) => 2 * edge + Number(dir < 0);

// Resolve directed links by endpoints rather than relying on the export order.
export function ktmsApproaches(net: Network) {
  const { nodes, edges, unitsPerMeter: u } = net;
  const inbound = new Map<number, { arm: number; upstream: number }>();
  const entry = new Map<number, number>(), circulating = new Map<number, number>();
  const near = (n: number, xy: number[]) => Math.hypot(nodes[n].x - xy[0], nodes[n].y - xy[1]) < 3 * u;
  function link(from: number[], to: number[]) {
    const i = edges.findIndex(e => near(e.a, from) && near(e.b, to) ||
      !e.oneway && near(e.b, from) && near(e.a, to));
    if (i < 0) throw Error("КТМС-ийн тойргийн замын холболтыг шалгана уу.");
    return key(i, near(edges[i].a, from) ? 1 : -1);
  }
  ARMS.forEach(({ path, ring }, arm) => {
    circulating.set(link(ring, path[0]), arm);
    let upstream = 0;
    for (let i = 1; i < path.length; i++) {
      const id = link(path[i], path[i-1]);
      if (i === 1) entry.set(id, arm);
      inbound.set(id, { arm, upstream });
      upstream += edges[id >> 1].length / u;
    }
  });
  net.lanePaths = ktmsLanes(net, KTMS_CENTRE, link);
  const distance = (c: Car) => (c.dir === 1 ? edges[c.e].length - c.s : c.s) / u;
  // Resolve the two possible movements at each entry. A route taking the
  // first exit uses the outer lane, a route going past it uses the inner.
  const [east, west, south] = ARMS;
  const outgoing = [link(east.path[0], west.ring), link(west.path[0], south.ring),
    link(south.path[0], east.ring)].map(id => id >> 1);
  const exits = [link(east.ring, east.path[1]), link(west.ring, west.path[1]),
    link(south.path[0], south.path[1])];
  const interior = new Set([...outgoing.map(i => key(i, 1)), ...circulating.keys()]);
  const exitLengths = exits.map(id => edges[id >> 1].length / u);
  const exitOf = (c: Car) => {
    if (c.route?.has(exits[0] >> 1)) return 0;
    if (c.route?.has(exits[1] >> 1)) return 1;
    return 2;
  };
  const continuous = new Set<number>();
  nodes.forEach(({ out }, node) => {
    if (out.filter(e => net.lanePaths!.has(subKey(e, 1)) || net.lanePaths!.has(subKey(e,-1))).length >= 2) {
      continuous.add(node);
    }
  });
  return { inbound, entry, circulating, distance, continuous, outgoing, interior, exits, exitOf, exitLengths };
}

type Approaches = ReturnType<typeof ktmsApproaches>;

// Full inbound stretches are longer than the general 60 m junction window.
// Count only actual stationary vehicles, never the opposing or circulating lanes.
export function ktmsSnapshot(links: Approaches, cars: readonly Car[]) {
  const arms = ARMS.map(({ name }) => ({ name, stopped: 0 }));
  for (const c of cars) {
    if (c.done || speedBin(c.v) !== 0) continue;
    const approach = links.inbound.get(key(c.e, c.dir));
    if (approach) arms[approach.arm].stopped++;
  }
  return { arms, stopped: arms.reduce((sum, arm) => sum + arm.stopped, 0) };
}

// Blend extra through trips into the existing daily profile at peak hours.
export const KTMS_COUNTS = ARMS.map(a => a.count);
export function ktmsLoad(day: TrafficDay, seconds: number) {
  const hour = ((seconds / 3600) % 24 + 24) % 24;
  const centres = day === "work" ? [8, 18.5] : [12.5, 16.5];
  const away = Math.min(...centres.map(c => Math.abs(c - hour)));
  const t = Math.max(0, Math.min(1, (away - 1) / 1.5));
  return 1 - t * t * (3 - 2*t);
}

/** Yield to visible traffic only. The two tunnel movements occupy opposite
 * sides of the splitter even though they share a vertex in the routing graph. */
export function roundabout(links: Approaches) {
  const ring = ARMS.map(() => [] as { first: number; last: number }[]);
  const reserved = new Float64Array(ARMS.length * 2);
  const gapAtEntry = (c: Car, i: number) => links.distance(c) - carLen(c) / 2 - ARMS[i].setback;
  return {
    continuous: links.continuous,
    // The divided road continues to the signal. Both queues must not pick
    // the same "freest" lane at every intermediate driveway.
    followsArm(c: Car, next: number, dir: number) {
      const a = links.inbound.get(key(c.e, -c.dir));
      return a != null && links.inbound.get(key(next, -dir))?.arm === a.arm;
    },
    approachLane(c: Car, edge: number, dir: number) {
      const approach = links.inbound.get(key(edge, dir));
      if (!approach || !c.route || !c.route.has(links.outgoing[approach.arm])) return;
      return Number(links.exitOf(c) === (approach.arm + 1) % ARMS.length);
    },
    update(cars: readonly Car[]) {
      for (const arm of ring) arm.length = 0;
      reserved.fill(0);
      for (const c of cars) {
        if (c.done) continue;
        const id = key(c.e, c.dir), i = links.circulating.get(id);
        // Only vehicles continuing past this entry have priority over it.
        if (i !== undefined && (!c.route || c.route.get(c.e) === links.outgoing[i])) {
          const d = links.distance(c), half = carLen(c) / 2, speed = Math.max(1, c.v);
          ring[i].push({ first: (d - ARMS[i].setback - half) / speed, last: (d + half + MIN_GAP_M) / speed });
        }
        // Keep space on the intended exit for every vehicle already inside.
        // Queues backing up from downstream signals must stay outside the ring.
        const arm = links.entry.get(id);
        const leaving = links.exits.indexOf(id);
        if (leaving < 0 && !links.interior.has(id) &&
            (arm === undefined || gapAtEntry(c, arm) >= MIN_GAP_M - 1e-5)) continue;
        const exit = leaving < 0 ? links.exitOf(c) : leaving;
        reserved[2 * exit + (c.ln ?? 0)] += carLen(c) + MIN_GAP_M;
      }
    },
    yieldGap(c: Car) {
      const i = links.entry.get(key(c.e, c.dir));
      if (i === undefined) return;
      const gap = gapAtEntry(c, i);
      if (gap < MIN_GAP_M - 1e-5) return;
      const exit = links.exitOf(c);
      const room = links.exitLengths[exit] - reserved[2 * exit + (c.ln ?? 0)];
      // A queue must also leave the exit curve free for cars turning past it.
      if (room < carLen(c) + 2 * MIN_GAP_M + TURN_SMOOTH_M) return gap;
      const enter = gap / Math.max(3, c.v);
      const clear = (links.distance(c) + carLen(c) / 2 + MIN_GAP_M) / Math.max(3, c.v);
      for (const { first, last } of ring[i]) {
        if (first < clear + 1 && last > enter - 1) return gap;
      }
    },
  };
}
