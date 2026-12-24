"use client";
// Үр өгөөж → Замын хөдөлгөөн. Сэлбийн хөдөлгүүрээр одоогийн болон төлөвлөсөн замыг харьцуулна.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { P } from "@/lib/config";
import { nf, pct } from "@/lib/format";
import { PLAN_NAMES } from "@/lib/plans";
import { CASES, CLS, IDLE_COLOR, SPEED_COLOR, trafficKey, type CaseId, type SignalLight } from "@/lib/traffic/sim";
import { FAST_KMH, SLOW_KMH } from "@/lib/traffic/trafficSnapshot";
import { DAY_PEAK_FACTOR, DAY_PEAKS, DAY_SECONDS, dayFactor, type TrafficDay } from "@/lib/traffic/diurnal";
import { APPROACH_M, QUEUE_RULES } from "@/lib/traffic/junctionStats";
import { KTMS_CENTRE } from "@/lib/traffic/ktms";
import type { TrafficStats } from "@/lib/traffic/trafficMonitor";
import { focusSignal, LAMP, mainHeads } from "@/lib/traffic/signalDisplay";
import { CAR_COLORS, runTraffic, setTraffic, startReplay, subscribeReplay, useTraffic, type TrafficState } from "@/lib/trafficStore";
import { Section, tip } from "../ui";
import s from "./Traffic.module.css";

export const SPEED_LEG = [{ c: SPEED_COLOR[0], l: "Удаан (хязгаарын < 40%)" }, { c: SPEED_COLOR[1], l: "Дунд (40–70%)" }, { c: SPEED_COLOR[2], l: "Чөлөөтэй (≥ 70%)" }, { c: IDLE_COLOR, l: "Машин бараг яваагүй" }];
const T = P.traffic;
const maxKmh = Math.max(...CLS.map(c => c.kmh));
const bands = ["Зогссон (<1)", `1–<${SLOW_KMH}`, `${SLOW_KMH}–<${FAST_KMH}`, `≥${FAST_KMH}`];
export const CAR_LEG = bands.map((l, i) => ({ c: CAR_COLORS[i], l: l + " км/ц" }));
const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
const clock = (t: number) => pad(t / 60) + ":" + pad(t % 60);
const timeOfDay = (t: number) => pad(t / 3600) + ":" + clock(t % 3600);
const hours = [0, 6, 12, 18, 24];
const curveY = (day: TrafficDay, t: number) => 44 - 40 * dayFactor(day, t) / DAY_PEAK_FACTOR[day];
// Зөвхөн харагдацад: 5 минутын алхамтай утгыг ±40 минутаар зөөлрүүлж, Catmull-Rom муруйгаар зурна.
function smoothDay(day: TrafficDay) {
  const raw = Array.from({ length: 289 }, (_, i) => curveY(day, i * 300));
  const k = Array.from({ length: 17 }, (_, j) => Math.exp(-(((j - 8) / 4) ** 2) / 2));
  return raw.map((_, i) => {
    let sum = 0, w = 0;
    k.forEach((kw, j) => { const v = raw[i + j - 8]; if (v != null) { sum += v * kw; w += kw; } });
    return sum / w;
  });
}
function smoothPath(ys: number[]) {
  let d = `M0 ${ys[0].toFixed(2)}`;
  for (let i = 0; i < ys.length - 1; i++) {
    const y0 = ys[i - 1] ?? ys[i], y1 = ys[i], y2 = ys[i + 1], y3 = ys[i + 2] ?? y2;
    d += `C${(i + 1 / 3).toFixed(2)} ${(y1 + (y2 - y0) / 6).toFixed(2)} ${(i + 2 / 3).toFixed(2)} ${(y2 - (y3 - y1) / 6).toFixed(2)} ${i + 1} ${y2.toFixed(2)}`;
  }
  return d;
}

