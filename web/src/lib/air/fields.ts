import { plumeField, plumeTable, type Grid, type PlumeCase, type PointSource } from "./dispersion";

export type When = "before" | "after";
type Summary = { max: number; over50: number; over15: number };
export type HourGrid = Summary & { values: Float32Array };
export type Day = Summary & { pop50: number };
// The renderer joins a house stove to its roof by building ID. Dispersion always uses x/y.
export type Stove = PointSource & { ger?: boolean; bid?: number };
export type AirInput = {
  grid: Grid;
  sources: Record<When, Stove[]>; // q is the relative weight of each stove
  cases: PlumeCase[];
  rates: number[]; // g/s per stove, by hour
  people: { k: number; pop: number }[];
};
export type AirRequest =
  | { type: "start"; input: AirInput; hour: number; when: When }
  | { type: "priority"; hour: number; when: When };
export type AirResponse =
  | { type: "hour"; hour: number; when: When; field: HourGrid }
  | { type: "day"; when: When; day: Day };

const HOURS = 24;
// ±22.5° wind meander. Keep the same sum order for every source batch.
const MEANDER = [[-1, .1], [-.5, .2], [0, .4], [.5, .2], [1, .1]] as const;

function summarize(values: Float32Array | Float64Array, cell: number): Summary {
  let max = 0, n50 = 0, n15 = 0;
  for (let i = 0; i < values.length; i++) {
    const x = values[i];
    if (x > max) max = x;
    if (x >= 50) n50++;
    if (x >= 15) n15++;
  }
  const km2 = cell * cell / 1e6;
  return { max, over50: n50 * km2, over15: n15 * km2 };
}

function* calculate(input: AirInput, sources: PointSource[], hour: number): Generator<void, HourGrid> {
  const { grid, rates, cases } = input;
  const values = new Float32Array(grid.nx * grid.ny);
  if (!sources.length || rates[hour] === 0) return { values, max: 0, over50: 0, over15: 0 };
  const sector = new Float32Array(values.length);
  // Yield after small batches if the browser has to run without a worker.
  const batch = typeof document === "undefined" ? sources.length : 64;
  for (const [offset, weight] of MEANDER) {
    const wind = { ...cases[hour], sector: cases[hour].sector + offset };
    const table = plumeTable(wind);
    sector.fill(0);
    for (let i = 0; i < sources.length; i += batch) {
      const group = batch >= sources.length ? sources : sources.slice(i, i + batch);
      plumeField(group, wind, grid, table, sector);
      yield;
    }
    for (let k = 0; k < values.length; k++) values[k] += sector[k] * weight;
  }
  for (let k = 0; k < values.length; k++) values[k] *= rates[hour];
  return { values, ...summarize(values, grid.cell) };
}

const other = (when: When): When => when === "before" ? "after" : "before";

/** Prioritize the selected hour and its comparison. Finish any field already
 * computing so rapid seeking cannot starve the daily totals. */
export function runFields(input: AirInput, hour: number, when: When, post: (value: AirResponse) => void) {
  const { grid, sources, people } = input;
  const same = sources.before.length === sources.after.length && sources.before.every((s, i) => {
    const t = sources.after[i];
    return s.x === t.x && s.y === t.y && s.q === t.q;
  });
  const progress = () => ({ done: new Set<number>(), sum: new Float64Array(grid.nx * grid.ny) });
  const daily = { before: progress(), after: progress() };
  let stopped = false;

  function deliver(h: number, w: When, field: HourGrid) {
    const { done, sum } = daily[w];
    done.add(h);
    // Accumulate before postMessage transfers the array. Sum in double
    // precision so seeking to another hour does not change the daily result.
    for (let k = 0; k < sum.length; k++) sum[k] += field.values[k];
    post({ type: "hour", hour: h, when: w, field });
    if (!stopped && done.size === HOURS) {
      for (let k = 0; k < sum.length; k++) sum[k] /= HOURS;
      let pop50 = 0;
      for (const p of people) if (sum[p.k] >= 50) pop50 += p.pop;
      post({ type: "day", when: w, day: { ...summarize(sum, grid.cell), pop50 } });
    }
  }

  function* jobs() {
    while (daily.before.done.size + daily.after.done.size < HOURS * 2) {
      let h = hour;
      while (daily.before.done.has(h) && daily.after.done.has(h)) h = (h + 1) % HOURS;
      const w = daily[when].done.has(h) ? other(when) : when;
      const field = yield* calculate(input, sources[w], h);
      const copy = same ? { ...field, values: field.values.slice() } : null;
      deliver(h, w, field);
      if (!stopped && copy) deliver(h, other(w), copy);
      yield;
    }
  }

  const queue = jobs();
  function tick() {
    const end = performance.now() + 10;
    do {
      if (stopped || queue.next().done) return;
    } while (performance.now() < end);
    if (!stopped) timer = setTimeout(tick, 0);
  }
  let timer = setTimeout(tick, 0);
  return {
    priority(h: number, w: When) { hour = h; when = w; },
    stop() { stopped = true; clearTimeout(timer); },
  };
}
