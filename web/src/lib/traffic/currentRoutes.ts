import { edgeLanes, outHeading, type BoundaryEntry, type Car, type Network } from "./engine";
import { KTMS_COUNTS, type ktmsApproaches } from "./ktms";

type Route = ReadonlyMap<number, number>;
const direction = (edge: number, dir: 1 | -1) => edge * 2 + (dir === 1 ? 0 : 1);

/** Routes on the clipped UBHub pavement. Each orientation of a two-way road
 * is a distinct state, so the cost of an exit cannot include reversing. */
export function currentRoutes(net: Network, classes: number[], links: ReturnType<typeof ktmsApproaches>, hourly: number) {
  const { edges, nodes, unitsPerMeter: upm } = net;
  const portals = [...net.portalSet!];
  const arcs = edges.flatMap(({ a, b }, i) => [
    { from: a, to: b, edge: i }, { from: b, to: a, edge: i },
  ]);
  const preceding = arcs.map(({ from, to, edge }) => {
    if (edges[edge].oneway && edges[edge].a !== from) return [];
    const h = outHeading(edges[edge], from);
    const result: { state: number; turn: number }[] = [];
    for (const e of nodes[from].out) {
      const road = edges[e];
      if (e === edge || road.dup || road.a === to || road.b === to || (road.oneway && road.b !== from)) continue;
      const g = outHeading(road, from);
      const dot = h[0] * g[0] + h[1] * g[1];
      if (dot > Math.SQRT1_2) continue; // no turns sharper than 135 degrees
      result.push({ state: direction(e, road.b === from ? 1 : -1), turn: 1 + dot });
    }
    return result;
  });

  // Reverse shortest paths. One table serves all houses, one per destination
  // serves through trips. A queue revisits a state only when its cost drops.
  function towards(targets: number[], bus = false) {
    const cost = new Float64Array(arcs.length).fill(Infinity);
    const next = new Int32Array(arcs.length).fill(-1);
    const queue: number[] = [];
    const step = edges.map((e, i) => bus
      ? classes[i] <= 3 ? e.length / upm : Infinity
      : e.length / upm / (e.vlim ?? 8));
    arcs.forEach((arc, i) => {
      if (targets.includes(arc.to) && Number.isFinite(step[arc.edge])) {
        cost[i] = 0;
        queue.push(i);
      }
    });
    for (let i = 0; i < queue.length; i++) {
      const s = queue[i];
      const base = cost[s] + step[arcs[s].edge];
      for (const { state, turn } of preceding[s]) {
        const d = base + turn * (bus ? 12 : 3);
        if (d >= cost[state]) continue;
        cost[state] = d;
        next[state] = s;
        queue.push(state);
      }
    }
    function trace(start: number) {
      if (!Number.isFinite(cost[start])) return;
      const seen = new Set([arcs[start].from]);
      const path: number[] = [];
      for (let s = start; s >= 0; s = next[s]) {
        const a = arcs[s];
        if (seen.has(a.to)) return;
        seen.add(a.to);
        path.push(a.edge);
      }
      return path;
    }
    return { cost, trace };
  }

  function itinerary(path: number[]): Route {
    const route = new Map<number, number>();
    for (let i = 1; i < path.length; i++) route.set(path[i - 1], path[i]);
    return route;
  }

  // Follow the continuous west–east arterial, including the narrower
  // links through the divided junction. Buses enter only at the two ends.
  const main = portals.filter(n => nodes[n].out.some(e => classes[e] <= 1));
  main.sort((a, b) => nodes[a].x - nodes[b].x);
  const west = main[0], east = main[main.length - 1];
  if (main.length < 2) throw Error("Төв замын автобусны орц, гарц олдсонгүй");
  function busLine(from: number, to: number) {
    const table = towards([to], true);
    const path = nodes[from].out.filter(e => classes[e] <= 1)
      .map(e => table.trace(direction(e, edges[e].a === from ? 1 : -1))).find(p => p?.length);
    if (!path) throw Error("Төв замын автобусны маршрут тасарсан байна");
    return path;
  }
  const eastbound = busLine(west, east), westbound = busLine(east, west);
  net.busEdges = new Set([...eastbound, ...westbound]);
  net.noUTurns = true;
  const busRoutes = new Map([[west, itinerary(eastbound)], [east, itinerary(westbound)]]);
  const entries: BoundaryEntry[] = [];
  for (const n of portals) {
    // A side street meets the arterial at the eastern crop itself.
    const e = nodes[n].out.find(e => net.busEdges!.has(e)) ?? nodes[n].out[0];
    if (classes[e] > 3) continue; // residential accesses can serve homes, not through demand
    for (let ln = 0; ln < edgeLanes(edges[e]); ln++) {
      entries.push({ e, dir: edges[e].a === n ? 1 : -1, ln });
    }
  }

  const near = towards(portals);
  const home = arcs.map((_, i) => {
    const path = near.trace(i);
    return path && itinerary(path);
  });
  function fromHome(c: Car) {
    const e = edges[c.e], f = 2 * c.e, b = f + 1;
    const k = 1 / upm / (e.vlim ?? 8);
    const forward = home[f] ? near.cost[f] + (e.length - c.s) * k : Infinity;
    const backward = home[b] ? near.cost[b] + c.s * k : Infinity;
    c.dir = forward <= backward ? 1 : -1;
    c.route = home[c.dir === 1 ? f : b];
    return !!c.route;
  }

  const exits = portals.map(to => ({ to, ...towards([to]) }));
  // An outbound tunnel trip shares the entry edge in reverse. Match the
  // transition onto the ring so only inbound demand contributes to the count.
  function entryArm(route: Route) {
    for (const [id, arm] of links.entry) if (route.get(id >> 1) === links.outgoing[arm]) return arm;
    return -1;
  }
  const baseline = KTMS_COUNTS.map(() => 0);
  const choices = entries.map(entry => {
    const s = direction(entry.e, entry.dir);
    const origin = arcs[s].from;
    const options: { route: Route; weight: number; arm: number }[] = [];
    for (const exit of exits) {
      if (exit.to === origin) continue;
      const path = exit.trace(s);
      if (!path) continue;
      const a = nodes[origin], b = nodes[exit.to];
      const reach = Math.hypot(a.x - b.x, a.y - b.y) / upm;
      // Prefer direct cross-site travel to a short detour between adjacent portals.
      const seconds = exit.cost[s] + edges[entry.e].length / upm / (edges[entry.e].vlim ?? 8);
      const weight = Math.min(1, reach / 700) * (reach / seconds) ** 2;
      const route = itinerary(path);
      options.push({ route, weight, arm: entryArm(route) });
    }
    if (!options.length) throw Error("Гарц хүртэлх зам тасарсан байна");
    const total = options.reduce((a, b) => a + b.weight, 0);
    for (const o of options) {
      o.weight /= total;
      if (o.arm >= 0) baseline[o.arm] += hourly * o.weight;
    }
    return { options, bus: entry.ln === edgeLanes(edges[entry.e]) - 1 ? busRoutes.get(origin) : undefined };
  });

  // The peak count covers a larger catchment than the clipped model and
  // includes local trips. Blend part of the gap into through arrivals only.
  const peakBlend = .3, throughShare = .9;
  const extra = baseline.map((v, i) => v > 0 ? peakBlend * Math.max(0, throughShare * KTMS_COUNTS[i] / v - 1) : 0);
  const entrances = choices.map(({ options, bus }) => {
    const weights = options.map(o => ({ ...o, gain: o.weight * (extra[o.arm] ?? 0) }));
    const gain = weights.reduce((sum, o) => sum + o.gain, 0);
    return {
      bus, gain,
      choose: (rnd: number, peak = 0) => {
        let n = rnd * (1 + peak * gain);
        return (weights.find(o => (n -= o.weight + peak * o.gain) <= 0) ?? weights[0]).route;
      },
    };
  });
  const totalGain = entrances.reduce((sum, e) => sum + e.gain, 0);
  return { entries, entrances, fromHome, totalGain };
}
