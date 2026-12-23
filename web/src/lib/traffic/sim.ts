// Замын хөдөлгөөний симуляцийн жолоодлого — Сэлбэ төслийн микросимуляцийн хөдөлгүүр (./engine) дээр.
// Одоо: analysis/ubhub_traffic.py. Төлөвлөлт: analysis/13_traffic.py. Эрэлт (params.json → traffic, ТААМАГЛАЛ):
//   • оргил цагт өрх бүрээс carsPerHh × peakShare машин гарч, хамгийн ойрын гол замын гарц руу явна
//   • гол замын орц бүрээс throughPerEntryH машин/цаг дамжин өнгөрнө (тооллогын өгөгдөл байхгүй)
// Хэмжилт: тогтворжуулалтын дараах measureS секундэд дундаж хурд, зогссон хувь, гарах хугацаа, ирмэг бүрийн хурд.
import { P } from "../config";
import ubhub from "@/config/ubhub.json";
import { boundaryEntries, buildNetwork, carLen, carPose, carWidth, edgeLanes, isBus, MIN_GAP_M, poseAt, spawnCar, spawnCarAt, spawnTable, stepCars, subKey, subSteps, VEHICLE_TYPES,
  type BoundaryEntry, type Car, type EdgeAttrs, type Network, type Pt, type SpawnTable } from "./engine";
import { currentRoutes } from "./currentRoutes";
import { dayFactor, type TrafficDay } from "./diurnal";
import { speedBin } from "./trafficSnapshot";

