"use client";
// Нэг төлөвлөгөө, нэг самбар: загвар сонгох → гол тоо → зургийн өнгө.
import { useApp, type ScenView } from "@/lib/store";
import { PLAN_IDS, PLAN_NAMES, type PlanId } from "@/lib/plans";
import { nf } from "@/lib/format";
import { setZoneNames, useZoneNames } from "@/lib/planZones";
import StreetPanel from "./StreetPanel";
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
/** Загвар бүрийн гол санаа — planning/master.py-ийн зохиомжтой ижил. */
const PLAN_NOTES: Record<PlanId, string> = {
  soft: "Горхи дагасан цэцэрлэг, урагш нээлттэй хашаатай намхан байрууд",
  super: "Урагшаа нээлттэй том хүрээ, дотор нь төв талбай, нуур",
  local20: "Өлзий хээтэй төв талбайгаас цацарсан гудамжууд",
  terrain: "Энгэр дагасан дэнжийн байшингууд, дундуур нь горхи",
  hybrid: "Нуур руу харсан хагас дугуй хороолол, цамхаг барилгууд",
};
const VIEWS: { v: ScenView; label: string }[] = [{ v: "plan", label: "Төлөвлөгөө" }, { v: "floors", label: "Давхраар" }];

export function PlanPicker({ value, onChange }: { value: PlanId; onChange: (id: PlanId) => void }) {
  return <div className={s.planGrid} role="group" aria-label="Төлөвлөлтийн загвар">
    {PLAN_IDS.map(id => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>
      <Icon d={PLAN_ICON[id]} size={20} /><span>{PLAN_NAMES[id]}</span>
    </button>)}
  </div>;
}

export function PlanSelection() {
  const { scen, setScen } = useApp();
  return <section className={s.control} aria-label="Загвар"><PlanPicker value={scen.id} onChange={id => setScen({ ...scen, id })} /></section>;
}

export default function ScenarioControls({ q }: { q: ScenQty }) {
  const { scen, scenView, setScenView } = useApp(), names = useZoneNames();
  const metrics = [
    ["Шинэ айл", nf(q.hh), ""], ["Оршин суугч", nf(q.pop), ""],
    ["Шинэ барилга", nf(q.bld), ""], ["Хамгийн өндөр", nf(q.maxFloors), "давхар"],
    ["Ногоон талбай", nf(q.greenM2 / 1e4, 0), "га"], ["Сургууль, цэцэрлэг", `${nf(q.schoolN)} + ${nf(q.kinderN)}`, ""],
  ];
  return <>
    <PlanSelection />
    <section className={`${s.control} ${s.summary}`} aria-label="Хувилбарын үзүүлэлт">
      <div className={s.summaryHead}>
        <h3 className={s.summaryTitle}>{PLAN_NAMES[scen.id]}</h3>
        <div className={s.focusPair}>
          <button type="button" className={s.focusButton} onClick={() => window.dispatchEvent(new CustomEvent("scen-focus", { detail: "heart" }))}><span>Төв хэсэг</span></button>
          <button type="button" className={s.focusButton} onClick={() => window.dispatchEvent(new CustomEvent("scen-focus"))}><span>Бүтнээр</span></button>
        </div>
      </div>
      <p className={s.planNote}>{PLAN_NOTES[scen.id]}</p>
      <dl className={s.metrics}>
        {metrics.map(([label, value, unit]) => <div key={label}><dt>{label}</dt><dd>{value} <small>{unit}</small></dd></div>)}
      </dl>
    </section>
    <section className={s.control} aria-label="Зургийн өнгө">
      <div className={s.viewPair} role="group" aria-label="Харагдац сонгох">
        {VIEWS.map(x => <button key={x.v} type="button" aria-pressed={scenView === x.v} onClick={() => setScenView(x.v)}>{x.label}</button>)}
        <button type="button" className={s.wide} aria-pressed={names} onClick={() => setZoneNames(!names)}>Бүсийн нэр</button>
      </div>
    </section>
    <StreetPanel />
  </>;
}
