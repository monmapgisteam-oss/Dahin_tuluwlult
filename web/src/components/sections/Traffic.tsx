"use client";
// Үр өгөөж → Замын хөдөлгөөн: Сэлбэ төслийн микросимуляцийн хөдөлгүүрээр оргил цагийн гурван тохиолдлыг харьцуулна.
import { useEffect, useState } from "react";
import { setBenefitCompare, useBenefitCompare } from "@/lib/benefit";
import { useApp } from "@/lib/store";
import { P } from "@/lib/config";
import { nf, pct } from "@/lib/format";
import { PLAN_NAMES } from "@/lib/plans";
import { CASES, CLS, IDLE_COLOR, SPEED_COLOR, trafficKey, type CaseId, type Result } from "@/lib/traffic/sim";
import { FAST_KMH, SLOW_KMH } from "@/lib/traffic/trafficSnapshot";
import { APPROACH_M, QUEUE_RULES } from "@/lib/traffic/junctionStats";
import type { TrafficStats } from "@/lib/traffic/trafficMonitor";
import { CAR_COLORS, runTraffic, setTraffic, startReplay, useTraffic } from "@/lib/trafficStore";
import { Flag, Kpi, Section, tip } from "../ui";
import s from "./Traffic.module.css";

export const SPEED_LEG = [{ c: SPEED_COLOR[0], l: "Удаан (хязгаарын < 40%)" }, { c: SPEED_COLOR[1], l: "Дунд (40–70%)" }, { c: SPEED_COLOR[2], l: "Чөлөөтэй (≥ 70%)" }, { c: IDLE_COLOR, l: "Машин бараг яваагүй" }];
const T = P.traffic;
const maxKmh = Math.max(...CLS.map(c => c.kmh));
const labels = { now: "Бодит зам", plan: "Төлөвлөгөө", dense: "Нягтруулсан" };
const bands = ["Зогссон (<1)", `1–<${SLOW_KMH}`, `${SLOW_KMH}–<${FAST_KMH}`, `≥${FAST_KMH}`];
export const CAR_LEG = bands.map((l, i) => ({ c: CAR_COLORS[i], l: l + " км/ц" }));
const clock = (t: number) => [Math.floor(t / 60), Math.floor(t % 60)].map(n => String(n).padStart(2, "0")).join(":");

function SpeedGauge({ kmh }: { kmh: number }) {
  const fraction = Math.min(1, Math.max(0, kmh / maxKmh));
  const arc = "M15.83 85.5 A51 51 0 1 1 104.17 85.5";
  return <figure className={s.dial}>
    <svg viewBox="0 0 120 104" role="img" aria-label={`Дундаж хурд ${nf(kmh, 1)} км/ц`}>
      <g fill="none" strokeWidth="8" strokeLinecap="round">
        <path d={arc} stroke="var(--line-strong)" />
        <path d={arc} pathLength={100} stroke="var(--side)" strokeDasharray="100 100" strokeDashoffset={100 * (1 - fraction)} />
      </g>
      {Array.from({ length: 13 }, (_, i) =>
        <line key={i} x1="60" y1="18" x2="60" y2={i % 2 ? 21 : 24} transform={`rotate(${20 * i - 120} 60 60)`} stroke="var(--ink-3)" />)}
      <circle cx="60" cy="9" r="4" fill="var(--ink)" stroke="var(--side)" strokeWidth="2"
        transform={`rotate(${240 * fraction - 120} 60 60)`} />
      <text x="60" y="62" className={s.dialNumber}>{nf(kmh, 1)}</text>
      <text x="60" y="78">км/ц</text>
      <text x="16" y="102">0</text><text x="104" y="102">{maxKmh}</text>
    </svg>
    <figcaption>Дундаж хурд</figcaption>
  </figure>;
}

