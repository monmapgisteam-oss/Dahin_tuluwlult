// Замын хөдөлгөөний симуляцийн төлөв: самбар (Traffic.tsx), газрын зураг (MapCanvas), тайлбар гурав хуваалцана.
import { useSyncExternalStore } from "react";
import { CLS, makeSim, measure, type CaseId, type Result, type Sim } from "./traffic/sim";
import { STEP_DT_MAX } from "./traffic/engine";
import { makeTrafficMonitor, type TrafficStats, type TrafficMonitor } from "./traffic/trafficMonitor";

export const CAR_COLORS = ["#ed7775", "#f3b868", "#70b6ef", "#55cfaa"] as const;
type ByCase<T> = Partial<Record<CaseId, T>>;
export type Pose = ReturnType<Sim["poses"]>[number];
type Draw = (poses: Pose[]) => void;
const poses: ByCase<Pose[]> = {};
const drawings: Record<CaseId, Set<Draw>> = { now: new Set(), plan: new Set(), dense: new Set() };

/** Хоёр газрын зураг нэг цагтай. Түр зогсоосон үед ч сүүлчийн байрлалыг өгнө. */
export function subscribeReplay(id: CaseId, draw: Draw) {
  drawings[id].add(draw);
  draw(poses[id] ?? []);
  return () => { drawings[id].delete(draw); };
}

export type TrafficState = {
  scen: string | null;                       // "soft_3" гэх мэт — үр дүн аль хувилбарынх вэ
  results: ByCase<Result>;
  preview: ByCase<Result["edge"]>;
  busy: CaseId | null; prog: number; err: string;
  view: CaseId; playing: boolean; speed: number;
  live: { t: number; sides: ByCase<TrafficStats> } | null;
  replayError: string;
};
let state: TrafficState = { scen: null, results: {}, preview: {}, busy: null, prog: 0, err: "", view: "plan", playing: false, speed: 5, live: null, replayError: "" };
const subs = new Set<() => void>();
export const getTraffic = () => state;
export const setTraffic = (p: Partial<TrafficState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const useTraffic = () => useSyncExternalStore((f) => { subs.add(f); return () => { subs.delete(f); }; }, getTraffic, getTraffic);

/** Үндсэн хоёр тохиолдлыг эхэлж хэмжинэ. Самбар хаагдвал тооцоог зогсооно. */
export function runTraffic(scen: string) {
  let cancelled = false;
  const results = scen === state.scen ? state.results : { now: state.results.now };
  setTraffic({ scen, results, err: "" });
  async function run() {
    for (const id of ["now", "plan", "dense"] as const) {
      if (state.results[id]) continue;
      setTraffic({ busy: id, prog: 0 });
      const r = await measure(id, scen, prog => {
        if (!cancelled && prog - state.prog >= 0.01) setTraffic({ prog });
      }, () => cancelled);
      if (cancelled) return;
      const results = { ...state.results, [id]: r };
      // Харьцуулж буй хоёр сүлжээний замын өнгө нэг хугацааны дундаж байх ёстой.
      const ready = (Object.keys(state.preview) as CaseId[]).every(key => results[key]);
      setTraffic({ results, preview: ready ? {} : state.preview });
    }
    setTraffic({ busy: null });
  }
  run().catch(e => { if (!cancelled) setTraffic({ busy: null, err: String(e.message ?? e) }); });
  return () => { cancelled = true; if (state.busy) setTraffic({ busy: null }); };
}

/** Эхний 5 минутын дундаж хурд. Бүрэн хэмжилт дуусмагц зураг түүнийг ашиглана. */
function previewRoads(sim: Sim): Result["edge"] {
  return sim.net.edges.map((edge, i) => {
    const c = sim.n.file.edges[edge.src].c;
    return { p: edge.pts, c, lim: CLS[c].kmh, kmh: sim.edgeN[i] > 20 ? sim.edgeV[i] / sim.edgeN[i] * 3.6 : null };
  });
}

/** Тогтмол алхам, ижил эхлэлтэй. Дэлгэцийн давтамж симуляцийн санамсаргүй дарааллыг өөрчлөхгүй. */
export function startReplay(scen: string, mode: CaseId | "compare") {
  const ids: CaseId[] = mode === "compare" ? ["now", "plan"] : [mode];
  let disposed = false, frame: number | null = null;
  let sims: Sim[] = [], previous: number | null = null, drawn = 0, reported = 0;
  let monitors: TrafficMonitor[] = [];
  const advance = (seconds: number) => sims.forEach((sim, i) => sim.step(seconds, monitors[i].advance));
  let carry = 0, ticks = 0;
  setTraffic({ live: null, preview: {}, replayError: "" });

  function publish(stats: boolean) {
    const sides: ByCase<TrafficStats> = {};
    sims.forEach((sim, i) => {
      const id = ids[i];
      const points = sim.poses();
      poses[id] = points;
      drawings[id].forEach(draw => draw(points));
      if (stats) sides[id] = monitors[i].snapshot(sim.cars);
    });
    if (stats) setTraffic({ live: { t: ticks * STEP_DT_MAX, sides } });
  }

  function tick(now: number) {
    if (disposed) return;
    if (!state.playing) {
      previous = null;
      publish(true);
      frame = null;
      return;
    }
    carry += Math.min(0.2, (now - (previous ?? now)) / 1000) * state.speed;
    previous = now;
    const steps = Math.floor((carry + 1e-9) / STEP_DT_MAX);
    if (steps) {
      for (let step = 0; step < steps; step++) advance(STEP_DT_MAX);
      carry -= steps * STEP_DT_MAX;
      ticks += steps;
    }
    if (steps && now - drawn >= 85) {
      const stats = now - reported >= 400;
      publish(stats);
      if (stats) reported = now;
      drawn = now;
    }
    frame = requestAnimationFrame(tick);
  }
  function resume() {
    if (state.playing && frame == null && !disposed) frame = requestAnimationFrame(tick);
  }
  async function prepare() {
    sims = await Promise.all(ids.map(id => makeSim(id, scen, 7)));
    if (disposed) return;
    monitors = sims.map(sim => makeTrafficMonitor(sim.net));
    // Бэлтгэл үеийг хэсэгчлэн гүйцэтгэж газрын зургийн удирдлагыг чөлөөтэй үлдээнэ.
    let start = performance.now();
    for (let second = 0; second < 300; second++) {
      advance(1);
      if (performance.now() - start > 12) {
        await new Promise(resolve => setTimeout(resolve, 0));
        if (disposed) return;
        start = performance.now();
      }
    }
    const preview: TrafficState["preview"] = {};
    const incomplete = ids.some(id => !state.results[id]);
    sims.forEach((sim, i) => {
      if (incomplete) preview[ids[i]] = previewRoads(sim);
      sim.resetStats();
    });
    setTraffic({ preview });
    publish(true);
    subs.add(resume);
    resume();
  }
  prepare().catch(e => { if (!disposed) setTraffic({ playing: false, replayError: String(e.message ?? e) }); });
  return () => {
    disposed = true;
    subs.delete(resume);
    if (frame != null) cancelAnimationFrame(frame);
    for (const id of ids) {
      delete poses[id];
      drawings[id].forEach(draw => draw([]));
    }
    setTraffic({ live: null, preview: {} });
  };
}
