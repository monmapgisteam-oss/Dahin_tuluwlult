"use client";

import { useEffect, useMemo, useState } from "react";
import cached from "@/config/planTraffic.json";
import peak from "@/config/peakShift.json";
import { P } from "@/lib/config";
import { nf, pct } from "@/lib/format";
import { PLAN_IDS, PLAN_NAMES, type PlanId } from "@/lib/plans";
import type { Fin, Reloc, ScenQty } from "@/lib/model";
import { computeBenefit, coverage, loadSurvey, SERVICES, signed, useRates, type Service } from "@/lib/benefit";
import { trafficKey, type Result } from "@/lib/traffic/sim";
import { setTraffic, useTraffic } from "@/lib/trafficStore";
import { useApp } from "@/lib/store";
import { Flag, Section, Tabs } from "../ui";

type Cases = Record<PlanId, { q: ScenQty; f: Fin; rel: Reloc }>;
type View = "traffic" | "access" | "capacity";
type Metrics = Pick<Result, "hh" | "kmh" | "stopped" | "tripMin" | "genH" | "tripsH"> & { kmhRange: number[] };
type Network = { links: number; direct: number; gates: number; entries: number; sim: Metrics; dense: Metrics };
const networks: Partial<Record<string, Network>> = cached.plans;
const shifted: Partial<Record<string, {sim:Metrics}>> = peak.plans;
const trafficRows: [string, (r: Metrics) => string][] = [
  ["Өрх", r => nf(r.hh)],
  ["Хурд, км/ц", r => nf(r.kmh, 1)],
  ["Зогсолт", r => pct(r.stopped, 1)],
  ["Гарц хүртэл, мин", r => nf(r.tripMin, 1)],
  ["Эрэлт, машин/ц", r => nf(r.genH)],
  ["Гарсан, машин/ц", r => nf(r.tripsH)],
];
const trafficParams = P.traffic;
const paramsMatch = (["warmS", "measureS", "peakShare", "throughPerEntryH", "carsPerHh"] as const)
  .every(k => cached[k] === trafficParams[k]);

function PeakTrial({ base }: {base:Metrics}) {
  const {scen}=useApp();
  const light = shifted[scen.id+"_3@20"]?.sim;
  const lighter = shifted[scen.id+"_3@40"]?.sim;
  if (!light || !lighter || [light,lighter].some(t=>Math.abs(t.hh-base.hh)>.06) ||
      !paramsMatch || peak.throughPerEntryH!==trafficParams.throughPerEntryH ||
      scen.useVacant || scen.maxPhase!==3 || scen.floorDelta!==0) return null;
  return <details>
    <summary>Оргил цагийн эрэлт · −20% / −40%</summary>
    <table className="tbl trafTbl">
      <thead><tr><th>Гэрээс гарах</th><th className="r">Үндсэн</th><th className="r">−20%</th><th className="r">−40%</th></tr></thead>
      <tbody>{[trafficRows[4],trafficRows[1],trafficRows[2],trafficRows[3],trafficRows[5]].map(([label,format])=>
        <tr key={label}><td>{label}</td>{[base,light,lighter].map((v,i)=><td className="r num" key={i}>{format(v)}</td>)}</tr>)}</tbody>
    </table>
    <div className="muted">Аяллын бууралт · {nf(base.genH - light.genH)} / {nf(base.genH - lighter.genH)} машин/ц</div>
  </details>;
}

function Grid({ columns, values, before }: {
  columns: string[]; values: (id: PlanId) => string[]; before?: string[];
}) {
  const { scen, setScen } = useApp();
  const cells = (values: string[]) => values.map((v, i) => <td className="r num" key={columns[i]}>{v}</td>);
  return <table className="tbl pick trafTbl">
    <thead><tr><th>Загвар</th>{columns.map(c => <th key={c} className="r">{c}</th>)}</tr></thead>
    <tbody>
      {before && <tr style={{ cursor: "default" }}><td>Одоо</td>{cells(before)}</tr>}
      {PLAN_IDS.map(id => <tr key={id} className={scen.id === id ? "on" : ""}
        onClick={() => setScen({ ...scen, id })}>
        <td><button type="button" aria-pressed={scen.id === id} className="link">{PLAN_NAMES[id]}</button></td>
        {cells(values(id))}
      </tr>)}
    </tbody>
  </table>;
}

