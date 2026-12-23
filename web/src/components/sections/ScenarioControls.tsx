"use client";
// Бөөрөлжүүтийн «Үндсэн төлөвлөгөө» (FinalCityControls) бүтэцтэй: талбай сонгох → загвар → үзүүлэлт → харагдац.
import { useApp, type ScenView } from "@/lib/store";
import { PLAN_IDS, PLAN_NAMES, type PlanId } from "@/lib/plans";
import { CLEARANCE } from "@/lib/clearance";
import { nf } from "@/lib/format";
import type { ScenQty } from "@/lib/model";
import s from "./ScenarioControls.module.css";

const Icon = ({ d, size = 18 }: { d: string; size?: number }) =>
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

const PLAN_ICON: Record<PlanId, string> = {
  soft: "M3 3h6v6H3zm8 0h6v6h-6zM3 11h6v6H3zm8 0h6v6h-6z",
  super: "M2 2h16v16H2zM7 7h6v6H7z",
  local20: "M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 3v5l3 2",
  terrain: "M2 14c3-3 5 1 8-2s5-1 8-3M2 9c3-3 5 1 8-2s5-1 8-3M2 18h16",
  hybrid: "M3 17V9h4v8m0 0V4h5v13m0 0v-6h5v6M2 17h16",
};
/** Загвар бүрийн гол санаа — analysis/05_scenarios.py-ийн дүрэмтэй ижил. */
const PLAN_NOTES: Record<PlanId, string> = {
  soft: "Жижиг блок, 5–6 давхар хүрээлсэн барилга, дотоод хашаа. Хүний хэмжээст гудамж.",
  super: "Одоогийн зам гадна хүрээ болж, дотор нь тайван гудамж. Цөөн, өндөр шугаман барилга, том ногоон.",
  local20: "Холимог ашиглалттай жижиг блок. Сургууль, цэцэрлэгийг 20 минутын алхалтад жигд хуваарилсан.",
  terrain: "Барилга, гудамж өндрийн шугам дагана. Газар шорооны ажил бага, нягтрал бага.",
  hybrid: "Гол замын дагуу өндөр, тэгш газарт дунд, налууд нам барилга.",
};
const VIEWS: { v: ScenView; label: string; d: string }[] = [
  { v: "plan", label: "Төлөвлөгөө", d: "M3 17V7l5-3v13m0-8 5-3v11m0-7h4v7M2 17h16" },
  { v: "floors", label: "Давхар", d: "M4 17V5h5v12m0 0V9h7v8M2 17h16M6 8h1m-1 3h1m-1 3h1m5-3h2m-2 3h2" },
  { v: "streets", label: "Гудамж", d: "M6 2 3 18m11-16 3 16M10 2v3m0 4v2m0 4v3" },
  { v: "green", label: "Ногоон", d: "M10 18v-6m0 0c-4 0-6-3-6-6 3 0 6 2 6 6Zm0 0c4 0 6-3 6-6-3 0-6 2-6 6Z" },
];
const METRIC_ICON = {
  area: "M7 3H3v4m10-4h4v4M3 13v4h4m10-4v4h-4M6 14l8-8m-4 0h4v4",
  hh: "M3 9 10 3l7 6v8H3zm5 8v-5h4v5",
  pop: "M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 8c0-3 2-5 5-5s5 2 5 5m2-8a2.5 2.5 0 1 0 0-5m1 13c0-2-1-4-3-5",
  bld: "M4 17V3h8v14m0-9h4v9M2 17h16M7 6h2m-2 3h2m-2 3h2",
};

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className={s.switchRow}><span>{label}</span>
    <span className={s.switchControl}><input type="checkbox" role="switch" checked={checked} onChange={e => onChange(e.target.checked)} /><span className={s.switchTrack} aria-hidden="true" /></span>
  </label>;
}

