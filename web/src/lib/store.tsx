"use client";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { INDICATORS, P, SCORE_LEVELS, type Indicator, type Cat } from "./config";
import { DEFAULT_COST, type CostParams } from "./cost";
import { levelOf, scoreUnit, type Scored } from "./score";
import type { Unit, SFeat, SStreet, ScenOpt } from "./model";
import { isGone, type Site } from "./planLand";
import { INIT_SCREEN, withRelocation, type Inventory, type Focus, type Screen, type SuitFilter } from "./screening";
import type { BenefitId } from "./benefit";
import type { UnitArea } from "./polygons";

export type Section = "overview" | "current" | "suit" | "prep" | "scenario" | "assume";
export type Meta = {
  name: string; areaHa: number; unitAreaHa: number; extent: number[]; pop: number; hh: number; fp: number; gfa: number; greenM2: number; floorsKnown: number; floorsDsm: number; heightDsm: number; buildingsGone: number; generated: string;
  counts: Record<string, number>; hhByKind: Record<string, number>; roadKm: Record<string, number>; facInside: Record<string, number>; parcelStatus: Record<string, number>;
  parcelGrp: Record<string, { n: number; ha: number }>;
  terrain: { source: string; hasDsm: boolean; slopeMean: number; slopeShare: number[]; slopeBreaks: number[]; elevMin: number; elevMax: number; floodAreaHa: number; steepAreaHa: number; maxAccHa: number };
};
export type Dw = { /** зуухтай: гэр эсвэл яндантай байшин */ stove?: boolean; stoveBid?: number; keep?: boolean; /** талбай (A/B) бүрд төлөвлөлтөөр чөлөөлөгдөж, шинэ сууцанд шилжих өрх эсэх */ gone?: Record<Site, boolean>; approx?: number; blk: number; pop: number; kind: string; lon: number; lat: number; d: Record<string, number> };
export type Data = { inventory: Inventory; meta: Meta; units: Unit[]; unitAreas: UnitArea[]; dw: Dw[]; feats: SFeat[]; streets: SStreet[]; /** яндантай байшингийн bid */ stoveBid: number[] };
export type PrepView = "reloc" | "cost" | "site" | "benefit";
export type BenefitPage = "overview" | "detail" | "traffic" | "air" | "soil" | "finance";
export type DN = Record<string, { far: number; bcr: number }>;
export type Row = Unit & { raw: Record<string, number | null>; sc: Scored };
export type MapFilters = Record<"types" | "homes" | "levels", string[]>;
const EMPTY_FILTERS: MapFilters = { types: [], homes: [], levels: [] };
type ParcelCounts = Map<number, { count: number; valid: number }>;

export type ScenView = "plan" | "floors" | "streets" | "green";
type Ctx = {
  screen: Screen; setScreen: (s: Screen) => void;
  focus: Focus; setFocus: (a: Focus) => void;
  suitFilter: SuitFilter; setSuitFilter: (a: SuitFilter) => void;
  cleared: "A" | "B" | null; setCleared: (k: "A" | "B" | null) => void;
  /** Хувилбарын газрын зургийн харагдац (Бөөрөлжүүтийн «Харагдац»-тай ижил) */
  scenView: ScenView; setScenView: (v: ScenView) => void;
  scenExisting: boolean; setScenExisting: (v: boolean) => void;
  scenMask: boolean; setScenMask: (v: boolean) => void;
  data: Data | null; err: string | null;
  section: Section; setSection: (s: Section) => void;
  metric: string; setMetric: (m: string) => void;          // 'score' | 'cat:<key>' | үзүүлэлтийн id
  selected: number | null; setSelected: (b: number | null) => void;
  selectOnMap: (b: number | null, objectHit?: boolean) => void; focusRequest: { blk: number } | null;
  filters: MapFilters; toggleFilter: (group: keyof MapFilters, key: string) => void; clearFilters: () => void;
  visibleRows: Row[]; vacantMap: boolean; households: Map<number, Record<string, number>>;
  parcelCounts: ParcelCounts | null; setParcelCounts: (counts: ParcelCounts) => void;
  inds: Indicator[]; setInds: (i: Indicator[]) => void; dn: DN; setDn: (d: DN) => void;
  cost: CostParams; setCost: (c: CostParams) => void;
  scen: ScenOpt; setScen: (s: ScenOpt) => void;
  prepView: PrepView; setPrepView: (v: PrepView) => void;
  benefit: BenefitId; benefitPage: BenefitPage;
  openBenefit: (page: BenefitPage, metric?: BenefitId) => void;
  benefitCompare: boolean; setBenefitCompare: (enabled: boolean) => void;
  pubOnly: boolean; setPubOnly: (v: boolean) => void;      // сургууль → зөвхөн төрийн, эмнэлэг → зөвхөн өрхийн эрүүл мэндийн төв
  /** Хэсэг хооронд шилжих (холбоос): хэсэг + «Бэлтгэл»-ийн таб + үр өгөөжийн үзүүлэлт */
  go: (s: Section, v?: PrepView, b?: BenefitId) => void;
  rows: Row[]; overall: { score: number | null; cats: Record<Cat, number | null>; raw: Record<string, number | null> };
  reset: () => void;
};
const C = createContext<Ctx | null>(null);
export const useApp = () => { const c = useContext(C); if (!c) throw new Error("no ctx"); return c; };