function TrafficGrid({ cases }: { cases: Cases }) {
  const { scen, data, go, setSelected } = useApp();
  const live = useTraffic();
  const stats = (id: PlanId) => {
    const key = trafficKey({ ...scen, id });
    const net = networks[key.split(":")[0]];
    const { q, rel } = cases[id];
    const hh = (data?.meta.hh ?? 0) - rel.hh + q.hh;
    // Never present default-floor results as a run with adjusted demand.
    const valid = paramsMatch && !scen.floorDelta && net && Math.abs(net.sim.hh - hh) < 0.06;
    const sim = live.scen === key && live.results.plan ? live.results.plan : valid ? net.sim : null;
    const dense = live.scen === key && live.results.dense ? live.results.dense : valid ? net.dense : null;
    return { net, hh, sim, dense };
  };
  const now = live.results.now ?? (paramsMatch && cached.now.sim.hh === data?.meta.hh ? cached.now.sim : null);
  const { net, sim, dense, hh } = stats(scen.id);
  const metric = (r: Metrics | null) => [nf(r?.kmh, 1), pct(r?.stopped, 1), nf(r?.tripMin, 1)];
  const onDemand = !!scen.floorDelta || !paramsMatch;
  const trips = (households: number) => households * trafficParams.carsPerHh * trafficParams.peakShare;
  const extra = trips(hh) - trips(data?.meta.hh ?? 0);
  const open = () => {
    setSelected(null);
    setTraffic({ view: "plan", live: null, playing: false });
    go("prep", "benefit", "traffic");
  };
  return <>
    {onDemand ? <Grid columns={["Нийт өрх", "Машин/ц", "Шууд холбоос"]}
      before={[nf(data?.meta.hh), nf(trips(data?.meta.hh ?? 0)), "—"]}
      values={id => { const s = stats(id); return [nf(s.hh), nf(trips(s.hh)), nf(s.net?.direct)]; }} />
      : <Grid columns={["км/ц", "Зогсолт", "Гарц, мин"]} before={metric(now)}
        values={id => metric(stats(id).sim)} />}
    {net && <div className="muted">{PLAN_NAMES[scen.id]} · {net.links} холболт · {net.direct} шууд холболт</div>}
    {sim && now && <div className="muted">Зогсолт · Одоогийнхоос {signed(sim.stopped - now.stopped, 1)} пункт</div>}
    <button type="button" className="link" onClick={open}>Хөдөлгөөнийг зураг дээр загварчлах →</button>
    {sim && <PeakTrial base={sim}/>}
    {(!onDemand || extra > 0 || (now && dense && sim)) && <details>
      <summary>Хуучин ба шинэ гудамжны харьцуулалт</summary>
      {extra > 0 && <div className="muted">Нэмэгдэх эрэлт · {nf(extra)} машин/ц · Нийт эрэлтийн {pct(100 * extra / trips(hh), 1)}</div>}
      {!onDemand && <>
        <div className="muted">Зөрүү · Шинэ зам − хуучин зам</div>
        <Grid columns={["Зогсолт, пункт", "Минут", "Гарц, машин/ц"]}
          values={id => {
            const { sim: a, dense: b } = stats(id);
            if (!a || !b) return ["—", "—", "—"];
            return [signed(a.stopped - b.stopped, 1), signed(a.tripMin == null || b.tripMin == null ? null : a.tripMin - b.tripMin, 1), signed(a.tripsH - b.tripsH)];
          }} />
      </>}
      {now && dense && sim && <>
        <div className="muted">{PLAN_NAMES[scen.id]} · Нийт төсөл</div>
        <table className="tbl trafTbl">
          <thead><tr><th>Зам</th><th className="r">Одоо</th><th className="r">Хуучин</th><th className="r">Шинэ</th></tr></thead>
          <tbody>{trafficRows.map(([label, format]) => <tr key={label}><td>{label}</td>
            {[now, dense, sim].map((r, i) => <td className="r num" key={i}>{format(r)}</td>)}
          </tr>)}</tbody>
        </table>
        <div className="muted">Хурд · {nf(sim.kmhRange[0], 1)}–{nf(sim.kmhRange[1], 1)} км/ц</div>
      </>}
      {net && <div className="muted">{net.gates} гарц · {net.entries} орох эгнээ · {trafficParams.throughPerEntryH} машин/ц/эгнээ</div>}
    </details>}
  </>;
}