function Speeds({ id, label, stats }: { id: CaseId; label: string; stats: TrafficStats }) {
  const { cars, speedBins } = stats;
  return <article className={s.card} data-case={id} aria-label={label}>
    <header><strong>Хурдны тархалт</strong><span>{label}</span></header>
    {cars ? <>
      <div className={s.chart}>
        <SpeedGauge kmh={stats.kmh} />
        <table className={s.bins}>
          <thead><tr><th scope="col">км/ц</th><th scope="col">Машин</th></tr></thead>
          <tbody>{speedBins.map((count, i) => <tr key={i}>
            <th scope="row">{bands[i]}</th>
            <td title={pct(100 * count / cars, 1)}><div>
              <span aria-hidden="true"><i style={{ width: `${100 * count / cars}%`, background: CAR_COLORS[i] }} /></span>
              <b>{nf(count)}</b>
            </div></td>
          </tr>)}</tbody>
        </table>
      </div>
      <dl className={s.totals}>
        <div><dt>Нийт машин</dt><dd>{nf(cars)}</dd></div>
        <div><dt>Хөдөлгөөнтэй</dt><dd>{pct(100 * (cars - speedBins[0]) / cars, 1)}</dd></div>
        <div><dt>Зогссон</dt><dd>{pct(100 * speedBins[0] / cars, 1)}</dd></div>
      </dl>
    </> : <span className="muted">Зам дээр машин алга.</span>}
  </article>;
}

function Movement({ id, label, stats }: { id: CaseId; label: string; stats: TrafficStats }) {
  const { flow, meanWait, cars, junctions: { total, congested, busiest } } = stats;
  const rule = QUEUE_RULES.map(r => nf(r.cars) + " машин " + nf(r.seconds) + " секунд").join(" эсвэл ");
  return <article className={s.card} data-case={id} aria-label={label + " · Хөдөлгөөний төлөв"}>
    <header><strong>Хөдөлгөөний төлөв</strong><span>{label}</span></header>
    <dl className={s.totals}>
      <div {...tip("Одоогийн хурд, чөлөөт урсгалын хурдны харьцаа")}><dt>Урсгал</dt><dd>{cars ? pct(flow * 100, 1) : "—"}</dd></div>
      <div {...tip("Зам дээр байгаа машин бүрийн зогсож хүлээсэн нийт хугацааны дундаж")}><dt>Дундаж хүлээлт</dt><dd>{cars ? nf(meanWait, 1) + " сек" : "—"}</dd></div>
      <div {...tip("Уулзварын өмнөх " + APPROACH_M + " м-т " + rule + " хүлээвэл түгжрэлтэй.")}>
        <dt>Түгжрэлтэй уулзвар</dt><dd>{nf(congested.length)} / {nf(total)}</dd>
      </div>
    </dl>
    <div className={s.wait}>
      {busiest.length ? <>Хамгийн урт дараалал <b>{nf(busiest[0].queued)} машин · {nf(busiest[0].longestWait, 1)} сек</b></> :
        "Уулзвар дээр хүлээж буй машин алга."}
    </div>
  </article>;
}