/** Хэмжигдсэн хэсгүүдийн талбайгаар жигнэсэн дундаж. */
export function weightedScore(rows: Row[], get: (r: Row) => number | null) {
  let total = 0, area = 0;
  for (const row of rows) {
    const score = get(row);
    if (score == null) continue;
    total += row.area_ha * score;
    area += row.area_ha;
  }
  return area ? total / area : null;
}

const KEY = "dahin:v1";
/** Полигоны гадна цагиргийн хүрээний төв [уртраг, өргөрөг] */
function centre(g: { type: string; coordinates: number[][][] | number[][][][] }): [number, number] | undefined {
  const ring = (g.type === "MultiPolygon" ? (g.coordinates as number[][][][])[0]?.[0] : (g.coordinates as number[][][])[0]); if (!ring?.length) return undefined;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}
const j = async (u: string, signal: AbortSignal) => { const r = await fetch(u, {signal}); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };

export function Provider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [screen, setScreen] = useState<Screen>(INIT_SCREEN);
  const [focus, setFocus] = useState<Focus>(null);
  const [suitFilter, setSuitFilter] = useState<SuitFilter>(null);
  const [scenView, setScenView] = useState<ScenView>("plan");
  const [scenExisting, setScenExisting] = useState(true);
  const [scenMask, setScenMask] = useState(false);
  const [cleared, setCleared] = useState<"A" | "B" | null>("A");   // Талбай сонгох: чөлөөлсөн газрын хувилбар
  const [err, setErr] = useState<string | null>(null);
  const [section, changeSection] = useState<Section>("overview");
  const [metric, setMetric] = useState("score");
  const [selectedId, select] = useState<number | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ blk: number } | null>(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [parcelCounts, setParcelCounts] = useState<ParcelCounts | null>(null);
  const [inds, setInds] = useState<Indicator[]>(INDICATORS);
  const [dn, setDn] = useState<DN>(P.densityNorm);
  const [cost, setCost] = useState<CostParams>(DEFAULT_COST);
  const [scen, setScen] = useState<ScenOpt>({ id: "soft", floorDelta: 0, maxPhase: 3, site: "A" });
  const [prepView, setPrepView] = useState<PrepView>("reloc");
  const [benefitPage, setBenefitPage] = useState<BenefitPage>("overview");
  const [detailMetric, setDetailMetric] = useState<BenefitId>("homes");
  const [benefitCompare, setBenefitCompare] = useState(false);
  const benefit = benefitPage === "traffic" ? "traffic" : benefitPage === "air" ? "stove" : benefitPage === "soil" ? "latrine"
    : benefitPage === "overview" ? "homes" : detailMetric;
  function openBenefit(page: BenefitPage, metric?: BenefitId) {
    if (metric && metric !== "traffic") setDetailMetric(metric);
    if (page !== benefitPage || page === "overview") setBenefitCompare(page === "overview");
    setBenefitPage(page);
  }
  const [pubOnly, setPubOnly] = useState(false);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (s?.inds?.length === INDICATORS.length) setInds(s.inds);
      // Older settings covered industrial units under mixed. Preserve the user's limits on migration.
      if (s?.dn) setDn({ ...P.densityNorm, ...s.dn, industrial: s.dn.industrial ?? s.dn.mixed ?? P.densityNorm.industrial });
      if (s?.cost) setCost({ ...DEFAULT_COST, ...s.cost, usd: { ...DEFAULT_COST.usd, ...s.cost.usd } });
    } catch {}
    const load = new AbortController();
    Promise.all(["meta.json", "units.geojson", "dwellings.json", "plans.geojson", "plan_streets.geojson", "screening.json", "stoves.json"]
      .map(file => j("/data/" + file, load.signal)))
      .then(([meta, u, d, f, s, inventory, stoves]) => {
        // Both arrays follow occupied buildings ordered by bid in 24_stoves.py.
        const stoveDw = new Map<number, number>(stoves.dw.map((index: number, i: number) => [index, stoves.bid[i]]));
        if (load.signal.aborted) return;
        const keepDid = new Set<number>(inventory.keepDid);
        const ci = (n: string) => d.cols.indexOf(n);
        setData({
          meta, inventory, units: withRelocation(u.features.map((x: { properties: Unit }) => x.properties), inventory.assets),
          unitAreas: u.features,
          stoveBid: stoves.bid,
          dw: d.rows.map((r: (number | string)[], i: number) => ({ stove: r[ci("kind")] === "ger" || stoveDw.has(i), stoveBid: stoveDw.get(i), keep: keepDid.has(i + 1), gone: { A: isGone("A", "d", i + 1), B: isGone("B", "d", i + 1) }, blk: r[ci("blk")], pop: r[ci("pop")], kind: r[ci("kind")], approx: r[ci("approx")] ?? 0, lon: r[ci("lon")], lat: r[ci("lat")], d: { bus: r[ci("bus")], kinder: r[ci("kinder")], school: r[ci("school")], health: r[ci("health")], schoolpub: r[ci("schoolpub")], healthfam: r[ci("healthfam")] } })),
          feats: f.features.map((x: { properties: SFeat; geometry: { type: string; coordinates: number[][][] | number[][][][] } }) => ({ ...x.properties, c: centre(x.geometry) })), streets: s.features.map((x: { properties: SStreet }) => x.properties),
        });
      }).catch((e) => { if (!load.signal.aborted) setErr(String(e)); });
    return () => load.abort();
  }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ inds, dn, cost })); } catch {} }, [inds, dn, cost]);
  // Талбай сонгох ↔ Хувилбар: нэг л чөлөөлөх талбай
  useEffect(() => { if (cleared) setScen(s => s.site === cleared ? s : { ...s, site: cleared }); }, [cleared]);

  const { rows, overall } = useMemo(() => {
    if (!data) return { rows: [] as Row[], overall: { score: null, cats: { urban: null, logistic: null, social: null, hazard: null }, raw: {} } };
    // хүртээмж: радиус доторх хүн амын хувь — радиус өөрчлөгдөхөд дахин бодно
    const acc = inds.filter((i) => i.radius != null);
    const key = (id: string) => (pubOnly && id === "school" ? "schoolpub" : pubOnly && id === "health" ? "healthfam" : id);
    const cov = new Map<number, Record<string, [number, number]>>();
    const all: Record<string, [number, number]> = {};
    for (const w of data.dw) {
      if (section === "current" && filters.homes.length && !filters.homes.includes(w.kind)) continue;
      let m = cov.get(w.blk); if (!m) cov.set(w.blk, (m = {}));
      for (const i of acc) {
        const a = (m[i.id] ??= [0, 0]), t = (all[i.id] ??= [0, 0]);
        if (!(w.d[key(i.id)] >= 0)) continue;
        a[1] += w.pop; t[1] += w.pop;
        if (w.d[key(i.id)] >= 0 && w.d[key(i.id)] <= i.radius!) { a[0] += w.pop; t[0] += w.pop; }
      }
    }
    const rows = data.units.map((u) => {
      const raw: Record<string, number | null> = { far: u.far, bcr: u.bcr, density: u.density, green: u.green, arterial: u.arterial, streetDensity: u.streetDensity, slope: u.slope, flood: u.flood };
      const m = cov.get(u.blk);
      for (const i of acc) {
        const a = m?.[i.id];
        const fallback = (u as unknown as Record<string, number>)["d_" + i.id];
        raw[i.id] = a?.[1] ? a[0] / a[1] * 100
          : (!u.hh && key(i.id) === i.id && fallback != null && fallback >= 0 ? (fallback <= i.radius! ? 100 : 0) : null);
      }
      return { ...u, raw, sc: scoreUnit(raw, u.utype, inds, dn) };
    });
    // талбайн хэмжээнд: талбайгаар жигнэсэн дундаж оноо + нийт түвшний үзүүлэлт
    const wavg = (get: (r: Row) => number | null) => weightedScore(rows, get);
    const m = data.meta, raw: Record<string, number | null> = {
      far: m.gfa / (m.unitAreaHa * 1e4), bcr: (m.fp / (m.unitAreaHa * 1e4)) * 100, density: m.pop / m.areaHa, green: m.greenM2 / m.pop,
      arterial: wavg((r) => r.arterial), streetDensity: ((m.roadKm.arterial ?? 0) + (m.roadKm.local ?? 0)) / (m.areaHa / 100), slope: wavg((r) => r.slope), flood: (m.terrain.floodAreaHa / m.areaHa) * 100,
    };
    for (const i of acc) raw[i.id] = all[i.id]?.[1] ? (all[i.id][0] / all[i.id][1]) * 100 : null;
    const overall = { score: wavg((r) => r.sc.score), cats: { urban: wavg((r) => r.sc.cats.urban), logistic: wavg((r) => r.sc.cats.logistic), social: wavg((r) => r.sc.cats.social), hazard: wavg((r) => r.sc.cats.hazard) }, raw };
    return { rows, overall };
  }, [data, inds, dn, pubOnly, section, filters.homes]);

  const households = useMemo(() => {
    const byBlock = new Map<number, Record<string, number>>();
    for (const w of data?.dw ?? []) {
      const counts = byBlock.get(w.blk) ?? {};
      counts[w.kind] = (counts[w.kind] ?? 0) + w.pop / P.pop.hhSize;
      byBlock.set(w.blk, counts);
    }
    return byBlock;
  }, [data]);

  // Нэг бүлгийн сонголтуудыг нэгтгэж, бүлгүүдийн огтлолцлоор хэсгүүдийг шүүнэ.
  const vacantMap = section === "current" && filters.types.length === 1 && filters.types[0] === "vacant" && metric === "score";
  const visibleRows = useMemo(() => {
    const { types, homes, levels } = filters;
    if (!types.length && !homes.length && !levels.length) return rows;
    return rows.filter((r) =>
      (!types.length || types.includes(r.utype)) &&
      (!homes.length || homes.some((k) => (households.get(r.blk)?.[k] ?? 0) > 0)) &&
      (!levels.length || levels.includes(SCORE_LEVELS[levelOf(metricScore(r, metric, vacantMap))]?.label)));
  }, [rows, filters, households, metric, vacantMap]);
  const selected = selectedId != null && visibleRows.some((r) => r.blk === selectedId) ? selectedId : null;
  const setSelected = (blk: number | null) => {
    select(blk); setFocus(null);
    setFocusRequest(blk == null ? null : { blk });
  };
  const selectOnMap = (blk: number | null, objectHit = false) => {
    select((old) => !objectHit && old === blk ? null : blk);
    setFocusRequest(null);
  };
  const toggleFilter = (group: keyof MapFilters, key: string) => {
    setSelected(null);
    setFilters((old) => {
      const keys = old[group];
      return { ...old, [group]: keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key] };
    });
  };
  const clearFilters = () => { setFilters(EMPTY_FILTERS); setSelected(null); setScreen({ ...screen, status: null, lot: null }); };
  const setSection = (s: Section) => {
    if (s !== section) { setFilters(EMPTY_FILTERS); setFocus(null); setSuitFilter(null); setScreen({ ...screen, status: null, lot: null }); }
    changeSection(s);
  };
  const go = (s: Section, v?: PrepView, b?: BenefitId) => {
    if (v) setPrepView(v);
    if (s === "prep" && v === "benefit") {
      openBenefit(b === "traffic" ? "traffic" : b === "stove" ? "air" : b === "latrine" ? "soil" : b && b !== "homes" ? "detail" : "overview", b ?? "homes");
    }
    setSection(s);
  };
  const reset = () => { clearFilters(); setInds(INDICATORS); setDn(P.densityNorm); setCost(DEFAULT_COST); };
  return <C.Provider value={{ screen, setScreen, focus, setFocus, suitFilter, setSuitFilter, cleared, setCleared, scenView, setScenView, scenExisting, setScenExisting, scenMask, setScenMask, data, err, section, setSection, metric, setMetric, selected, setSelected, selectOnMap, focusRequest,
    filters, toggleFilter, clearFilters, visibleRows, vacantMap, households, parcelCounts, setParcelCounts,
    inds, setInds, dn, setDn, cost, setCost, scen, setScen, prepView, setPrepView, benefit, benefitPage, openBenefit,
    benefitCompare, setBenefitCompare, go, pubOnly, setPubOnly, rows, overall, reset }}>{children}</C.Provider>;
}

/** Сонгосон хэмжүүрийн утга (оноо эсвэл түүхий) */
export function metricScore(r: Row, metric: string, vacantMap = false): number | null {
  if (vacantMap && r.utype === "vacant") return r.site ?? null;
  if (metric === "score") return r.sc.score;
  if (metric.startsWith("cat:")) return r.sc.cats[metric.slice(4) as Cat];
  return r.sc.parts[metric] ?? null;
}
