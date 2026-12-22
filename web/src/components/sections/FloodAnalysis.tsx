"use client";

import { useEffect, useMemo, useState } from "react";
import { floodExposure, residentialExposure } from "@/lib/baseline";
import { nf, pct } from "@/lib/format";
import { type Row, useApp } from "@/lib/store";
import { floodDepth, loadSuit, type RainPreset, type SuitData } from "@/lib/suit";
import { useSuitState } from "@/lib/suitStore";
import { loadFloodHistory, type FloodHistory } from "@/lib/flood/history";
import { FLOOD_BANDS, floodBands, type FloodMode } from "@/lib/flood/metrics";
import { createFloodMap, setFloodMap, FLOOD_LABELS, FLOOD_UNITS } from "@/lib/flood/map";
import { Kpi, Section, Tabs } from "../ui";
import styles from "./FloodAnalysis.module.css";

type RainData = {
  presets: RainPreset[];
  index_station: { label: string };
  stations: Record<string, { top: [string, number][]; years: number[] }>;
};
type Event = {
  T: number;
  peak: Float32Array;
  history?: FloodHistory;
};
const modes: { k: FloodMode; label: string }[] = [
  { k: "depth", label: "Гүн" }, { k: "speed", label: "Хурд" },
  { k: "arrival", label: "Хугацаа" }, { k: "hazard", label: "Аюул" },
];

