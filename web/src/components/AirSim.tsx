"use client";
// Агаарын бохирдлын симуляц: гэр, байшин бүрийн яндан → PM2.5-ын газрын түвшний 1 цагийн концентрац (Гауссын загвар),
// 24 цагийн салхи (ERA5, Бөөрөлжүүтийн суурьшлын цэг) ба салхиар хөвөх утааны анимац. Бөөрөлжүүтийн тоос, үнэрийн
// симуляцийн (DustSim, OdorSection) аргыг ашиглав. Самбарын бүтэц нь Түгжрэлийн (Traffic) самбартай ижил.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { P } from "@/lib/config";
import { useRates } from "@/lib/benefit";
import { nf } from "@/lib/format";
import { deltaPct, fmtDelta, trend } from "@/lib/compare";
import { PLAN_NAMES } from "@/lib/plans";
import { AIR_BANDS, publishWind, setAir, useAir, type AirSeason, type AirState } from "@/lib/air/airStore";
import { CALM_COLORS, CALM_HIGH, createCalmModel } from "@/lib/air/calm";
import { referenceSpeed } from "@/lib/air/windField";
import { WIND_COLORS } from "@/lib/air/streamlines";
import { projectDem, type Dem } from "@/lib/projectDem";
import w from "./Wind.module.css";
import { STABILITY_LABEL, settling, type PlumeCase, type Stability } from "@/lib/air/dispersion";
import { AIR_SCALE as K } from "@/lib/air/appearance";
import { publishAir } from "@/lib/air/overlay";
import type { AirInput, Day, HourGrid, When } from "@/lib/air/fields";
import { useAirFields } from "@/lib/air/useAirFields";
import { Section, tip } from "./ui";
import s from "./sections/Traffic.module.css";

const R = 6378137;
/** lon/lat → газрын бодит метр (Web Mercator × cos φ0; 3 км хүрээнд хангалттай) */
const toM = (lon: number, lat: number): [number, number] =>
  [R * lon * Math.PI / 180 * K, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * K];
const STACK = { H: 4, sy0: 2, sz0: 1.5 };          // гэр ~3 м, байшин ~5 м яндан
const SEASON_DAYS = 240, COLD = 1.4;                // халаалтын улирал, хүйтэн сарын коэффициент
const EF_DEFAULT = 10;                              // кг PM2.5 / т нүүрс (түүхий нүүрс, уламжлалт зуух)
const MAX_DIST = 3000, MARGIN = MAX_DIST + 200, CELL = 20;
// Зуухны 24 цагийн ачаалал (харьцангуй): оройн гал түлэлт 18–21 цаг, өглөө 6–8 цаг, шөнө бага
const HEAT = [0.6, 0.4, 0.3, 0.3, 0.3, 0.5, 1.0, 1.4, 1.2, 0.8, 0.6, 0.5, 0.5, 0.5, 0.5, 0.6, 0.8, 1.3, 1.9, 2.2, 2.0, 1.6, 1.2, 0.9];
const HEAT_SUM = HEAT.reduce((a, b) => a + b, 0), HEAT_MAX = Math.max(...HEAT);
const SEASONS: [AirSeason, string][] = [["winter", "Өвөл"], ["autumn", "Намар"], ["spring", "Хавар"]];
const SEASON_LOAD: Record<AirSeason, number> = { winter: 1, autumn: 0.55, spring: 0.5 };   // халаалтын ачаалал өвөлтэй харьцуулахад
const pad = (n: number) => String(n).padStart(2, "0");
type WindHour = { h: number; u: number; dir: number | null; cls: Stability };
type WindSeason = { mean_speed: number; calm: number; rose: number[]; prevailing: number; hours: WindHour[] };
type Wind = { source: string; compass: string[]; seasons: Record<AirSeason, WindSeason> };

let windP: Promise<Wind | null> | null = null;
const loadWind = () => (windP ??= fetch("/air/wind.json").then(r => r.ok ? r.json() as Promise<Wind> : null).catch(() => null));