export default function Traffic() {
  const { scen } = useApp();
  const st = useTraffic(), key = trafficKey(scen);
  const compare = useBenefitCompare();
  const mode = compare ? "compare" : st.view;
  const [restart, setRestart] = useState(0);
  useEffect(() => runTraffic(key), [key]);
  useEffect(() => {
    setTraffic({ playing: compare && !window.matchMedia("(prefers-reduced-motion: reduce)").matches });
    return () => setTraffic({ playing: false });
  }, [compare]);
  useEffect(() => startReplay(key, mode), [key, mode, restart]);
  const sides: CaseId[] = compare ? ["now", "plan"] : [st.view];
  const live = st.scen === key ? st.live : null;
  const R = st.results, plan = R.plan, dense = R.dense, now = R.now;
  const changes = plan && dense ? [plan.kmh - dense.kmh, dense.stopped - plan.stopped, plan.tripsH - dense.tripsH,
    ...(dense.tripMin != null && plan.tripMin != null ? [dense.tripMin - plan.tripMin] : [])] : [];
  const improves = changes.length === 4 && changes.every(d => d > 0);
  const worsens = changes.length === 4 && changes.every(d => d < 0);
  const row = (label: string, f: (r: Result) => string, hint?: string) => (
    <tr><td {...(hint ? tip(hint) : {})}>{label}</td>{CASES.map((c) => <td key={c.id} className="r num">{R[c.id] ? f(R[c.id]!) : st.busy === c.id ? `${Math.round(st.prog * 100)}%` : "…"}</td>)}</tr>);
  return (
    <Section title="Өглөөний оргил цаг" right={
      <button className={s.compare} aria-pressed={compare} onClick={() => setBenefitCompare(!compare)}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="3" width="16" height="14" rx="2" /><path d="M10 1v18" /></svg>
        Харьцуулах
      </button>}>
      <div className={s.context}><span>Хөдөлгөөний загвар</span><Flag f="ТААМАГЛАЛ" /></div>
      {!compare && <div className="trafBar">
        <div className="segTabs" role="group" aria-label="Газрын зурагт харуулах тохиолдол">{CASES.map((c) => (
          <button key={c.id} className={st.view === c.id ? "on" : ""} aria-pressed={st.view === c.id}
            onClick={() => setTraffic({ view: c.id })} {...tip(c.note)}>{c.label}</button>))}</div>
      </div>}
      <div className={s.controls}>
        <button className={s.play} disabled={!live} aria-pressed={st.playing} onClick={() => setTraffic({ playing: !st.playing })}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d={st.playing ? "M3 2h4v12H3zm6 0h4v12H9z" : "M4 2l10 6-10 6Z"} /></svg>
          {st.playing ? "Түр зогсоох" : "Тоглуулах"}
        </button>
        <button className={s.reset} disabled={!live && !st.replayError} title="Эхнээс нь" aria-label="Эхнээс нь"
          onClick={() => { setTraffic({ playing: false }); setRestart(n => n + 1); }}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4v5h5M3 9a7 7 0 1 1 1 5" /></svg>
        </button>
        <span className="num" aria-label="Симуляцийн хугацаа">{live ? clock(live.t) : "– – : – –"}</span>
        <div className={s.speeds} role="group" aria-label="Тоглуулах хурд">{[1, 5, 20].map(speed =>
          <button key={speed} aria-pressed={st.speed === speed} onClick={() => setTraffic({ speed })}>×{speed}</button>)}</div>
      </div>
      {st.replayError ? <p className="statusErr" role="alert">{st.replayError}</p>
        : !live ? <div className="muted" role="status">Хөдөлгөөнийг бэлтгэж байна…</div>
        : sides.map(id => live.sides[id] && <Speeds key={id} id={id}
          label={id === "plan" ? PLAN_NAMES[scen.id] : labels[id]} stats={live.sides[id]} />)}
      {st.err && st.err !== st.replayError && <p className="statusErr" role="alert">{st.err}</p>}
      {live && sides.map(id => live.sides[id] && <Movement key={id} id={id}
        label={id === "plan" ? PLAN_NAMES[scen.id] : labels[id]} stats={live.sides[id]} />)}
      <details className={s.details} key={compare ? "pair" : "single"} open={!compare}>
      <summary>Гурван хувилбар · Дундаж үзүүлэлт
        {st.busy && <span className="muted">{labels[st.busy]} {pct(100 * st.prog)}</span>}
      </summary>
      {plan && dense && now && <div className="kpis two">
        <Kpi label="Гудамж шинэчлэхгүй бол" value={nf(dense.kmh, 0)} unit="км/ц" sub={`гарах хүртэл ${nf(dense.tripMin, 1)} мин · зогссон ${nf(dense.stopped, 0)}%`} tone={dense.kmh < now.kmh * 0.8 ? "bad" : undefined} />
        <Kpi label="Төлөвлөсөн гудамжтай" value={nf(plan.kmh, 0)} unit="км/ц" sub={`гарах хүртэл ${nf(plan.tripMin, 1)} мин · зогссон ${nf(plan.stopped, 0)}%`} tone={improves ? "good" : worsens ? "bad" : "warn"} />
      </div>}
      <table className="tbl trafTbl"><thead><tr><th />{CASES.map((c) => <th key={c.id} className="r">{c.label}</th>)}</tr></thead><tbody>
        {row("Өрх", (r) => nf(r.hh))}
        {row("Гэрээс гарах машин/цаг", (r) => nf(r.genH), `Өрх × ${T.carsPerHh} машин × оргил цагт гарах ${Math.round(T.peakShare * 100)}%`)}
        {row("Замын урт, км", (r) => nf(r.km, 1))}
        {row("Дундаж хурд, км/ц", (r) => nf(r.kmh, 1))}
        {row("Зогссон хугацаа, %", (r) => nf(r.stopped, 0), "Хэмжилтийн хугацаанд 1 км/ц-аас бага хурдтай байсан хувь")}
        {row("Гол замд гарах хүртэл, мин", (r) => nf(r.tripMin, 1), "Гэрээс гараад хамгийн ойрын гол замын гарцад хүрэх дундаж хугацаа")}
        {row("Гарч амжсан машин/цаг", (r) => nf(r.tripsH))}
        {row("Үйлчилсэн эрэлт, %", (r) => nf(r.served, 0), "Гарч амжсан / гэрээс гарсан машин")}
        {row("Сүлжээнд байгаа машин", (r) => nf(r.cars), "Хэмжилтийн төгсгөлд")}
      </tbody></table>
      </details>
    </Section>
  );
}