export default function FloodAnalysis({ scope }: { scope: Row[] }) {
  const { rows, data, filters, setSelected } = useApp();
  const [{ T }, setSuit] = useSuitState();
  const [source, setSource] = useState<{ grid: SuitData; rain: RainData }>();
  const [event, setEvent] = useState<Event>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const [progress, setProgress] = useState(0);
  const [mode, setMode] = useState<FloodMode>("depth");
  const [pick, setPick] = useState<number | null>(null);
  const [frame, setFrame] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const result = event?.T === T ? event : undefined;
  const history = result?.history;
  const frames = history?.frames;
  const at = frame != null && mode === "depth" ? frames?.[frame] : undefined;
  const depth = at?.depth ?? result?.peak;
  const values = mode === "depth" ? depth : history?.[mode];
  const blocks = useMemo(() => scope.length === rows.length ? null : new Set(scope.map(r => r.blk)), [scope, rows]);

  useEffect(() => {
    let live = true;
    setError(false);
    setProgress(0);
    setFrame(null);
    setPlaying(false);
    setPick(null);
    async function load() {
      const [grid, rain] = await Promise.all([loadSuit(), fetch("/flood/design_rain.json").then(r => {
        if (!r.ok) throw new Error("rain");
        return r.json() as Promise<RainData>;
      })]);
      if (!live) return;
      setSource({ grid, rain });
      const preset = rain.presets.find(p => p.T === T);
      if (!preset) throw new Error("storm");
      // Show the existing local peak first, even if WebGL is unavailable for the timeline.
      const initial = await floodDepth(preset, grid);
      if (!live) return;
      setEvent({ T, peak: initial.depth });
      const h = await loadFloodHistory(preset, grid, share => { if (live) setProgress(share); });
      if (live) setEvent({ T, peak: h.depth, history: h });
    }
    load().catch(() => { if (live) { setMode("depth"); setError(true); } });
    return () => { live = false; };
  }, [T, attempt]);

  useEffect(() => {
    if (!playing || !frames) return;
    if (frame === frames.length - 1) { setPlaying(false); return; }
    const handle = window.setTimeout(() => setFrame((frame ?? -1) + 1), 520);
    return () => clearTimeout(handle);
  }, [frame, playing, frames]);

  const grid = source?.grid;
  const profile = useMemo(() => {
    if (!grid || !frames) return null;
    const areas = frames.map(f => floodExposure(grid, f.depth, blocks)?.wet ?? 0);
    const top = Math.max(.001, ...areas);
    const points = areas.map((a, i) => [i * 240 / (frames.length - 1), 30 - a * 27 / top]);
    return { points, line: points.map(p => p.join(",")).join(" ") };
  }, [frames, grid, blocks]);
  const summary = useMemo(() => grid && depth ? floodExposure(grid, depth, blocks) : undefined, [grid, depth, blocks]);
  const bands = useMemo(() => grid && depth && values ? floodBands(grid, blocks, depth, values, mode, pick) : null,
    [grid, blocks, depth, values, mode, pick]);
  const exposure = useMemo(() => data && depth ? residentialExposure(data.inventory.assets, depth, blocks, filters.homes) : undefined,
    [data, blocks, filters.homes, depth]);
  useEffect(() => () => setFloodMap(), []);
  useEffect(() => {
    setFloodMap(grid && bands && values ? createFloodMap(grid.m, bands.pixels, values, mode, T, at?.minute ?? null, pick) : null);
  }, [grid, bands, values, mode, T, at, pick]);

  const affected = exposure?.types;
  const types = affected ? [
    { name: "Гэр", ...affected.ger }, { name: "Амины байшин", ...affected.house },
    { name: "Орон сууц", ...affected.multi },
  ].filter(row => row.assessed || row.missing) : [];
  const missing = types.reduce((n, r) => n + r.missing, 0);
  const station = source?.rain.stations.MGM00044292;
  const total = bands?.areas.reduce((sum, a) => sum + a, 0) ?? 0;
  const extent = mode === "arrival" ? bands?.min : mode === "depth" ? summary?.max : bands?.max;
  const title = mode === "arrival" ? "Анх ус хүрэх" : mode === "hazard" ? "Дээд HR" : mode === "speed" ? "Дээд хурд" : "Дээд гүн";

  return <Section title="Борооны үер" right={<span className="chip">Загвар{grid && " · " + nf(grid.m.cellGround) + " м"}</span>}>
    <div className={styles.panel}>
      {source && <label className={styles.rain}>{source.rain.index_station.label.split(" (")[0]} · тооцооны бороо
        <select aria-label="Тооцооны бороо" value={T} onChange={e => setSuit({ T: Number(e.target.value) })}>
          {source.rain.presets.map(p => <option value={p.T} key={p.T}>{p.T} жил · {nf(p.total_mm, 1)} мм / {nf(p.d / 60)} цаг</option>)}
        </select>
      </label>}
      {error && <div className="statusErr" role="alert">{result ? "Хугацааны цуваа дутуу." : "Үерийн өгөгдөл уншигдсангүй."}
        {" "}<button type="button" className="link" onClick={() => retry(v => v + 1)}>Дахин оролдох</button></div>}
      {!history && !error && <div className="muted" role="status">{progress ? "Үерийн тооцоо · " + pct(progress * 100) : "Үерийн зураг ачаалж байна…"}</div>}
      {history && <Tabs<FloodMode> value={mode} items={modes} set={next => {
        setMode(next); setPick(null); setPlaying(false); setFrame(null);
      }} />}
      {mode === "depth" && frames && profile && <div className={styles.player}>
        <button type="button" aria-label={playing ? "Түр зогсоох" : "Үерийн явцыг тоглуулах"}
          onClick={() => {
            if (!playing && (frame == null || frame === frames.length - 1)) setFrame(0);
            setPlaying(!playing);
          }}>{playing ? "Ⅱ" : "▶"}</button>
        <div className={styles.timeline}>
          <svg viewBox="0 0 240 32" preserveAspectRatio="none" role="img" aria-label="Усанд автах талбайн өөрчлөлт">
            <polygon points={`0,30 ${profile.line} 240,30`} fill="currentColor" fillOpacity=".2" />
            <polyline points={profile.line} fill="none" stroke="currentColor" strokeWidth="1.6" />
            {frame != null && <line x1={profile.points[frame][0]} x2={profile.points[frame][0]} y1="1" y2="31" stroke="var(--ui)" strokeWidth="3" />}
          </svg>
          <input type="range" min={0} max={frames.length - 1} step={1} value={frame ?? 0}
            aria-label="Үерийн хугацаа" aria-valuetext={at ? at.minute + " минут" : "Хамгийн их гүн"}
            onChange={e => { setPlaying(false); setFrame(+e.target.value); }} />
        </div>
        <span>{at ? at.minute + " мин" : "0–" + frames.at(-1)!.minute + " мин"}</span>
        <button type="button" aria-pressed={!at} onClick={() => { setPlaying(false); setFrame(null); }}>Оргил</button>
      </div>}
      {summary === null && <div role="status" className="muted">Энэ хэсэгт торны өгөгдөл алга.</div>}
      {summary && bands && <>
        <div className="kpis two">
          <Kpi label="Усны гүн ≥ 0.1 м" value={nf(summary.wet, 2)} unit="га" sub={pct(summary.wet / summary.area * 100, 1)} />
          <Kpi label={title} value={nf(extent, mode === "arrival" ? 1 : 2)} unit={FLOOD_UNITS[mode]}
            sub={"≥ 1 м · " + nf(summary.deep, 2) + " га"} />
        </div>
        <div className={styles.dist}>
          <div className="row"><b>{FLOOD_LABELS[mode]}</b>
            {pick != null ? <button className="link" onClick={() => setPick(null)}>Бүгд ×</button>
              : <span>{at ? at.minute + " мин" : "Нийт " + nf(total, 2) + " га"}</span>}
          </div>
          {FLOOD_BANDS[mode].map((b, i) => <button key={b.label} className={styles.band} aria-pressed={i === pick}
            onClick={() => setPick(i === pick ? null : i)}>
            <i style={{ background: b.color }} /><span>{b.label}</span>
            <span className={styles.track}><i style={{ background: b.color, width: (total ? bands.areas[i] / total * 100 : 0) + "%" }} /></span>
            <b>{nf(bands.areas[i], 2)} га</b>
          </button>)}
        </div>
        {!!types.length && <table className="tbl">
          <thead><tr><th>Өртөх сууц</th><th className="r">Нийт</th><th className="r">≥ 0.1 м</th><th className="r">≥ 1 м</th></tr></thead>
          <tbody>{types.map(r => <tr key={r.name}><td>{r.name}</td><td className="r num">{nf(r.assessed + r.missing)}</td>
            <td className="r num">{r.assessed ? nf(r.wet) : "—"}</td><td className="r num">{r.assessed ? nf(r.deep) : "—"}</td></tr>)}</tbody>
        </table>}
        {!!missing && <div className="muted">Өгөгдөл дутуу · {missing} сууц</div>}
        {scope.length > 1 && !!exposure?.hotspots.length && <div className={styles.spots}>
          {exposure.hotspots.slice(0, 3).map(r => <button type="button" key={r.blk} onClick={() => setSelected(r.blk)}>
            {scope.find(s => s.blk === r.blk)?.name} · {nf(r.wet)} сууц ↗
          </button>)}
        </div>}
      </>}
    </div>
    {station && <details><summary>УБ · Хоногийн тунадасны хэмжилт</summary>
      <div className="muted">GHCN 44292 · {station.years[0]}–{station.years[1]}</div>
      <table className="tbl"><thead><tr><th>Огноо</th><th className="r">Тунадас, мм/хоног</th></tr></thead>
        <tbody>{station.top.map(([day, mm]) => <tr key={day}><td>{day}</td><td className="r num">{nf(mm, 1)}</td></tr>)}</tbody>
      </table>
    </details>}
  </Section>;
}