/** Тухайн цагийн салхи → тархалтын тохиолдол (ERA5-ын цагийн дундаж чиглэл; 16 чиглэлийн бутархай индекс) */
const plumeCase = (w: WindHour, fallback: number): PlumeCase =>
  ({ u10: Math.max(0.8, w.u), sector: (w.dir ?? fallback * 22.5) / 22.5, cls: w.cls, wake: STACK, vs: settling(1.5, 1500), maxDist: MAX_DIST });

/** Салхины сарнай (улирлын давтамж) + тухайн цагийн салхины сум (салхи үлээх зүг) */
function WindRose({ rose, dir, compass }: { rose: number[]; dir: number | null; compass: string[] }) {
  const top = Math.max(...rose), r0 = 8, r1 = 44, P = (r: number, a: number) => `${60 + r * Math.cos(a)} ${60 + r * Math.sin(a)}`;
  const petal = (i: number, f: number) => {
    const a0 = ((i - 0.42) * 22.5 - 90) * Math.PI / 180, a1 = ((i + 0.42) * 22.5 - 90) * Math.PI / 180, r = r0 + (r1 - r0) * f / top;
    return `M${P(r0, a0)}L${P(r, a0)}A${r} ${r} 0 0 1 ${P(r, a1)}L${P(r0, a1)}A${r0} ${r0} 0 0 0 ${P(r0, a0)}Z`;
  };
  return <figure className={s.dial}>
    <svg viewBox="0 0 120 120" role="img" aria-label="Салхины сарнай">
      {[0.5, 1].map(k => <circle key={k} cx="60" cy="60" r={r0 + (r1 - r0) * k} fill="none" stroke="var(--line)" />)}
      {rose.map((f, i) => <path key={i} d={petal(i, f)} fill="var(--side)" opacity={0.3 + 0.55 * f / top} />)}
      {dir != null && <g transform={`rotate(${dir + 180} 60 60)`}>
        <line x1="60" y1="96" x2="60" y2="28" stroke="var(--ink)" strokeWidth="2.2" strokeLinecap="round" />
        <path d="M60 20 L54.5 31 L65.5 31 Z" fill="var(--ink)" />
      </g>}
      {[0, 4, 8, 12].map(i => <text key={i} x={60 + 54 * Math.sin(i * Math.PI / 8)} y={64 - 54 * Math.cos(i * Math.PI / 8)}>{compass[i]}</text>)}
    </svg>
    <figcaption>Салхины сарнай</figcaption>
  </figure>;
}

export function AirScale({ display = "pm", onMap = false }: { display?: AirState["display"]; onMap?: boolean }) {
  const gradient = display === "calm" ? CALM_COLORS.join(", ") :
    display === "smoke" ? "#d6d6d6, #a7a5a3, #64605d" : AIR_BANDS.map(([, col]) => col).join(", ");
  return <div className="airScale" style={{ marginTop: 7, width: onMap ? 192 : undefined, maxWidth: "100%" }}>
    <i style={{ background: `linear-gradient(90deg, ${gradient})` }} />
    <div>{display === "calm" ? <><span>0 · Бага</span><span>50</span><span>Их · 100</span></>
      : display === "smoke" ? <><span>Сийрэг</span><span>Өтгөн</span></>
      : AIR_BANDS.map(([v]) => <span key={v}>{v}{v === AIR_BANDS.at(-1)?.[0] ? "+" : ""}</span>)}</div>
    {!onMap && display === "pm" && <em>PM2.5, мкг/м³</em>}
  </div>;
}

