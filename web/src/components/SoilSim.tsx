"use client";
import { useEffect, useId, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { useRates } from "@/lib/benefit";
import { nf } from "@/lib/format";
import { deltaPct, fmtDelta, trend } from "@/lib/compare";
import { PLAN_NAMES } from "@/lib/plans";
import { BASE_YEAR, FIRST_YEAR, SOIL_BANDS, SOIL_EARTH, SOIL_LIMIT, SOIL_YEARS, getSoilYear, setSoil, useSoil, type SoilState } from "@/lib/soil/soilStore";
import { CELL, PIT_BUFFER_M, createSoilModel, type Dem, type Field, type When } from "@/lib/soil/model";
import { observeSoil, publishSoil } from "@/lib/soil/appearance";
import { buildHistory, type History, type HistoryData } from "@/lib/soil/history";
import { projectDem } from "@/lib/projectDem";
import h from "./SoilSim.module.css";
import { Kpi, Section, tip } from "./ui";
import s from "./sections/Traffic.module.css";

export function SoilScale({ display, onMap = false }: { display: SoilState["display"]; onMap?: boolean }) {
  const earth = display === "soil";
  const colors = earth ? SOIL_EARTH : SOIL_BANDS.map(([, c]) => c);
  return <div className="airScale" style={{ marginTop: 7, width: onMap ? 192 : undefined, maxWidth: "100%" }}>
    <i style={{ background: `linear-gradient(90deg, ${colors.join(", ")})` }} />
    <div>{earth ? <><span>Бага</span><span>Их</span></>
      : SOIL_BANDS.map(([v], i) => <span key={v}>{v}{i === SOIL_BANDS.length - 1 && "+"}</span>)}</div>
    {!onMap && <em>{earth ? "Азотын хуримтлал" : "Хөрсөн дэх азот, кг N/га"}</em>}
  </div>;
}

export function SoilCompareValue({ side }: { side: When }) {
  const [tonnes, setTonnes] = useState<number>();
  const [base, setBase] = useState<number>();
  useEffect(() => observeSoil(side, scene => setTonnes(scene?.field.tonnes)), [side]);
  useEffect(() => side === "after" ? observeSoil("before", scene => setBase(scene?.field.tonnes)) : undefined, [side]);
  if (tonnes == null) return null;
  const d = side === "after" ? deltaPct(base, tonnes) : null;
  return <><b>Азот · {nf(tonnes, 1)} т</b>
    {d != null && <em className="sideDelta" data-trend={trend(d)}>{fmtDelta(d)}</em>}</>;
}

export function SoilPanel() {
  const { data, scen, benefitCompare } = useApp();
  const rates = useRates(), soil = useSoil();
  const [dem, setDem] = useState<Dem | null>();
  const [history, setHistory] = useState<History | null>();
  const [attempt, setAttempt] = useState(0);
  const historical = soil.period === "history";
  const first = historical ? FIRST_YEAR : BASE_YEAR;
  const year = first + soil.year;
  const ticks = historical ? [0, 4, 9, 14, 20] : [0, 5, 10, 15, 20];
  const [end, setEnd] = useState<Partial<Record<When, Field>>>({});
  const id = useId();
  useEffect(() => {
    let off = false;
    projectDem().then(d => { if (!off) setDem(d); });
    setSoil({ on: true });
    return () => { off = true; publishSoil(null); setSoil({ on: false, playing: false }); };
  }, []);

  useEffect(() => {
    if (!data) return;
    const ac = new AbortController();
    setHistory(undefined);
    fetch("/data/soil_history.json", { signal: ac.signal }).then(async r => {
      if (!r.ok) throw Error("Missing soil history");
      const raw: HistoryData = await r.json();
      if (!ac.signal.aborted) setHistory(buildHistory(data.dw, raw));
    }).catch(() => { if (!ac.signal.aborted) setHistory(null); });
    return () => ac.abort();
  }, [data, attempt]);

  const model = useMemo(() => data && dem !== undefined && history
    ? createSoilModel(data.dw, scen.site, rates, dem, history) : null,
    [data, scen.site, rates, dem, history]);
  const selected = historical ? model?.past(year) : undefined;
  const reference = historical && benefitCompare ? model?.past(BASE_YEAR) : undefined;
  const frame = useMemo(() => {
    if (!model) return null;
    if (historical) {
      if (!selected) return null;
      const scene = (p: typeof selected) => ({
        field: p.field, elevation: model.elevation, pits: p.pits, history: p.history, when: "before" as const,
      });
      return { when: "before" as const, before: scene(selected),
        after: reference ? scene(reference) : undefined };
    }
    const make = (when: When) => (benefitCompare || when === soil.when)
      ? { field: model.field(when, soil.year), elevation: model.elevation, pits: model.pits, when } : undefined;
    return { when: soil.when, before: make("before"), after: make("after") };
  }, [model, soil.when, soil.year, benefitCompare, historical, selected, reference]);
  const field = frame?.[frame.when]?.field;
  useEffect(() => { publishSoil(frame); }, [frame]);
  useEffect(() => {
    setEnd({});
    if (!model || historical) return;
    const t = setTimeout(() => setEnd({ before: model.field("before", SOIL_YEARS), after: model.field("after", SOIL_YEARS) }), 320);
    return () => clearTimeout(t);
  }, [model, historical]);
  useEffect(() => {
    if (!soil.playing) return;
    const t = window.setInterval(() => {
      const y = getSoilYear();
      setSoil({ year: Math.min(SOIL_YEARS, y + 1), playing: y + 1 < SOIL_YEARS });
    }, 1500 / soil.speed);
    return () => clearInterval(t);
  }, [soil.playing, soil.speed]);

  const curves = historical ? [model?.timeline ?? [], []] : [model?.curves.before ?? [], model?.curves.after ?? []];
  const top = Math.max(1, ...curves[0], ...curves[1]);
  const path = (c: number[]) => c.map((v, y) => `${y ? "L" : "M"}${y / SOIL_YEARS * 288} ${44 - 40 * v / top}`).join("");
  const cur = curves[soil.when === "before" ? 0 : 1], other = curves[soil.when === "before" ? 1 : 0];
  const x = soil.year / SOIL_YEARS * 288;
  const active = selected?.active ?? model?.active[soil.when] ?? 0;
  // Зэрэгцүүлэхэд хүснэгт «Хэвээр | загвар | Өөрчлөлт» болно.
  const planName = PLAN_NAMES[scen.id] + " · " + scen.site;
  const deltaCell = (a?: number | null, b?: number | null) => {
    const d = deltaPct(a, b);
    return <td className="r num delta" data-trend={trend(d)}>{a == null || b == null ? "…" : fmtDelta(d)}</td>;
  };
  const row = (name: string, get: (d: Field) => number, digits = 0, hint?: string) => <tr><td {...(hint ? tip(hint) : {})}>{name}</td>
    {(["before", "after"] as const).map(k => <td key={k} className="r num">{end[k] ? nf(get(end[k]!), digits) : "…"}</td>)}
    {benefitCompare && deltaCell(end.before && get(end.before), end.after && get(end.after))}</tr>;
  const now = (k: When) => frame?.[k]?.field;
  const nowRow = (name: string, get: (d: Field) => number, digits: number, unit = "", hint?: string) => {
    const a = now("before"), b = now("after");
    return <tr><td {...(hint ? tip(hint) : {})}>{name}</td>
      {[a, b].map((f, i) => <td key={i} className="r num">{f ? nf(get(f), digits) + unit : "…"}</td>)}
      {deltaCell(a && get(a), b && get(b))}</tr>;
  };
  const atEnd = soil.year >= SOIL_YEARS;

  return <Section title="Хөрсний бохирдол" right={
    <span className="muted" {...tip("Гэр, байшингийн байршлаар тооцсон азотын тархалт. Хөрсний сорьцын өгөгдөл байхгүй.")}>{historical ? "Сэргээн тооцсон" : "Загвар"} · {CELL} м</span>
  }>
    <div className="trafBar">
      <div className="segTabs" role="group" aria-label="Хөрсний хугацаа">
        {(["history", "future"] as const).map(period =>
          <button key={period} type="button" className={soil.period === period ? "on" : ""} aria-pressed={soil.period === period}
            onClick={() => { if (soil.period !== period) setSoil({ period, year: 0, playing: false, when: "before" }); }}>
            {period === "history" ? "Түүхэн өөрчлөлт" : "Дахин төлөвлөлт"}
          </button>)}
      </div>
    </div>
    {history === null && <div role="alert" className={s.controls}>
      Түүхэн өгөгдөл ачаалагдсангүй. <button onClick={() => setAttempt(n => n + 1)}>Дахин ачаалах</button>
    </div>}
    {!historical && !benefitCompare && <div className="trafBar">
      <div className="segTabs" role="group" aria-label="Газрын зурагт харуулах тохиолдол">
        {(["before", "after"] as const).map(k => <button key={k} className={soil.when === k ? "on" : ""} aria-pressed={soil.when === k}
          onClick={() => setSoil({ when: k })}>{k === "before" ? "Одоогийн хэвээр" : "Төлөвлөлтийн дараа"}</button>)}
      </div>
    </div>}
    <div className={s.controls} role="group" aria-label="Хөрсний дүрслэл" style={{ display: "flex", gap: 7, marginBottom: 9 }}>
      <div className={s.days} style={{ flex: 1 }}>
        <button aria-pressed={soil.display === "soil"} onClick={() => setSoil({ display: "soil" })}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
            <path d="m2 7 10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5"/>
          </svg>Хөрс
        </button>
        <button aria-pressed={soil.display === "nitrogen"} onClick={() => setSoil({ display: "nitrogen" })}>Азот</button>
      </div>
      <button aria-pressed={soil.sources} onClick={() => setSoil({ sources: !soil.sources })} {...tip("Гэр, байшингаар төлөөлүүлсэн идэвхтэй эх үүсвэр")}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>{!soil.sources && <path d="m3 3 18 18"/>}
        </svg>Эх үүсвэр
      </button>
    </div>
    <div className={`${s.card} ${s.controls} ${s.daily}`}>
      <div className={s.clockRow}>
        <span className={s.clock} aria-label="Симуляцийн жил">{year}<small> он</small></span>
        <button className={s.play} disabled={!field} aria-pressed={soil.playing}
          onClick={() => atEnd ? setSoil({ year: 0, playing: true }) : setSoil({ playing: !soil.playing })}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d={soil.playing ? "M3 2h4v12H3zm6 0h4v12H9z" : "M4 2l10 6-10 6Z"} /></svg>
          {soil.playing ? "Түр зогсоох" : atEnd ? "Дахин тоглуулах" : "Тоглуулах"}
        </button>
        <button className={s.reset} title="Эхнээс нь" aria-label="Эхнээс нь" onClick={() => setSoil({ year: 0, playing: false })}>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 4v5h5M3 9a7 7 0 1 1 1 5" /></svg>
        </button>
      </div>
      <div className={s.timeline} title="Хөрсөнд хуримтлагдсан азот, т">
        <svg viewBox="0 0 288 46" preserveAspectRatio="none" role="img" aria-label="Хөрсөнд хуримтлагдсан азот, т">
          <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity=".29" /><stop offset="100%" stopColor="currentColor" stopOpacity=".03" />
          </linearGradient></defs>
          {ticks.map(y => <line key={y} x1={y / SOIL_YEARS * 288} x2={y / SOIL_YEARS * 288} y1="0" y2="46" stroke="var(--line)" />)}
          {cur.length > 0 && <>
            {!historical && <path d={path(other)} fill="none" stroke="var(--ink-3)" strokeWidth="1.2" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
            <path d={path(cur) + "L288 46L0 46Z"} fill={`url(#${id})`} />
            <path d={path(cur)} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
            <path d={`M${x} ${44 - 40 * cur[soil.year] / top}h0`} strokeLinecap="round" stroke="currentColor" strokeWidth="6" vectorEffect="non-scaling-stroke" />
          </>}
          <line x1={x} x2={x} y1="0" y2="46" stroke="var(--ink-2)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        </svg>
        <div className={s.track}><i style={{ width: soil.year / SOIL_YEARS * 100 + "%" }} /></div>
        <input type="range" min={first} max={first + SOIL_YEARS} step={1} value={year} aria-label="Жил сонгох" aria-valuetext={`${year} он`}
          onChange={e => setSoil({ year: e.currentTarget.valueAsNumber - first, playing: false })} />
      </div>
      <div className={h.years} role="group" aria-label="Он сонгох">
        {ticks.map(t => <button key={t} type="button" style={{ left: (100 * t / SOIL_YEARS) + "%" }}
          aria-pressed={soil.year === t} onClick={() => setSoil({ year: t, playing: false })}>{first + t}</button>)}
      </div>
      <div className={s.shortcuts}>
        {historical ? <span className={h.key}>Хуримтлагдсан азот · т</span> : <span className="muted" style={{ fontSize: 11 }} {...tip("Сонгосон хувилбарыг үргэлжилсэн, нөгөөг тасархай шугамаар харуулав.")}>
          Хуримтлагдсан азот · <strong>{field ? nf(field.tonnes, 1) : "…"} т</strong>
        </span>}
        <div className={s.speeds} role="group" aria-label="Тоглуулах хурд">
          {[1, 5, 10].map(n => <button key={n} aria-pressed={soil.speed === n} onClick={() => setSoil({ speed: n })}>×{n}</button>)}
        </div>
      </div>
    </div>

    {historical ? <>
      <div className={h.stats} aria-label={`${year} оны тооцоо`}>
        <Kpi label="Нийт өрх" icon="hh" value={selected ? nf(selected.households) : "…"}
          sub={reference && `${BASE_YEAR} · ${nf(reference.households)}`} />
        <Kpi label="Нүхэн жорлон" icon="parcel" value={selected ? nf(active) : "…"}
          sub={reference && `${BASE_YEAR} · ${nf(reference.active)}`} />
        <Kpi label="Бохирдсон талбай" icon="area" value={field ? nf(field.over, 1) : "…"} unit="га"
          sub={reference && `${BASE_YEAR} · ${nf(reference.field.over, 1)} га`} />
        <Kpi label="Хуримтлагдсан азот" icon="stat" value={field ? nf(field.tonnes, 1) : "…"} unit="т"
          sub={reference && `${BASE_YEAR} · ${nf(reference.field.tonnes, 1)} т`} />
      </div>
      <article className={s.card} data-case="now">
        <header><strong>Хөрсний төлөв · {year}</strong><span>≥ {SOIL_LIMIT} кг N/га</span></header>
        <SoilScale display={soil.display} />
        <div className={h.split}>
          <span>Босго давсан бүсийн өрх</span><b>{field ? nf(field.homes) : "…"}</b>
          <span>Жорлонгоос {PIT_BUFFER_M} м дотор</span><b>{field ? nf(field.zone, 1) : "…"} га</b>
        </div>
      </article>
    </> : <>
    {benefitCompare ? <article className={s.card} data-case="now" aria-label="Хөрсний төлөв">
      <header><strong>Хөрсний төлөв · {year}</strong><span>Зүүн ба баруун зураг</span></header>
      <table className="tbl trafTbl"><thead><tr><th>Үзүүлэлт</th><th className="r">Хэвээр</th><th className="r">{planName}</th><th className="r">Өөрчлөлт</th></tr></thead><tbody>
        <tr><td>Нүхэн жорлон</td>{(["before", "after"] as const).map(k => <td key={k} className="r num">{model ? "≈ " + nf(model.active[k]) : "…"}</td>)}
          {deltaCell(model?.active.before, model?.active.after)}</tr>
        {nowRow("Хөрсөн дэх азот", d => d.tonnes, 1, " т")}
        {nowRow(`≥ ${SOIL_LIMIT} кг/га`, d => d.over, 1, " га", `Загварын босго ≥ ${SOIL_LIMIT} кг/га`)}
        {nowRow(`${PIT_BUFFER_M} м-ийн бүс`, d => d.zone, 1, " га", `Ашиглаж буй жорлонгоос ${PIT_BUFFER_M} м-ийн доторх газар`)}
      </tbody></table>
      <SoilScale display={soil.display} />
    </article> :
    <article className={s.card} data-case={soil.when === "before" ? "now" : "plan"} aria-label="Хөрсний төлөв">
      <header><strong>Хөрсний төлөв · {year}</strong><span>{soil.when === "before" ? "Одоогийн хэвээр" : "Төлөвлөлтийн дараа"}</span></header>
      <dl className={s.totals} style={{ marginTop: 9 }}>
        <div {...tip("Ашиглаж буй нүхэн жорлонгийн тооцоо")}><dt>Нүхэн жорлон</dt><dd>{model ? "≈ " + nf(active) : "…"}</dd></div>
        <div {...tip(`Загварын босго ≥ ${SOIL_LIMIT} кг/га`)}><dt>≥ {SOIL_LIMIT} кг/га</dt><dd>{field ? nf(field.over, 1) + " га" : "…"}</dd></div>
        <div {...tip(`Ашиглаж буй жорлонгоос ${PIT_BUFFER_M} м-ийн доторх газар`)}><dt>{PIT_BUFFER_M} м-ийн бүс</dt><dd>{field ? nf(field.zone, 1) + " га" : "…"}</dd></div>
      </dl>
      <SoilScale display={soil.display} />
      <div className="muted" style={{ fontSize: 11, marginTop: 7 }} {...tip("Жорлонгийн байршлыг сууцаар төлөөлүүлэв. Холбогдсон өрхийн үлдэгдэл азотын цэвэрлэгээг " + (rates.cleanupShare ?? 0) + "% гэж тооцов.")}>
        Гэр, байшингийн өрхийн {rates.pitShare ?? 100}% · {rates.homesPerPit ?? 1} өрх/жорлон
      </div>
    </article>}

    <details className={s.details} open>
      <summary>{BASE_YEAR + SOIL_YEARS} он гэхэд</summary>
      <table className="tbl trafTbl"><thead><tr><th>Үзүүлэлт</th><th className="r">Хэвээр</th><th className="r">{benefitCompare ? planName : "Дараа"}</th>
        {benefitCompare && <th className="r">Өөрчлөлт</th>}</tr></thead><tbody>
        <tr><td>Ашиглаж буй жорлон</td><td className="r num">{model ? nf(model.active.before) : "…"}</td><td className="r num">{model ? nf(model.active.after) : "…"}</td>
          {benefitCompare && deltaCell(model?.active.before, model?.active.after)}</tr>
        {row("Хөрсөн дэх азот, т", d => d.tonnes, 1)}
        {row(`≥ ${SOIL_LIMIT} кг/га талбай, га`, d => d.over, 1, `Загварын босго ≥ ${SOIL_LIMIT} кг/га`)}
        {row(`${PIT_BUFFER_M} м-ийн бүс, га`, d => d.zone, 1, `Ашиглаж буй жорлонгоос ${PIT_BUFFER_M} м`)}
        {row("Босго давсан бүсийн өрх", d => d.homes, 0, "Хоёр хувилбарт одоогийн сууцны байршлаар тооцов.")}
        {row("Хүн ам", d => d.pop, 0, "Одоогийн сууцны байршлаар тооцов.")}
      </tbody></table>
    </details>
    </>}
    {history && <details className={s.details}>
      <summary>Тооцооны үндэслэл</summary>
      <div className={h.method}>
        <div className={h.split}>
          <span>Барилгын онтой сууц</span><b>{nf(history.counts.built)}</b>
          <span>Газрын шийдвэрийн оноор</span><b>{nf(history.counts.parcel)}</b>
          <span>Ойролцоох сууцаар баримжаалсан</span><b>{nf(history.counts.inferred)}</b>
        </div>
        <p>2026 оны сууцны бүртгэлээр өмнөх жилүүдийг сэргээн тооцов. Газрын шийдвэрийн он суурьшсан оноос зөрж болно. Огноогүй сууцанд ойр орчмын ижил төрлийн 5 сууцны медиан оныг ашиглав.</p>
        <p>Өмнө нь нүүсэн өрхүүдийг тооцоогүй. Зам, газрын гадаргыг өнөөгийн байдлаар харуулав.</p>
        <p>Гэр, байшингийн өрхийн {rates.pitShare ?? 100}% нь нүхэн жорлонтой, нэг жорлонд {rates.homesPerPit ?? 1} өрх гэж үзэв. Байршлыг сууцаар төлөөлүүлсэн. Хөрсний сорьц байхгүй тул {SOIL_LIMIT} кг N/га нь загварын босго.</p>
      </div>
    </details>}
    {dem === null && <div className="muted">Газрын гадаргын өгөгдөлгүй тул налууг тооцоогүй.</div>}
  </Section>;
}