function Playback({ st, daily, restart }: { st: TrafficState; daily: boolean; restart: () => void }) {
  const { day = "work", speed, playing, live } = st;
  const id = useId();
  const [draft, setDraft] = useState<number | null>(null);
  const dragging = useRef(false);
  const t = draft ?? live?.t ?? st.time ?? 0;
  const atEnd = daily && t >= DAY_SECONDS;
  const time = timeOfDay(t);
  const x = t / DAY_SECONDS * 288;
  const ys = useMemo(() => daily ? smoothDay(day) : [], [daily, day]);
  const curve = useMemo(() => ys.length ? smoothPath(ys) : "", [ys]);
  const yAt = (sec: number) => { const f = Math.min(288, Math.max(0, sec / 300)), i = Math.floor(f), a = ys[i] ?? 44; return a + ((ys[i + 1] ?? a) - a) * (f - i); };

  // Preview a drag locally. Only rebuild the network once the user releases.
  function seek(seconds: number, play = playing) {
    setDraft(null);
    if (seconds === st.time) restart();
    setTraffic({ time: seconds, playing: play && seconds < DAY_SECONDS });
  }
  const play = <button className={s.play} disabled={!live} aria-pressed={playing}
    onClick={() => atEnd ? seek(0, true) : setTraffic({ playing: !playing })}>
    <svg viewBox="0 0 16 16" aria-hidden="true"><path d={playing ? "M3 2h4v12H3zm6 0h4v12H9z" : "M4 2l10 6-10 6Z"} /></svg>
    {playing ? "Түр зогсоох" : atEnd ? "Дахин тоглуулах" : "Тоглуулах"}
  </button>;
  const reset = <button className={s.reset} disabled={!live && !st.replayError} title="Эхнээс нь" aria-label="Эхнээс нь"
    onClick={() => { if (daily) seek(0, false); else { setTraffic({ playing: false }); restart(); } }}>
    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4v5h5M3 9a7 7 0 1 1 1 5" /></svg>
  </button>;
  const speeds = <div className={s.speeds} role="group" aria-label="Тоглуулах хурд">
    {(daily || speed === 60 ? [1, 5, 20, 60] : [1, 5, 20]).map(n =>
      <button key={n} aria-pressed={speed === n} onClick={() => setTraffic({ speed: n })}>×{n}</button>)}
  </div>;
  if (!daily) return <div className={s.controls}>
    {play}{reset}
    <span className="num" aria-label="Симуляцийн хугацаа">{live ? clock(live.t) : "– – : – –"}</span>
    {speeds}
  </div>;

  const demand = "Ажлын өдрийн оргилтой харьцуулсан эрэлт " + pct(100 * dayFactor(day, t), 1);
  return <div className={`${s.card} ${s.controls} ${s.daily}`}>
    <div className={s.days} role="group" aria-label="Өдрийн төрөл">
      {(["work", "rest"] as const).map(d => <button key={d} aria-pressed={day === d}
        onClick={() => { if (day !== d) setTraffic({ day: d, time: Math.floor(t) }); }}>
        {d === "work" ? "Ажлын өдөр" : "Амралтын өдөр"}
      </button>)}
    </div>
    <div className={s.clockRow}>
      <span className={s.clock} aria-label="Симуляцийн хугацаа">{time.slice(0, 5)}<small>{time.slice(5)}</small></span>
      {play}{reset}
    </div>
    <div className={s.timeline} title={demand}>
      <svg viewBox="0 0 288 46" preserveAspectRatio="none" role="img" aria-label={demand}>
        <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".29" />
          <stop offset="100%" stopColor="currentColor" stopOpacity=".03" />
        </linearGradient></defs>
        {hours.map(hour => <line key={hour} x1={hour * 12} x2={hour * 12} y1="0" y2="46" stroke="var(--line)" />)}
        <path d={curve + "V46H0Z"} fill={`url(#${id})`} />
        <path d={curve} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        <line x1={x} x2={x} y1="0" y2="46" stroke="var(--ink-2)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        <path d={`M${x} ${yAt(t)}h0`} strokeLinecap="round" stroke="currentColor" strokeWidth="6" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className={s.track}><i style={{ width: t / DAY_SECONDS * 100 + "%" }} /></div>
      <input type="range" min={0} max={DAY_SECONDS} step={60} value={t}
        aria-label="Хөдөлгөөний цаг сонгох" aria-valuetext={time}
        onPointerDown={e => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); }}
        onChange={e => dragging.current ? setDraft(e.currentTarget.valueAsNumber) : seek(e.currentTarget.valueAsNumber)}
        onPointerUp={e => { dragging.current = false; seek(e.currentTarget.valueAsNumber); }}
        onPointerCancel={() => { dragging.current = false; setDraft(null); }} />
    </div>
    <div className={s.ticks} aria-hidden="true">{hours.map(hour => <span key={hour}>{pad(hour)}</span>)}</div>
    <div className={s.shortcuts}>
      <div className={s.speeds} role="group" aria-label="Оргил цаг">
        <span>Оргил</span>
        {DAY_PEAKS[day].map(p => <button key={p} title="Оргил цаг руу шилжих"
          aria-pressed={Math.floor(t / 60) === p / 60} onClick={() => seek(p)}>{timeOfDay(p).slice(0, 5)}</button>)}
      </div>
      {speeds}
    </div>
  </div>;
}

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
        <div><dt>Нийт машин</dt><dd>{nf(cars)}
          {id === "now" && <small className={s.busCount} {...tip("Нийт машинд багтсан автобус")}>
            <svg viewBox="0 0 24 9" aria-hidden="true">
              <rect x=".5" y=".5" width="23" height="8" rx="2" fill="currentColor" />
              <path d="M3 2v5m5-5v5m5-5v5m6-5v5" stroke="var(--surface-2)" strokeWidth="2" />
            </svg>
            {nf(stats.buses)} автобус
          </small>}
        </dd></div>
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

