"use client";

import type { CSSProperties } from "react";
import { SCORE_LEVELS } from "@/lib/config";
import { nf } from "@/lib/format";
import { DEFAULT_W, MODELS, type FloodResult, type RainPreset, type SuitMeta } from "@/lib/suit";
import { useSuitState } from "@/lib/suitStore";
import { tip } from "../ui";
import css from "./SuitWeights.module.css";

const paths = {
  slope: "M3 19h18V5L3 19Zm6-4a6 6 0 0 1 1.5 4",
  earth: "m3 7 9-4 9 4-9 4-9-4Zm0 5 9 4 9-4M3 17l9 4 9-4",
  flood: "M2 7q2.5-3 5 0t5 0 5 0 5 0M2 12q2.5-3 5 0t5 0 5 0 5 0M2 17q2.5-3 5 0t5 0 5 0 5 0",
  sun: "M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5",
  shelter: "M3 8h10a3 3 0 1 0-3-3M2 12h17a2.5 2.5 0 1 0-2.5-2.5M4 16h9a2.8 2.8 0 1 1-2.8 2.8",
  view: "M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4M5 15l5-6 4 5 2-2 3 3M16 8h.01",
  elev: "m2 19 7-13 5 9 3-5 5 9H2Zm4.5-8.5 2.5 1.4 2.5-1.4",
  eye: "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Zm13 0a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z",
  reset: "M3 5v6h6M3.3 11a8.6 8.6 0 1 1 2.1 7",
  rain: "M5 14a4 4 0 1 1 .5-8 6.5 6.5 0 0 1 12.4 2 3.5 3.5 0 1 1 .6 7M8 14l-1 4m6-4-1.5 7m6-3-1 3",
  refresh: "M20 5v5h-5M4 19v-5h5M4.5 9a8 8 0 0 1 15.3 1M4.2 14a8 8 0 0 0 15.3 1",
  down: "m6 9 6 6 6-6",
  close: "m6 6 12 12M6 18 18 6",
};

function Icon({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

const bands = [...SCORE_LEVELS].reverse();

function ScoreScale({ label, mean, clear }: { label?: string; mean: number | null; clear: () => void }) {
  return <div className={css.scale}>
    <div className={css.line}>
      {label ? <button className={css.active} type="button" onClick={clear} aria-label="Эцсийн тохиромжийг харуулах">
        {label} <Icon name="close" size={14} />
      </button> : <strong>Эцсийн тохиромж</strong>}
      <span>Дундаж <b>{nf(mean, 1)}</b> / 100</span>
    </div>
    <div className={css.ramp} role="img" aria-label={`Тохиромжийн дундаж оноо ${nf(mean, 1)}`}>
      {bands.map(b => <i key={b.min} style={{ background: b.color, flex: Math.min(b.max, 100) - b.min }}
        {...tip(`${b.label} · ${b.min}–${Math.min(b.max, 100)}`)} />)}
      {mean != null && <span className={css.pin} style={{ left: `${mean}%` }} />}
      {bands.map(b => <small key={b.min} style={{ left: `${b.min}%` }}>{b.min}</small>)}
      <small>100</small>
    </div>
  </div>;
}

type Props = {
  total: number;
  mean: number | null;
  ready: boolean;
  meta?: SuitMeta;
  presets: RainPreset[];
  progress: number | null;
  flood?: FloodResult["info"];
  recalculate: () => void;
};

export default function SuitWeights({ total, mean, ready, meta, presets, progress, flood, recalculate }: Props) {
  const [{ W, shown, T }, set] = useSuitState();
  const busy = progress != null;
  return <div className={css.weights}>
    <section className={css.card} aria-label="Шалгуурын жин">
      <header className={css.line}>
        <h3>Шалгуурын жин</h3>
        <span className={css.sum} {...tip("Нийт жинд эзлэх хувиар оноо тооцно")}>Нийт {total}%</span>
        <button className={css.reset} type="button" onClick={() => set({ W: DEFAULT_W })}>
          <Icon name="reset" size={15} />Анхдагч жин
        </button>
      </header>
      <div className={css.list}>
        {MODELS.map(m => {
          const on = shown === m.id;
          const weight = W[m.id];
          const min = total === weight ? 5 : 0;
          return <div key={m.id} className={css.row} data-active={on}>
            <label htmlFor={`weight-${m.id}`} {...tip(`${m.note} · ${m.unit}`)}>
              <Icon name={m.id} />{m.label}
            </label>
            <input type="range" id={`weight-${m.id}`} min={min} max={100} step={5} value={weight}
              style={{ "--fill": `${(weight - min) * 100 / (100 - min)}%` } as CSSProperties}
              aria-label={`${m.label} — жин`} aria-valuetext={`${weight}%`}
              onChange={e => set({ W: { ...W, [m.id]: Number(e.target.value) } })} />
            <b>{weight}%</b>
            <button type="button" className={css.eye} disabled={!ready} aria-pressed={on}
              aria-label={`${m.label} — газрын зураг`} onClick={() => set({ shown: on ? "final" : m.id })}
              {...tip(on ? "Эцсийн тохиромжийг харуулах" : "Газрын зурагт харуулах")}>
              <Icon name="eye" />
            </button>
          </div>;
        })}
      </div>
      <ScoreScale label={MODELS.find(m => m.id === shown)?.label} mean={mean} clear={() => set({ shown: "final" })} />
    </section>
    <section className={`${css.card} ${css.rain}`} aria-label="Туршилтын бороо">
      <header className={css.line}>
        <h3><Icon name="rain" size={19} />Туршилтын бороо</h3>
        <button className={css.run} type="button" aria-label="Үер дахин тооцох" onClick={recalculate}
          disabled={busy || !presets.some(p => p.T === T)}>
          <Icon name="refresh" size={15} />{busy ? `Тооцож байна ${nf(progress * 100)}%` : "Дахин тооцох"}
        </button>
      </header>
      <div className={css.preset}>
        <select value={T} onChange={e => set({ T: Number(e.target.value) })} disabled={!presets.length} aria-label="Үерийн тооцооны бороо">
          {presets.map(p => <option key={p.T} value={p.T}>{p.name} · {nf(p.total_mm, 1)} мм / {p.d / 60} цаг</option>)}
        </select>
        <Icon name="down" />
      </div>
      <dl className={css.stats} aria-live="polite" aria-busy={busy}>
        <div><dt>Усны дээд гүн</dt><dd>{nf(flood?.hmax, 2)} <span>м</span></dd></div>
        <div><dt>Усны гүн ≥ 0.1 м</dt><dd>{nf(flood?.wetHa, 2)} <span>га</span></dd></div>
      </dl>
      {meta && <footer>Бүх төсөл · {nf(meta.areaHa, 1)} га<span>DSM · {nf(meta.cellGround)} м тор</span></footer>}
    </section>
  </div>;
}
