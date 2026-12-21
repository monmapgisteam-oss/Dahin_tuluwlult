"use client";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { INDICATORS, P, type Indicator, type Cat } from "./config";
import { DEFAULT_COST, type CostParams } from "./cost";
import { scoreUnit, type Scored } from "./score";
import type { Unit, SFeat, SStreet, ScenOpt } from "./model";
import type { BenefitId } from "./benefit";

export type Section = "overview" | "current" | "suit" | "prep" | "scenario" | "assume";
export type Meta = {
  name: string; areaHa: number; unitAreaHa: number; extent: number[]; pop: number; hh: number; fp: number; gfa: number; greenM2: number; floorsKnown: number; floorsDsm: number; heightDsm: number; buildingsGone: number; generated: string;
  counts: Record<string, number>; hhByKind: Record<string, number>; roadKm: Record<string, number>; facInside: Record<string, number>; parcelStatus: Record<string, number>;
  parcelGrp: Record<string, { n: number; ha: number }>;
  terrain: { source: string; hasDsm: boolean; slopeMean: number; slopeShare: number[]; slopeBreaks: number[]; elevMin: number; elevMax: number; floodAreaHa: number; steepAreaHa: number; maxAccHa: number };
};
export type Dw = { blk: number; pop: number; kind: string; lon: number; lat: number; d: Record<string, number> };
export type Data = { meta: Meta; units: Unit[]; dw: Dw[]; feats: SFeat[]; streets: SStreet[] };
export type PrepView = "reloc" | "cost" | "site" | "benefit";
export type DN = Record<string, { far: number; bcr: number }>;
export type Row = Unit & { raw: Record<string, number | null>; sc: Scored };

type Ctx = {
  data: Data | null; err: string | null;
  section: Section; setSection: (s: Section) => void;
  metric: string; setMetric: (m: string) => void;          // 'score' | 'cat:<key>' | үзүүлэлтийн id
  selected: number | null; setSelected: (b: number | null) => void;
  inds: Indicator[]; setInds: (i: Indicator[]) => void; dn: DN; setDn: (d: DN) => void;
  cost: CostParams; setCost: (c: CostParams) => void;
  scen: ScenOpt; setScen: (s: ScenOpt) => void;
  prepView: PrepView; setPrepView: (v: PrepView) => void;
  benefit: BenefitId; setBenefit: (b: BenefitId) => void;   // «Үр өгөөж» табд газрын зурагт харуулах үзүүлэлт
  pubOnly: boolean; setPubOnly: (v: boolean) => void;      // сургууль → зөвхөн төрийн, эмнэлэг → зөвхөн өрхийн эрүүл мэндийн төв
  /** Хэсэг хооронд шилжих (холбоос): хэсэг + «Бэлтгэл»-ийн таб + үр өгөөжийн үзүүлэлт */
  go: (s: Section, v?: PrepView, b?: BenefitId) => void;
  rows: Row[]; overall: { score: number | null; cats: Record<Cat, number | null>; raw: Record<string, number | null> };
  reset: () => void;
};
const C = createContext<Ctx | null>(null);
export const useApp = () => { const c = useContext(C); if (!c) throw new Error("no ctx"); return c; };

const KEY = "dahin:v1";
/** Полигоны гадна цагиргийн хүрээний төв [уртраг, өргөрөг] */
function centre(g: { type: string; coordinates: number[][][] | number[][][][] }): [number, number] | undefined {
  const ring = (g.type === "MultiPolygon" ? (g.coordinates as number[][][][])[0]?.[0] : (g.coordinates as number[][][])[0]); if (!ring?.length) return undefined;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}
const j = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };

export function Provider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [section, setSection] = useState<Section>("overview");
  const [metric, setMetric] = useState("score");
  const [selected, setSelected] = useState<number | null>(null);
  const [inds, setInds] = useState<Indicator[]>(INDICATORS);
  const [dn, setDn] = useState<DN>(P.densityNorm);
  const [cost, setCost] = useState<CostParams>(DEFAULT_COST);
  const [scen, setScen] = useState<ScenOpt>({ id: "soft", floorDelta: 0, useVacant: false, maxPhase: 3 });
  const [prepView, setPrepView] = useState<PrepView>("reloc");
  const [benefit, setBenefit] = useState<BenefitId>("homes");
  const [pubOnly, setPubOnly] = useState(false);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
      if (s?.inds?.length === INDICATORS.length) setInds(s.inds);
      if (s?.dn) setDn(s.dn);
      if (s?.cost) setCost({ ...DEFAULT_COST, ...s.cost, usd: { ...DEFAULT_COST.usd, ...s.cost.usd } });
    } catch {}
    Promise.all([j("/data/meta.json"), j("/data/units.geojson"), j("/data/dwellings.json"), j("/data/scen.geojson"), j("/data/scen_streets.geojson")])
      .then(([meta, u, d, f, s]) => {
        const ci = (n: string) => d.cols.indexOf(n);
        setData({
          meta, units: u.features.map((x: { properties: Unit }) => x.properties),
          dw: d.rows.map((r: (number | string)[]) => ({ blk: r[ci("blk")], pop: r[ci("pop")], kind: r[ci("kind")], lon: r[ci("lon")], lat: r[ci("lat")], d: { bus: r[ci("bus")], kinder: r[ci("kinder")], school: r[ci("school")], health: r[ci("health")], schoolpub: r[ci("schoolpub")], healthfam: r[ci("healthfam")] } })),
          feats: f.features.map((x: { properties: SFeat; geometry: { type: string; coordinates: number[][][] | number[][][][] } }) => ({ ...x.properties, c: centre(x.geometry) })), streets: s.features.map((x: { properties: SStreet }) => x.properties),
        });
      }).catch((e) => setErr(String(e)));
  }, []);
  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ inds, dn, cost })); } catch {} }, [inds, dn, cost]);

  const { rows, overall } = useMemo(() => {
    if (!data) return { rows: [] as Row[], overall: { score: null, cats: { urban: null, logistic: null, social: null, hazard: null }, raw: {} } };
    // хүртээмж: радиус доторх хүн амын хувь — радиус өөрчлөгдөхөд дахин бодно
    const acc = inds.filter((i) => i.radius != null);
    const key = (id: string) => (pubOnly && id === "school" ? "schoolpub" : pubOnly && id === "health" ? "healthfam" : id);
    const cov = new Map<number, Record<string, [number, number]>>();
    const all: Record<string, [number, number]> = {};
    for (const w of data.dw) {
      let m = cov.get(w.blk); if (!m) cov.set(w.blk, (m = {}));
      for (const i of acc) {
        const a = (m[i.id] ??= [0, 0]), t = (all[i.id] ??= [0, 0]);
        a[1] += w.pop; t[1] += w.pop;
        if (w.d[key(i.id)] >= 0 && w.d[key(i.id)] <= i.radius!) { a[0] += w.pop; t[0] += w.pop; }
      }
    }
    const rows = data.units.map((u) => {
      const raw: Record<string, number | null> = { far: u.far, bcr: u.bcr, density: u.density, green: u.green, arterial: u.arterial, streetDensity: u.streetDensity, slope: u.slope, flood: u.flood };
      const m = cov.get(u.blk);
      for (const i of acc) {
        const a = m?.[i.id];
        raw[i.id] = a && a[1] > 0 ? (a[0] / a[1]) * 100 : (key(i.id) === i.id && (u as unknown as Record<string, number>)["d_" + i.id] <= i.radius! ? 100 : 0);
      }
      return { ...u, raw, sc: scoreUnit(raw, u.utype, inds, dn) };
    });
    // талбайн хэмжээнд: талбайгаар жигнэсэн дундаж оноо + нийт түвшний үзүүлэлт
    const wavg = (f: (r: Row) => number | null) => { let s = 0, w = 0; for (const r of rows) { const v = f(r); if (v != null) { s += v * r.area_ha; w += r.area_ha; } } return w ? s / w : null; };
    const m = data.meta, raw: Record<string, number | null> = {
      far: m.gfa / (m.unitAreaHa * 1e4), bcr: (m.fp / (m.unitAreaHa * 1e4)) * 100, density: m.pop / m.areaHa, green: m.greenM2 / m.pop,
      arterial: wavg((r) => r.arterial), streetDensity: ((m.roadKm.arterial ?? 0) + (m.roadKm.local ?? 0)) / (m.areaHa / 100), slope: wavg((r) => r.slope), flood: (m.terrain.floodAreaHa / m.areaHa) * 100,
    };
    for (const i of acc) raw[i.id] = all[i.id] ? (all[i.id][0] / all[i.id][1]) * 100 : null;
    const overall = { score: wavg((r) => r.sc.score), cats: { urban: wavg((r) => r.sc.cats.urban), logistic: wavg((r) => r.sc.cats.logistic), social: wavg((r) => r.sc.cats.social), hazard: wavg((r) => r.sc.cats.hazard) }, raw };
    return { rows, overall };
  }, [data, inds, dn, pubOnly]);

  const go = (s: Section, v?: PrepView, b?: BenefitId) => { if (v) setPrepView(v); if (b) setBenefit(b); setSection(s); };
  const reset = () => { setInds(INDICATORS); setDn(P.densityNorm); setCost(DEFAULT_COST); };
  return <C.Provider value={{ data, err, section, setSection, metric, setMetric, selected, setSelected, inds, setInds, dn, setDn, cost, setCost, scen, setScen, prepView, setPrepView, benefit, setBenefit, go, pubOnly, setPubOnly, rows, overall, reset }}>{children}</C.Provider>;
}

/** Сонгосон хэмжүүрийн утга (оноо эсвэл түүхий) */
export function metricScore(r: Row, metric: string): number | null {
  if (metric === "score") return r.sc.score;
  if (metric.startsWith("cat:")) return r.sc.cats[metric.slice(4) as Cat];
  return r.sc.parts[metric] ?? null;
}
