"use client";
// Үр өгөөж → Замын хөдөлгөөн: Сэлбэ төслийн микросимуляцийн хөдөлгүүрээр оргил цагийн гурван тохиолдлыг харьцуулна.
import { useEffect } from "react";
import { useApp } from "@/lib/store";
import { P } from "@/lib/config";
import { nf } from "@/lib/format";
import { CASES, IDLE_COLOR, SPEED_COLOR, type Result } from "@/lib/traffic/sim";
import { runTraffic, setTraffic, useTraffic } from "@/lib/trafficStore";
import { Flag, Kpi, Section, tip } from "../ui";

export const SPEED_LEG = [{ c: SPEED_COLOR[0], l: "Удаан (хязгаарын < 40%)" }, { c: SPEED_COLOR[1], l: "Дунд (40–70%)" }, { c: SPEED_COLOR[2], l: "Чөлөөтэй (≥ 70%)" }, { c: IDLE_COLOR, l: "Машин бараг яваагүй" }];
const T = P.traffic;

export default function Traffic() {
  const { scen } = useApp();
  const st = useTraffic(), key = `${scen.id}_${scen.maxPhase}`;
  useEffect(() => { if (st.scen !== key) runTraffic(key); }, [key, st.scen]);
  const R = st.results, plan = R.plan, dense = R.dense, now = R.now;
  // төлөвлөсөн сүлжээ «гудамжгүй нягтруулсан»-аас сайн гарсан үзүүлэлтийн тоо (хурд, зогсолт, нэвтрүүлэлт)
  const better = plan && dense ? +(plan.kmh > dense.kmh) + +(plan.stopped < dense.stopped) + +(plan.tripsH > dense.tripsH) : 0;
  const row = (label: string, f: (r: Result) => string, hint?: string) => (
    <tr><td {...(hint ? tip(hint) : {})}>{label}</td>{CASES.map((c) => <td key={c.id} className="r num">{R[c.id] ? f(R[c.id]!) : st.busy === c.id ? `${Math.round(st.prog * 100)}%` : "…"}</td>)}</tr>);
  return (
    <Section title="Замын хөдөлгөөн · өглөөний оргил цаг" right={<Flag f="ТААМАГЛАЛ" />}>
      {st.err && <p className="statusErr" role="alert">Симуляци: {st.err}</p>}
      {plan && dense && now && <div className="kpis two">
        <Kpi label="Гудамж шинэчлэхгүй бол" value={nf(dense.kmh, 0)} unit="км/ц" sub={`гарах хүртэл ${nf(dense.tripMin, 1)} мин · зогссон ${nf(dense.stopped, 0)}%`} tone={dense.kmh < now.kmh * 0.8 ? "bad" : undefined} />
        <Kpi label="Төлөвлөсөн гудамжтай" value={nf(plan.kmh, 0)} unit="км/ц" sub={`гарах хүртэл ${nf(plan.tripMin, 1)} мин · зогссон ${nf(plan.stopped, 0)}%`} tone={better === 3 ? "good" : better === 0 ? "bad" : "warn"} />
      </div>}
      {plan && dense && now && <p className="trafVerdict" role="status">
        <b>{better === 3 ? "Шинэ гудамж ачааллыг дааж байна." : better === 0 ? "Шинэ гудамж ачааллыг даахгүй байна." : "Үр дүн холимог."}</b>{" "}
        Өрх {nf(now.hh)} → {nf(plan.hh)} болоход: дундаж хурд {nf(dense.kmh, 1)} → {nf(plan.kmh, 1)} км/ц, зогссон машин {nf(dense.stopped, 0)} → {nf(plan.stopped, 0)}%,
        цагт гарч амжсан машин {nf(dense.tripsH)} → {nf(plan.tripsH)} (гудамж шинэчлэхгүй → төлөвлөсөн). Одоо: {nf(now.kmh, 1)} км/ц, {nf(now.tripsH)} машин/цаг.
      </p>}
      <div className="trafBar">
        <div className="segTabs" role="group" aria-label="Газрын зурагт харуулах тохиолдол">{CASES.map((c) => (
          <button key={c.id} className={st.view === c.id ? "on" : ""} disabled={!R[c.id]} onClick={() => setTraffic({ view: c.id, live: null })} {...tip(c.note)}>{c.label}</button>))}</div>
      </div>
      <div className="row">
        <button className="btn" disabled={!R[st.view]} aria-pressed={st.playing} onClick={() => setTraffic({ playing: !st.playing })}>{st.playing ? "❚❚ Зогсоох" : "▶ Тоглуулах"}</button>
        <div className="seg" role="group" aria-label="Хурд">{[1, 5, 20].map((s) => <button key={s} className={st.speed === s ? "on" : ""} onClick={() => setTraffic({ speed: s })}>×{s}</button>)}</div>
        <span className="muted num">{st.live ? `${Math.floor(st.live.t / 60)} мин · ${nf(st.live.cars)} машин` : st.busy ? "тооцож байна…" : ""}</span>
      </div>
      <table className="tbl trafTbl"><thead><tr><th />{CASES.map((c) => <th key={c.id} className="r">{c.label}</th>)}</tr></thead><tbody>
        {row("Өрх", (r) => nf(r.hh))}
        {row("Гэрээс гарах машин/цаг", (r) => nf(r.genH), `Өрх × ${T.carsPerHh} машин × оргил цагт гарах ${Math.round(T.peakShare * 100)}%`)}
        {row("Замын урт, км", (r) => nf(r.km, 1))}
        {row("Дундаж хурд, км/ц", (r) => nf(r.kmh, 1))}
        {row("Зогссон машин, %", (r) => nf(r.stopped, 0), "Хэмжилтийн хугацаанд 1 км/ц-аас бага хурдтай байсан хувь")}
        {row("Гол замд гарах хүртэл, мин", (r) => nf(r.tripMin, 1), "Гэрээс гараад хамгийн ойрын гол замын гарцад хүрэх дундаж хугацаа")}
        {row("Гарч амжсан машин/цаг", (r) => nf(r.tripsH))}
        {row("Үйлчилсэн эрэлт, %", (r) => nf(r.served, 0), "Гарч амжсан / гэрээс гарсан машин. 100%-иас бага бол сүлжээнд машин хуримтлагдаж байна")}
        {row("Сүлжээнд байгаа машин", (r) => nf(r.cars), "Хэмжилтийн төгсгөлд")}
      </tbody></table>
      <ul className="notes">
        <li>Сэлбэ төслийн микросимуляцийн хөдөлгүүр: машин бүр урдахаа дагаж, уулзварт зам тавьж өгнө — түгжрэл нягтралаас өөрөө үүснэ.</li>
        <li>Гол замаар дамжин өнгөрөх урсгал: орц бүрээс {T.throughPerEntryH} машин/цаг. Тооллогын өгөгдөл байхгүй. Гэрлэн дохио, автобус ороогүй.</li>
        <li>Газрын зураг: гудамжны өнгө — хэмжсэн дундаж хурд (хязгаартай харьцуулсан); «Тоглуулах» дарвал машинууд хөдөлнө.</li>
      </ul>
    </Section>
  );
}