const phaseName = { red: "Улаан", yellow: "Шар", green: "Ногоон" };
function TrafficSignals() {
  const [lights, setLights] = useState<SignalLight[]>([]);
  useEffect(() => {
    let previous: SignalLight[] = [];
    return subscribeReplay("now", (_, next) => {
      if (previous.length === next.length && next.every((h, i) =>
        h.phase === previous[i].phase && h.leftPhase === previous[i].leftPhase)) return;
      previous = next;
      setLights(next);
    });
  }, []);
  const heads = mainHeads(lights);
  if (!heads.size) return null;
  const lamp = (p?: SignalLight["phase"]) => p && <span aria-label={phaseName[p]} role="img" title={phaseName[p]}>
    <i style={{ background: LAMP[p] }} />
  </span>;
  return <details className={s.details}>
    <summary>Гэрлэн дохио<span className="muted">{heads.size} уулзвар · Загвар</span></summary>
    <div className={s.signalList}>
      <div><span>Уулзвар</span><span>Гол зам</span><span {...tip("Гол замаас зүүн эргэх тусдаа дохио")}>↰ Зүүн</span><span>Хөндлөн</span></div>
      {Array.from(heads, ([name, main]) => {
        const cross = lights.find(l => l.j === name && l.code === 2);
        return <button type="button" key={name} onClick={() => focusSignal(main.hub!)} title={name + " руу ойртуулах"}>
          <span><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.6"/>
          </svg>{name}</span>{lamp(main.phase)}{lamp(main.leftPhase) ?? <span>–</span>}{lamp(cross?.phase)}
        </button>;
      })}
    </div>
  </details>;
}

export default function Traffic() {
  const { scen, benefitCompare: compare } = useApp();
  const st = useTraffic(), key = trafficKey(scen);
  const mode = compare ? "compare" : st.view;
  const [restart, setRestart] = useState(0);
  useEffect(() => runTraffic(key), [key]);
  useEffect(() => () => setTraffic({ playing: false }), [mode]);
  useEffect(() => startReplay(key, mode), [key, mode, restart, st.day, st.time]);
  const daily = mode === "now" || mode === "compare";
  const sides: CaseId[] = compare ? ["now", "plan"] : [st.view];
  const labelFor = (id: CaseId) => id === "now" ? "Одоо · UBHub" : PLAN_NAMES[scen.id];
  const live = st.scen === key ? st.live : null;
  return (
    <Section title={daily ? "24 цагийн хөдөлгөөн" : "Өглөөний оргил цаг"}>
      {!compare && <div className="trafBar">
        <div className="segTabs" role="group" aria-label="Газрын зурагт харуулах тохиолдол">{CASES.map((c) => (
          <button key={c.id} className={st.view === c.id ? "on" : ""} aria-pressed={st.view === c.id}
            onClick={() => setTraffic({ view: c.id })} {...tip(c.note)}>{c.label}</button>))}</div>
      </div>}
      <Playback st={st} daily={daily} restart={() => setRestart(n => n + 1)} />
      {daily && live?.sides.now?.ktms && <button type="button" className={s.circle}
        aria-label="КТМС-ийн тойрог руу ойртуулах" onClick={() => focusSignal(KTMS_CENTRE)}
        {...tip("Тойрог руу ойртуулах · 3 орцод 1 км/ц хүрэхгүй хурдтай машин · 2023 оны тооллого, загварын тооцоо")}>
        <span className={s.circleTitle}>
          <svg width="16" height="16" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" fill="none" aria-hidden="true">
            <path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/>
          </svg>
          КТМС-ийн тойрог <small className="muted">Загвар</small>
          <span>Зогссон <b>{nf(live.sides.now.ktms.stopped)}</b></span>
        </span>
        <span className={s.approaches}>{live.sides.now.ktms.arms.map(a =>
          <span key={a.name}>{a.name} <b>{nf(a.stopped)}</b></span>)}</span>
      </button>}
      {daily && <TrafficSignals />}
      {st.replayError ? <p className="statusErr" role="alert">{st.replayError}</p>
        : !live ? <div className="muted" role="status">Хөдөлгөөнийг бэлтгэж байна…</div>
        : sides.map(id => live.sides[id] && <Speeds key={id} id={id}
          label={labelFor(id)} stats={live.sides[id]} />)}
      {st.err && st.err !== st.replayError && <p className="statusErr" role="alert">{st.err}</p>}
      {live && sides.map(id => live.sides[id] && <Movement key={id} id={id}
        label={labelFor(id)} stats={live.sides[id]} />)}
    </Section>
  );
}