const T = P.traffic;
const { frame } = ubhub;
export const CLS = T.cls as { k: string; label: string; lanes: number; kmh: number }[];
export type NetFile = {
  name: string; upm: number; hh: number; portals: Pt[];
  edges: { p: Pt[]; c: number; h: number; laneWidthM?: number; clearanceDm?: number[]; oneway?: boolean }[];
  alt?: Record<string, { hh: number; h: number[] }>;
};
export type Net = { key: string; file: NetFile; net: Network; entries: BoundaryEntry[]; routes?: ReturnType<typeof currentRoutes> };
const cache = new Map<string, Promise<Net>>();
export function loadNet(key: string): Promise<Net> {
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      const r = await fetch(`/traffic/plans/${key}.json`); if (!r.ok) throw new Error(`/traffic/plans/${key}.json ${r.status}`);
      const file = (await r.json()) as NetFile;
      const attrs: EdgeAttrs[] = file.edges.map((e) => ({
        lanes: e.oneway ? 2 : CLS[e.c].lanes, oneway: e.oneway,
        laneWidthM: e.laneWidthM, vlim: CLS[e.c].kmh / 3.6,
      }));
      const net = buildNetwork(file.edges.map((e) => e.p), { unitsPerMeter: file.upm, attrs });
      const ps = new Set<number>();
      const current = key === "now-ubhub";
      net.nodes.forEach((n, i) => { if ((current || n.out.length === 1) && file.portals.some((q) => Math.abs(q[0] - n.x) < 2 && Math.abs(q[1] - n.y) < 2)) ps.add(i); });
      net.portalSet = ps;
      const routes = current ? currentRoutes(net, net.edges.map(e => file.edges[e.src].c)) : undefined;
      return { key, file, net, routes, entries: routes?.entries ?? boundaryEntries(net) };
    })();
    cache.set(key, p); p.catch(() => cache.delete(key));
  }
  return p;
}
/** Ирмэг бүрийн өрхийн нягтралаар төрөх магадлалын хүснэгт (эх шугамын өрхийг уртаар нь хуваана). */
function demandTable(n: Net, h: number[]): SpawnTable {
  const len = new Float64Array(n.file.edges.length);
  for (const e of n.net.edges) len[e.src] += e.length;
  let max = 0; const dens = n.net.edges.map((e) => { const d = len[e.src] > 0 ? h[e.src] / len[e.src] : 0; if (d > max) max = d; return d; });
  n.net.edges.forEach((e, i) => { e.baseLoad = max > 0 ? dens[i] / max : 0; });
  return spawnTable(n.net, 0, 0);
}
const rng = (seed: number) => () => { let t = (seed += 0x6d2b79f5); t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const busShare = VEHICLE_TYPES.find(t => t.key === "bus")!.mix;

export type Stats = { cars: number; kmh: number; stopped: number; slow: number; tripMin: number | null; tripsH: number; genH: number; waiting: number };
/** Нэг тохиолдол: сүлжээ + өрхийн эрэлт. step() нь симуляцийн цагийг урагшлуулж, машин төрүүлж, гарсныг хасна. */
export class Sim {
  cars: Car[] = []; t = 0; readonly net: Network;
  private tbl: SpawnTable; private rnd: () => number; private due = 0; private dueIn: number[]; private pending = 0;
  private lamHome: number; private lamIn: number;
  private busDue: number[];
  private daily?: { day: TrafficDay; start: number };
  setDay(day: TrafficDay, start: number) { this.daily = { day, start }; }
  // хэмжилт
  private mT = 0; private sumV = 0; private nV = 0; private nStop = 0; private nSlow = 0; private trips = 0; private tripS = 0; private born = 0;
  edgeV: Float64Array; edgeN: Float64Array;
  constructor(readonly n: Net, readonly hh: number, h: number[], seed = 7, homeFactor = 1) {
    this.net = n.net; this.tbl = demandTable(n, h); this.rnd = rng(seed);
    if (!(homeFactor>0 && homeFactor<=1)) throw new Error("Гэрээс гарах эрэлтийн хувь буруу");
    this.lamHome = (hh * T.carsPerHh * T.peakShare * homeFactor) / 3600; this.lamIn = T.throughPerEntryH / 3600;
    this.dueIn = n.entries.map(() => n.routes ? this.rnd() : 0);
    this.busDue = n.entries.map(() => .5);
    this.edgeV = new Float64Array(n.net.edges.length); this.edgeN = new Float64Array(n.net.edges.length);
  }
  /** Тухайн эгнээнд шинэ машин багтах уу (давхцахгүй) */
  private fits(c: Car): boolean {
    const upm = this.net.unitsPerMeter, key = subKey(c.e, c.dir, c.ln ?? 0), half = (carLen(c) / 2 + MIN_GAP_M) * upm, len = this.net.edges[c.e].length;
    if (len >= half * 2.5 && (c.s < half || c.s > len - half)) return false;
    for (const o of this.cars) if (subKey(o.e, o.dir, o.ln ?? 0) === key && Math.abs(o.s - c.s) < half + (carLen(o) / 2) * upm) return false;
    return true;
  }
  resetStats() { this.mT = this.sumV = this.nV = this.nStop = this.nSlow = this.trips = this.tripS = this.born = 0; this.edgeV.fill(0); this.edgeN.fill(0); }
  step(dt: number, observe?: (cars: readonly Car[], seconds: number) => void) {
    for (const h of subSteps(dt)) {
      this.t += h; this.mT += h;
      const demand = this.daily ? dayFactor(this.daily.day, this.daily.start + this.t) : 1;
      // Selbe estimates simultaneous vehicles as 5% of the hour's volume.
      // Keep origins separate so a slow approach cannot fill the whole map.
      let homes = Infinity, places = Infinity;
      if (this.n.routes) {
        const target = 3600 * .05 * demand;
        homes = Math.round(this.lamHome * target);
        places = Math.round(this.lamIn * this.n.entries.length * target);
        for (const c of this.cars) if (c.leaving) homes--; else places--;
      }
      // гэрээс гарах машин
      this.due += this.lamHome * h * demand;
      while (this.due >= 1) { this.due--; this.pending++; this.born++; }
      for (let tries = Math.min(this.pending, 6) * 3; tries > 0 && this.pending > 0 && homes > 0; tries--) {
        const c = spawnCar(this.net, this.tbl, this.rnd, !this.n.routes);
        if (!c || (this.n.routes && !this.n.routes.fromHome(c)) || !this.fits(c)) continue;
        c.leaving = true; c.bornT = this.t; c.v = 0; this.cars.push(c); this.pending--; homes--;
      }
      // гол замаар дамжих урсгал
      this.n.entries.forEach((en, i) => {
        if (places <= 0) return;
        this.dueIn[i] += this.lamIn * h * demand * (0.6 + 0.8 * this.rnd());
        if (this.dueIn[i] < 1) return;
        const source = this.n.routes?.entrances[i];
        // Count a scheduled bus in the existing main-road flow, on the outer lane.
        const share = source?.bus ? busShare * edgeLanes(this.net.edges[en.e]) : 0;
        const bus = this.busDue[i] + share >= 1;
        const c = spawnCarAt(this.net, en, this.rnd, source ? (bus ? "bus" : "car") : undefined);
        if (!this.fits(c)) return;
        if (source) {
          this.busDue[i] += share - Number(bus);
          c.route = bus ? source.bus : source.choose(this.rnd());
        }
        this.dueIn[i]--; this.cars.push(c); places--;
      });
      stepCars(this.net, this.cars, h, this.rnd, this.t);
      let k = 0;
      for (const c of this.cars) {
        if (c.done) { if (c.leaving && c.bornT != null) { this.trips++; this.tripS += this.t - c.bornT; } continue; }
        this.cars[k++] = c;
        const b = speedBin(c.v); this.sumV += c.v * h; this.nV += h; if (b === 0) this.nStop += h; else if (b === 1) this.nSlow += h;
        this.edgeV[c.e] += c.v * h; this.edgeN[c.e] += h;
      }
      this.cars.length = k;
      observe?.(this.cars, h);
    }
  }
  stats(): Stats {
    const hours = this.mT / 3600 || 1;
    return { cars: this.cars.length, kmh: this.nV ? (this.sumV / this.nV) * 3.6 : 0, stopped: this.nV ? (this.nStop / this.nV) * 100 : 0, slow: this.nV ? (this.nSlow / this.nV) * 100 : 0,
      tripMin: this.trips ? this.tripS / this.trips / 60 : null, tripsH: this.trips / hours, genH: this.born / hours, waiting: this.pending };
  }
  // Нарийн эргэлт дээр тэнхлэгээс хашлага хүртэлх зайгаар машины хажуу тийш шилжих хэмжээг хязгаарлана.
  private position(c: Car) {
    const p = carPose(this.net, c), edge = this.net.edges[c.e];
    const radii = this.n.file.edges[edge.src].clearanceDm;
    if (!radii) return p;
    const t = Math.max(0, Math.min(1, c.s / edge.length)) * (radii.length - 1);
    const i = Math.min(Math.floor(t), radii.length - 2);
    const radius = (radii[i] + (radii[i + 1] - radii[i]) * (t - i)) / 10;
    // Reserve 15 cm for the curb between the 1.5 m profile samples.
    const limit = Math.max(0, radius - carWidth(c) / 2 - .15) * this.net.unitsPerMeter;
    const a = poseAt(edge, c.s), dx = p.x - a.x, dy = p.y - a.y;
    const d = Math.hypot(dx, dy);
    const k = d > limit ? limit / d : 1;
    // A lane can intersect the map crop a little before its centreline does.
    return { ...p,
      x: Math.min(frame.xmax, Math.max(frame.xmin, a.x + dx * k)),
      y: Math.min(frame.ymax, Math.max(frame.ymin, a.y + dy * k)),
    };
  }
  /** Байрлал, чиглэл, хэмжээсийг нэг координатын системд (EPSG:3857) өгнө. */
  poses() {
    const unit = this.net.unitsPerMeter;
    return this.cars.map(c => ({
      ...this.position(c), length: carLen(c) * unit, width: carWidth(c) * unit, bus: isBus(c), bin: speedBin(c.v),
    }));
  }
}

/** Хурд / хязгаар → түвшин (гудамж, машин хоёрт ижил) */
export const speedClass = (ratio: number): 0 | 1 | 2 => (ratio < 0.4 ? 0 : ratio < 0.7 ? 1 : 2);
export const SPEED_COLOR = ["#ef4444", "#facc15", "#16b76a"], IDLE_COLOR = "#94a3b8";
export type CaseId = "now" | "dense" | "plan";
export const CASES: { id: CaseId; label: string; note: string }[] = [
  { id: "now", label: "Одоо", note: "UBHub зам · одоогийн өрх" },
  { id: "plan", label: "Төлөвлөсөн", note: "шинэ гудамж · ирээдүйн өрх" },
];
/** Хувилбар, ээлж, нөөц газар, давхрын өөрчлөлтөөс ижил эрэлттэй хоёр сүлжээ сонгоно. */
export function trafficKey(o: import("../model").ScenOpt) {
  return `${o.id}_${o.maxPhase}${o.useVacant ? "_v" : ""}${o.floorDelta ? ":" + o.floorDelta : ""}`;
}
export async function makeSim(id: CaseId, scen: string, seed = 7, homeFactor = 1): Promise<Sim> {
  // The planning batch explicitly requests "now" for its paired baseline and dense demand.
  const key = id === "plan" ? scen.split(":")[0] : id === "now" && scen !== "now" ? "now-ubhub" : "now";
  const n = await loadNet(key);
  if (id === "dense" || (id === "plan" && scen.includes(":"))) {
    const alt = n.file.alt?.[scen];
    if (!alt) throw new Error(`Энэ тохиргооны эрэлт олдсонгүй (${scen})`);
    return new Sim(n, alt.hh, alt.h, seed, homeFactor);
  }
  return new Sim(n, n.file.hh, n.file.edges.map((e) => e.h), seed, homeFactor);
}
export type Result = Stats & { id: CaseId; hh: number; km: number; served: number; kmhRange: [number, number]; runs: number; edge: { p: Pt[]; kmh: number | null; lim: number; c: number }[] };
const SEEDS = [7, 19, 31];
/** Тогтворжуулаад хэмжинэ (UI-г түгжихгүйгээр хэсэгчлэн). Санамсаргүй тооны гурван эхлэлээр давтаж дундажлана. */
export async function measure(id: CaseId, scen: string, onProgress?: (share: number) => void, cancelled?: () => boolean, homeFactor = 1): Promise<Result> {
  const total = T.warmS + T.measureS, runs: Stats[] = []; let first: Sim | null = null;
  for (const [k, seed] of SEEDS.entries()) {
    const sim = await makeSim(id, scen, seed, homeFactor); let warm = true;
    while (sim.t < total) {
      if (cancelled?.()) throw new Error("Тооцоог цуцалсан");
      const t0 = performance.now();
      while (sim.t < total && performance.now() - t0 < 30) { if (warm && sim.t >= T.warmS) { sim.resetStats(); warm = false; } sim.step(1); }
      onProgress?.((k + sim.t / total) / SEEDS.length); await new Promise((r) => setTimeout(r, 0));
    }
    runs.push(sim.stats()); first ??= sim;
  }
  const sim = first!, upm = sim.net.unitsPerMeter, avg = (f: (s: Stats) => number) => runs.reduce((a, s) => a + f(s), 0) / runs.length;
  const trip = runs.filter((s) => s.tripMin != null);
  const st: Stats = { cars: Math.round(avg((s) => s.cars)), kmh: avg((s) => s.kmh), stopped: avg((s) => s.stopped), slow: avg((s) => s.slow), tripMin: trip.length ? trip.reduce((a, s) => a + s.tripMin!, 0) / trip.length : null,
    tripsH: avg((s) => s.tripsH), genH: avg((s) => s.genH), waiting: Math.round(avg((s) => s.waiting)) };
  return { ...st, id, hh: sim.hh, km: sim.net.edges.reduce((s, e) => s + e.length, 0) / upm / 1000, served: (st.tripsH / (st.genH || 1)) * 100, runs: runs.length,
    kmhRange: [Math.min(...runs.map((s) => s.kmh)), Math.max(...runs.map((s) => s.kmh))],
    edge: sim.net.edges.map((e, i) => ({ p: e.pts, c: sim.n.file.edges[e.src].c, lim: CLS[sim.n.file.edges[e.src].c].kmh, kmh: sim.edgeN[i] > 20 ? (sim.edgeV[i] / sim.edgeN[i]) * 3.6 : null })) };
}
if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") (window as unknown as Record<string, unknown>).__traffic = async (id: CaseId, scen = "soft_3") => {
  const t0 = performance.now(), r = await measure(id, scen); return JSON.stringify({ ...r, edge: r.edge.length, sec: Math.round((performance.now() - t0) / 100) / 10 });
};