function AirMapControls({ hour, prevailing, whiteBuildings, calm }: {
  hour?: WindHour; prevailing?: number; whiteBuildings: boolean; calm: boolean;
}) {
  const [flowClock, setClock] = useState<{ start: number; pausedAt: number | null } | null>(null);
  const clock = calm ? null : flowClock;
  const [height, setHeight] = useState(10);
  const [dem, setDem] = useState<Dem | null>();
  const motion = useRef({ elapsed: 0, distance: 0, speed: 0 });
  const enabled = !!clock;
  const wind = useMemo(() => hour && prevailing != null ? ({
    u10: hour.u, sector: hour.dir == null ? prevailing : hour.dir / 22.5, cls: hour.cls,
  }) : null, [hour, prevailing]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    projectDem().then(data => { if (live) setDem(data); });
    return () => { live = false; };
  }, [enabled]);
  useEffect(() => {
    if (!clock || !wind || dem === undefined) {
      motion.current = { elapsed: 0, distance: 0, speed: 0 };
      publishWind(null);
      return;
    }
    // Carry travel across hours. A new speed applies only from the moment it changes.
    const now = clock.pausedAt ?? performance.now();
    const elapsed = (now - clock.start) / 1000;
    const last = motion.current;
    const distance = last.distance + (elapsed - last.elapsed) * last.speed;
    const speed = referenceSpeed(wind, height);
    motion.current = { elapsed, distance, speed };
    publishWind({ wind, height, dem, pausedAt: clock.pausedAt, start: speed ? now - 1000 * distance / speed : now });
  }, [clock, wind, height, dem]);
  useEffect(() => () => publishWind(null), []);
  const pause = () => {
    if (!clock) return;
    const now = performance.now();
    setClock(clock.pausedAt == null ? { ...clock, pausedAt: now }
      : { start: clock.start + now - clock.pausedAt, pausedAt: null });
  };
  return <div className={`${w.flow} ${s.controls}`}>
    <div className={w.switches}>
      {calm ? <span className={w.calmWind}>Салхигүй · 0 м/с</span> :
      <button type="button" className={w.toggle} disabled={!wind} aria-pressed={enabled} aria-expanded={enabled}
        onClick={() => setClock(clock ? null : { start: performance.now(), pausedAt: null })}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h10a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-3-3M4 16h10a3 3 0 1 1-3 3"/></svg>
        Салхины урсгал
        <i aria-hidden="true" />
      </button>}
      <button type="button" className={w.toggle} aria-pressed={whiteBuildings}
        onClick={() => setAir({ whiteBuildings: !whiteBuildings })} {...tip("Яндангүй цагаан барилгууд")}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 21h20M4 21V5l10-3v19m0-13 6 2v11M8 8h2m-2 4h2m-2 4h2m7-3h.5M17 17h.5"/></svg>
        Барилга
        <i aria-hidden="true" />
      </button>
    </div>
    {clock && wind && <>
      <div className={w.levels}>
        <span>Газраас</span>
        <div className={s.days} role="group" aria-label="Салхины өндөр">
          {[10, 30, 60, 100].map(z => <button key={z} type="button" aria-pressed={height === z}
            onClick={() => setHeight(z)}>{z} м</button>)}
        </div>
      </div>
      <div className={w.scale}>
        <span>0</span><i style={{ background: `linear-gradient(90deg,${WIND_COLORS.join(",")})` }} />
        <span>10+ м/с</span>
      </div>
      <small>{dem === null ? "Гадаргын нөлөөгүй загвар" : "Загвар"} · ERA5 · Бөөрөлжүүт</small>
      <b className={w.velocity}>{dem === undefined ? "Ачаалж байна…" : `${nf(referenceSpeed(wind, height), 1)} м/с`}</b>
      <button type="button" className={w.pause} onClick={pause}
        aria-label={clock.pausedAt == null ? "Урсгалыг түр зогсоох" : "Урсгалыг үргэлжлүүлэх"}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d={clock.pausedAt == null ? "M3 2h4v12H3zm6 0h4v12H9z" : "M4 2l10 6-10 6Z"} /></svg>
      </button>
    </>}
  </div>;
}