type Surveys = Partial<Record<PlanId, Awaited<ReturnType<typeof loadSurvey>> | null>>;
function AccessGrid() {
  const { data, rows, scen, inds, pubOnly, go, setSelected } = useApp();
  const rates = useRates();
  const period = [scen.maxPhase, Number(scen.useVacant)].join(".");
  const [cache, setCache] = useState<{ period: string; surveys: Surveys } | null>(null);
  useEffect(() => {
    let active = true;
    Promise.all(PLAN_IDS.map(async id => [id, await loadSurvey(id + "." + period).catch(() => null)] as const))
      .then(items => { if (active) setCache({ period, surveys: Object.fromEntries(items) }); });
    return () => { active = false; };
  }, [period]);
  const access = useMemo(() => {
    if (!data || cache?.period !== period) return null;
    const radius = Object.fromEntries(SERVICES.map(k => [k, inds.find(i => i.id === k)?.radius ?? 500])) as Record<Service, number>;
    const entries = PLAN_IDS.map(id => [id, computeBenefit(data, rows, { ...scen, id }, radius, pubOnly, rates, cache.surveys[id])] as const);
    return { radius, byId: new Map(entries) };
  }, [data, rows, scen, rates, period, cache, inds, pubOnly]);
  if (!access) return <p className="muted" role="status">Явган замын зайг уншиж байна…</p>;
  const show = (id: PlanId, time: "before" | "after") => {
    const b = access.byId.get(id)!;
    return SERVICES.map(k => time === "after" && b.status !== "ready" ? "—" : pct(coverage(b.total[time], k)));
  };
  const labels = { kinder: "Цэцэрлэг", school: "Сургууль", health: "Эмнэлэг", bus: "Буудал" };
  return <>
    <Grid columns={SERVICES.map(k => labels[k] + " " + nf(access.radius[k]) + " м")} before={show(scen.id, "before")} values={id => show(id, "after")} />
    {pubOnly && <span className="muted">Төрийн сургууль · Өрхийн эмнэлэг</span>}
    {[...access.byId.values()].some(b => b.status !== "ready") && <span className="muted" role="alert">Замын өгөгдөл дутуу</span>}
    <button type="button" className="link" onClick={() => { setSelected(null); go("prep", "benefit", "school"); }}>Хүртээмжийн өөрчлөлт →</button>
  </>;
}

function CapacityGrid({ cases }: { cases: Cases }) {
  const { scen, cost, go, setSelected } = useApp();
  const { rel } = cases[scen.id];
  return <>
    <Grid columns={["Шинэ сууц", "Цэвэр сууц", "Тэрбум ₮"]} values={id => {
      const { q, rel, f } = cases[id];
      return [nf(q.hh), signed(q.hh - rel.hh), nf(f.total * cost.rate / 1e9, 1)];
    }} />
    <div className="muted">Нүүх {nf(rel.hh)} өрх · Байраар солих хувь {pct(cost.inKindShare)}</div>
    <button type="button" className="link" onClick={() => { setSelected(null); go("prep", "benefit", "homes"); }}>Өрх ба үр өгөөж →</button>
  </>;
}

export default function PlanCompare({ cases }: { cases: Cases }) {
  const [view, setView] = useState<View>("traffic");
  return <Section title="Таван загварын харьцуулалт" right={<Flag f="ТААМАГЛАЛ" />}>
    <div className="ctl">
      <Tabs<View> value={view} set={setView} items={[
        { k: "traffic", label: "Хөдөлгөөн" }, { k: "access", label: "Хүртээмж" }, { k: "capacity", label: "Сууц, өртөг" }
      ]} />
      {view === "traffic" ? <TrafficGrid cases={cases} /> : view === "access" ? <AccessGrid /> : <CapacityGrid cases={cases} />}
    </div>
  </Section>;
}