export default function ScenarioControls({ q }: { q: ScenQty }) {
  const { scen, setScen, setCleared, scenView, setScenView, scenExisting, setScenExisting, scenMask, setScenMask } = useApp();
  const site = (k: "A" | "B") => { setScen({ ...scen, site: k }); setCleared(k); };
  const metrics = [
    { label: "Төлөвлөх талбай", value: nf(q.zoneHa, 1), unit: "га", d: METRIC_ICON.area },
    { label: "Шинэ сууц", value: nf(q.hh), unit: "айл", d: METRIC_ICON.hh },
    { label: "Шинэ хүн ам", value: nf(q.pop), unit: "хүн", d: METRIC_ICON.pop },
    { label: "Шинэ барилга", value: nf(q.bld), unit: q.bld ? `≤ ${q.maxFloors} давхар` : "", d: METRIC_ICON.bld },
  ];
  return <>
    <section className={`${s.control} ${s.header}`} aria-label="Төлөвлөх талбай">
      <span className={s.eyebrow}>ТӨЛӨВЛӨХ ТАЛБАЙ</span>
      <h3 className={s.title}>{scen.site === "A" ? "Сул ба чөлөөлж болох газар" : "Нягтлах газрыг нэмсэн"}</h3>
      <div className={s.boundaryChoices} role="group" aria-label="Төлөвлөх талбай">
        {(["A", "B"] as const).map(k => <button key={k} type="button" aria-pressed={scen.site === k} onClick={() => site(k)}>
          {k === "A" ? "Сул + чөлөөлөх" : "+ Нягтлах газар"} · {nf(CLEARANCE[k], 1)} га</button>)}
      </div>
    </section>

    <section className={`${s.control} ${s.zones}`} aria-label="Загвар сонгох">
      <div className={s.sectionHead}><h3 className={s.sectionTitle}>Загвар сонгох <span className={s.count}>{PLAN_IDS.indexOf(scen.id) + 1}/{PLAN_IDS.length}</span></h3></div>
      <div className={s.planGrid} role="group" aria-label="Төлөвлөлтийн загвар">
        {PLAN_IDS.map(id => <button key={id} type="button" aria-pressed={scen.id === id} onClick={() => setScen({ ...scen, id })}>
          <Icon d={PLAN_ICON[id]} /><span>{PLAN_NAMES[id]}</span></button>)}
      </div>
    </section>

    <section className={`${s.control} ${s.summary}`} aria-label="Хувилбарын үзүүлэлт">
      <div className={s.summaryHead}>
        <div className={s.summaryName}><span className={s.eyebrow}>ЗАГВАР</span><h3 className={s.summaryTitle}>{PLAN_NAMES[scen.id]}</h3></div>
        <button type="button" className={s.focusButton} onClick={() => window.dispatchEvent(new CustomEvent("scen-focus"))} aria-label="Төлөвлөх талбай руу ойртох">
          <Icon size={15} d="M7 3H3v4m10-4h4v4M3 13v4h4m10-4v4h-4M10 7.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z" /><span>Ойртох</span>
        </button>
      </div>
      <p className={s.planNote}>{PLAN_NOTES[scen.id]}</p>
      <dl className={s.metrics}>
        {metrics.map(m => <div key={m.label} className={s.metric}><dt>{m.label}</dt>
          <dd><span className={s.metricIcon}><Icon size={26} d={m.d} /></span><span className={s.metricValue}><strong>{m.value}</strong><span>{m.unit}</span></span></dd></div>)}
      </dl>
      <div className={s.floorRow}><span>Давхрын тохируулга</span>
        <div className={s.boundaryChoices} role="group" aria-label="Давхрын тохируулга">
          {[-2, -1, 0, 1, 2, 3].map(d => <button key={d} type="button" aria-pressed={scen.floorDelta === d} onClick={() => setScen({ ...scen, floorDelta: d })}>{d > 0 ? `+${d}` : d}</button>)}
        </div>
      </div>
    </section>

    <section className={`${s.control} ${s.layers}`} aria-label="Газрын зургийн харагдац">
      <h3 className={s.sectionTitle}>Харагдац</h3>
      <div className={s.viewGrid} role="group" aria-label="Харагдац сонгох">
        {VIEWS.map(x => <button key={x.v} type="button" aria-pressed={scenView === x.v} onClick={() => setScenView(x.v)}><Icon d={x.d} /><span>{x.label}</span></button>)}
      </div>
      <div className={s.switches}>
        <Switch label="Одоогийн гудамж" checked={scenExisting} onChange={setScenExisting} />
        <Switch label="Чөлөөлөхгүй газрыг далдлах" checked={scenMask} onChange={setScenMask} />
      </div>
    </section>
  </>;
}