export function AirPanel() {
  const { data, cost, scen, benefitCompare } = useApp();
  const rates = useRates(), air = useAir();
  const calm = air.display === "calm";
  const previousDisplay = useRef<"smoke" | "pm">("smoke");
  function toggleCalm() {
    if (air.display === "calm") setAir({ display: previousDisplay.current });
    else {
      previousDisplay.current = air.display;
      setAir({ display: "calm" });
    }
  }
  const [wind, setWind] = useState<Wind | null | undefined>(undefined);
  const id = useId();
  useEffect(() => { let off = false; loadWind().then(w => { if (!off) setWind(w); }); return () => { off = true; }; }, []);
  useEffect(() => {
    setAir({ on: true });
    return () => { publishAir(null); setAir({ on: false, playing: false }); };
  }, []);

  const ef = rates.emission ?? EF_DEFAULT;
  const kgDay = cost.coalT * 1000 / SEASON_DAYS * COLD * SEASON_LOAD[air.season];   // кг нүүрс / өдөр нэг зуухнаас
  const season = wind?.seasons[air.season];
  const hourWind = season?.hours[air.hour];
  const base = useMemo(() => {
    if (!data) return null;
    const homes = data.dw.filter(w => w.stove ?? (w.kind === "ger" || w.kind === "house")).map(w => {   // гэр + яндантай байшин (stoves.json)
      const [x, y] = toM(w.lon, w.lat);
      const q = w.pop / P.pop.hhSize * rates.stoveShare / 100;
      const connected = w.gone?.[scen.site] ? rates.heatShare / 100 : 0;
      return { x, y, q, connected, ger: w.kind === "ger", bid: w.stoveBid };
    });
    if (!homes.length) return null;
    const xs = homes.map(p => p.x), ys = homes.map(p => p.y);
    const x0 = Math.min(...xs) - MARGIN, y0 = Math.min(...ys) - MARGIN;
    const nx = Math.ceil((Math.max(...xs) + MARGIN - x0) / CELL);
    const ny = Math.ceil((Math.max(...ys) + MARGIN - y0) / CELL);
    const sources = {
      before: homes.map(({ x, y, q, ger, bid }) => ({ x, y, q, ger, bid })).filter(s => s.q > 0),
      after: homes.map(({ x, y, q, connected, ger, bid }) => ({ x, y, q: q * (1 - connected), ger, bid })).filter(s => s.q > 0),
    };
    // Compare exposure at the same residential locations for both cases.
    const people = data.dw.map(w => {
      const [x, y] = toM(w.lon, w.lat);
      return { k: Math.floor((y - y0) / CELL) * nx + Math.floor((x - x0) / CELL), pop: w.pop };
    });
    return { grid: { x0, y0, nx, ny, cell: CELL }, sources, people };
  }, [data, rates.stoveShare, rates.heatShare, scen.site]);
  const input = useMemo<AirInput | null>(() => {
    if (!base || !season) return null;
    return {
      ...base,
      cases: season.hours.map(w => plumeCase(w, season.prevailing)),
      rates: HEAT.map(v => kgDay * (v / HEAT_SUM) * ef / 3600),
    };
  }, [base, season, kgDay, ef]);

  const calmModel = useMemo(() => calm && base && data
    ? createCalmModel(base.grid, base.sources, HEAT, { units: data.unitAreas, mercatorScale: K }) : null, [calm, base, data]);
  const calmPair = useMemo(() => calmModel?.(air.hour, kgDay > 0 && ef > 0 ? SEASON_LOAD[air.season] : 0),
    [calmModel, air.hour, air.season, kgDay, ef]);

  const cache = useAirFields(input, air.hour, air.when);
  const before = cache?.hours.before[air.hour], after = cache?.hours.after[air.hour];
  const field = air.when === "before" ? before : after;
  const days = cache?.days ?? {};
  const stoves = (k: When) => base?.sources[k].reduce((sum, s) => sum + s.q, 0) ?? 0;
  const flues = (k: When) => nf(stoves(k) / rates.homesPerFlue);

  useEffect(() => {
    if (air.display === "calm") {
      publishAir(calmPair ? { ...calmPair, air } : null);
      return;
    }
    const scene = (k: When, f?: HourGrid) => input && f ? {
      field: f, grid: input.grid, sources: input.sources[k], wind: input.cases[air.hour], rate: input.rates[air.hour],
    } : null;
    publishAir({ before: scene("before", before), after: scene("after", after), air });
  }, [air, before, after, input, calmPair]);

  // Never advance into an empty frame, including when loading both sides.
  const next = (air.hour + 1) % 24;
  const hasField = calm ? !!calmPair : !!field;
  const ready = calm ? hasField : !!field && !!cache?.hours[air.when][next] && (!benefitCompare ||
    !!(before && after && cache?.hours.before[next] && cache?.hours.after[next]));
  useEffect(() => {
    if (!air.playing || !ready) return;
    const timer = setTimeout(() => setAir({ hour: next }), 4000 / air.speed);
    return () => clearTimeout(timer);
  }, [air.playing, air.speed, next, ready]);

  const compass = wind?.compass ?? [];
  const dirName = hourWind?.dir != null ? compass[Math.round(hourWind.dir / 22.5) % 16] : "—";
  const curve = HEAT.map((v, h) => `${h ? "L" : "M"}${h * 12 + 6} ${44 - 40 * v / HEAT_MAX}`).join("");
  const x = air.hour * 12 + 6;
  // Зэрэгцүүлэхэд хүснэгт «Одоо | загвар | Өөрчлөлт» болно.
  const planName = PLAN_NAMES[scen.id] + " · " + scen.site;
  const deltaCell = (a?: number | null, b?: number | null) => {
    const d = deltaPct(a, b);
    return <td className="r num delta" data-trend={trend(d)}>{a == null || b == null ? "…" : fmtDelta(d)}</td>;
  };
  const row = (name: string, get: (d: Day, k: When) => number, digits = 0, hint?: string) => <tr><td {...(hint ? tip(hint) : {})}>{name}</td>
    {(["before", "after"] as const).map(k => <td key={k} className="r num">{days[k] ? nf(get(days[k]!, k), digits) : "…"}</td>)}
    {benefitCompare && deltaCell(days.before && get(days.before, "before"), days.after && get(days.after, "after"))}</tr>;
  const hourRow = (name: string, get: (f: HourGrid, k: When) => number, digits: number, unit = "", hint?: string) =>
    <tr><td {...(hint ? tip(hint) : {})}>{name}</td>
      {([["before", before], ["after", after]] as const).map(([k, f]) => <td key={k} className="r num">{f ? nf(get(f, k), digits) + unit : "…"}</td>)}
      {deltaCell(before && get(before, "before"), after && get(after, "after"))}</tr>;

  return <Section title="24 цагийн утааны тархалт" right={
    <span className="muted" {...tip(calm ? "Салхигүй үеийн утааны харьцангуй төвлөрөл · Сүүлийн 3 цагийн галлагаа"
      : `Гэр, байшингийн зуух · ${nf(ef, 1)} кг PM2.5/т нүүрс · ERA5, Бөөрөлжүүт`)}>Загвар · {CELL} м</span>
  }>
    {!benefitCompare && <div className="trafBar">
      <div className="segTabs" role="group" aria-label="Газрын зурагт харуулах тохиолдол">
        {(["before", "after"] as const).map(k => <button key={k} className={air.when === k ? "on" : ""} aria-pressed={air.when === k}
          onClick={() => setAir({ when: k })}>{k === "before" ? "Одоо" : "Төлөвлөлтийн дараа"}</button>)}
      </div>
    </div>}
    <div className={s.controls} role="group" aria-label="Утааны дүрслэл" style={{ display: "flex", gap: 7, marginBottom: 9 }}>
      <div className={s.days} style={{ flex: 1 }}>
        <button aria-pressed={air.display === "smoke"} onClick={() => setAir({ display: "smoke" })}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
            <path d="M3 9h10a3 3 0 1 0-3-3M2 13h17a3 3 0 1 0-3-3M5 17h9a2.5 2.5 0 1 1-2 4"/>
          </svg>Утаа
        </button>
        <button aria-pressed={air.display === "pm"} onClick={() => setAir({ display: "pm" })}>PM2.5</button>
      </div>
      <button className={w.danger} aria-pressed={calm} onClick={toggleCalm} {...tip("Салхигүй үед утаа хамгийн их төвлөрөх газрууд")}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <path d="M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3zM12 9v5m0 3v.1"/>
        </svg>Аюул
      </button>
    </div>
    <div className={`${s.card} ${s.controls} ${s.daily}`}>
      <div className={s.days} role="group" aria-label="Улирал">
        {SEASONS.map(([k, n]) => <button key={k} aria-pressed={air.season === k} onClick={() => setAir({ season: k, playing: false })}>{n}</button>)}
      </div>
      <div className={s.clockRow}>
        <span className={s.clock} aria-label="Симуляцийн цаг">{pad(air.hour)}<small>:00</small></span>
        <button className={s.play} disabled={!hasField} aria-pressed={air.playing} onClick={() => setAir({ playing: !air.playing })}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d={air.playing ? "M3 2h4v12H3zm6 0h4v12H9z" : "M4 2l10 6-10 6Z"} /></svg>
          {!hasField && (wind || calm) ? "Тооцож байна…" : air.playing ? "Түр зогсоох" : "Тоглуулах"}
        </button>
        <button className={s.reset} title="Эхнээс нь" aria-label="Эхнээс нь" onClick={() => setAir({ hour: 0, playing: false })}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4v5h5M3 9a7 7 0 1 1 1 5" /></svg>
        </button>
      </div>
      <div className={s.timeline} title="Зуухны ачаалал, 24 цаг">
        <svg viewBox="0 0 288 46" preserveAspectRatio="none" role="img" aria-label="Зуухны ачаалал, 24 цаг">
          <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity=".29" /><stop offset="100%" stopColor="currentColor" stopOpacity=".03" />
          </linearGradient></defs>
          {[0, 6, 12, 18, 24].map(h => <line key={h} x1={h * 12} x2={h * 12} y1="0" y2="46" stroke="var(--line)" />)}
          <path d={curve + "L282 46L6 46Z"} fill={`url(#${id})`} />
          <path d={curve} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          <line x1={x} x2={x} y1="0" y2="46" stroke="var(--ink-2)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
          <path d={`M${x} ${44 - 40 * HEAT[air.hour] / HEAT_MAX}h0`} strokeLinecap="round" stroke="currentColor" strokeWidth="6" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className={s.track}><i style={{ width: (air.hour + 0.5) / 24 * 100 + "%" }} /></div>
        <input type="range" min={0} max={23} step={1} value={air.hour} aria-label="Цаг сонгох" aria-valuetext={pad(air.hour) + ":00"}
          onChange={e => setAir({ hour: e.currentTarget.valueAsNumber, playing: false })} />
      </div>
      <div className={s.ticks} aria-hidden="true">{[0, 6, 12, 18, 24].map(h => <span key={h}>{pad(h)}</span>)}</div>
      <div className={s.shortcuts}>
        <div className={s.speeds} role="group" aria-label="Оргил цаг">
          <span>Оргил</span>
          {[7, 19].map(h => <button key={h} aria-pressed={air.hour === h} onClick={() => setAir({ hour: h, playing: false })}>{pad(h)}:00</button>)}
        </div>
        <div className={s.speeds} role="group" aria-label="Тоглуулах хурд">
          {[1, 5, 20].map(n => <button key={n} aria-pressed={air.speed === n} onClick={() => setAir({ speed: n })}>×{n}</button>)}
        </div>
      </div>
    </div>

    <AirMapControls hour={hourWind} prevailing={season?.prevailing} whiteBuildings={air.whiteBuildings} calm={calm} />
    {calm ? <article className={s.card} aria-label="Салхигүй үеийн утааны төвлөрөл">
      <header><strong>Утааны төвлөрөл · {pad(air.hour)}:00</strong><span>Сүүлийн 3 цаг</span></header>
      <AirScale display="calm" />
      {calmPair ? <table className="tbl trafTbl">
        <thead><tr><th>Хувилбар</th><th className="r">Яндан</th><th className="r">Оргил</th>
          <th className="r" {...tip("60 ба түүнээс дээш оноотой талбай")}>{CALM_HIGH}–100 · га</th>
        </tr></thead>
        <tbody>{(["before", "after"] as const).map(k => {
          const f = calmPair[k].field;
          return <tr key={k} className={air.when === k ? w.selected : undefined}>
            <td>{k === "before" ? "Одоо" : "Дараа"}</td>
            <td className="r num">{flues(k)}</td>
            <td className="r num">{nf(f.max, 1)}</td>
            <td className="r num">{nf(f.highHa, 2)}</td>
          </tr>;
        })}</tbody>
      </table> : <div className="muted">Тооцож байна…</div>}
      <div className={w.reference}>100 = одоогийн хувилбарын өвлийн оргил</div>
    </article> : <>
    <article className={s.card} data-case="now" aria-label="Салхи">
      <header><strong>Салхи · {pad(air.hour)}:00</strong><span>{SEASONS.find(([k]) => k === air.season)![1]}</span></header>
      {hourWind && season ? <div className={s.chart}>
        <WindRose rose={season.rose} dir={hourWind.dir} compass={compass} />
        <dl className="airWindDl">
          <div><dt>Чиглэл</dt><dd>{dirName}-аас</dd></div>
          <div><dt>Хурд · 10 м</dt><dd>{nf(hourWind.u, 1)} м/с</dd></div>
          <div><dt>Тогтворжилт</dt><dd>{STABILITY_LABEL[hourWind.cls]}</dd></div>
        </dl>
      </div> : <span className="muted">{wind === undefined ? "Салхины өгөгдлийг ачаалж байна…" : "Салхины өгөгдөл алга."}</span>}
    </article>

    {benefitCompare ? <article className={s.card} data-case="now" aria-label="Агаарын чанар">
      <header><strong>Агаарын чанар · {pad(air.hour)}:00</strong><span>Зүүн ба баруун зураг</span></header>
      <table className="tbl trafTbl"><thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">{planName}</th><th className="r">Өөрчлөлт</th></tr></thead><tbody>
        {hourRow("Яндан", (_, k) => stoves(k) / rates.homesPerFlue, 0)}
        {hourRow("Дээд PM2.5", f => f.max, 0, "", "Тухайн 1 цагийн хамгийн өндөр PM2.5, мкг/м³")}
        {hourRow("≥ 50 мкг/м³", f => f.over50, 2, " км²", "1 цагийн PM2.5 ≥ 50 мкг/м³ болох талбай")}
      </tbody></table>
      {air.display === "pm" && <AirScale />}
    </article> :
    <article className={s.card} data-case={air.when === "before" ? "now" : "plan"} aria-label="Агаарын чанар">
      <header><strong>Агаарын чанар · {pad(air.hour)}:00</strong><span>{air.when === "before" ? "Одоо" : "Төлөвлөлтийн дараа"}</span></header>
      <dl className={s.totals} style={{ marginTop: 9 }}>
        <div><dt>Яндан</dt><dd>{input ? flues(air.when) : "…"}</dd></div>
        <div {...tip("Тухайн 1 цагийн хамгийн өндөр PM2.5, мкг/м³")}><dt>Дээд · мкг/м³</dt><dd>{field ? nf(field.max) : "…"}</dd></div>
        <div {...tip("1 цагийн PM2.5 ≥ 50 мкг/м³ болох талбай")}><dt>≥ 50 мкг/м³</dt><dd>{field ? nf(field.over50, 2) + " км²" : "…"}</dd></div>
      </dl>
      {air.display === "pm" && <AirScale />}
    </article>}

    <details className={s.details} open>
      <summary>24 цагийн дундаж</summary>
      <table className="tbl trafTbl"><thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">{benefitCompare ? planName : "Дараа"}</th>
        {benefitCompare && <th className="r">Өөрчлөлт</th>}</tr></thead><tbody>
        {row("Яндан", (_, k) => stoves(k) / rates.homesPerFlue)}
        {row("Нүүрс, т/өдөр", (_, k) => stoves(k) * kgDay / 1000, 1)}
        {row("Хамгийн их PM2.5", d => d.max, 0, "24 цагийн дундаж, мкг/м³")}
        {row("MNS 4585 давсан, км²", d => d.over50, 2, "24 цагийн дундаж ≥ 50 мкг/м³")}
        {row("ДЭМБ давсан, км²", d => d.over15, 2, "24 цагийн дундаж ≥ 15 мкг/м³")}
        {row("Өртөх хүн ам", d => d.pop50, 0, "Одоогийн сууцны байршлаар тооцсон, хоногийн дундаж ≥ 50 мкг/м³ бүсийн хүн ам")}
      </tbody></table>
    </details>
    <div className="muted">Салхи · ERA5 1995–2024 · Бөөрөлжүүтийн цэг</div>
    </>}
  </Section>;
}
