"use client";
// Нийтлэг жижиг хэсгүүд: KPI, график, хүснэгт, tooltip.
import { useState, type CSSProperties, type ReactNode } from "react";
import { nf } from "@/lib/format";
import chart from "./Breakdown.module.css";

/* ── нэг дан tooltip ── */
let setTip: ((t: { x: number; y: number; body: ReactNode } | null) => void) | null = null;
export function TipHost() {
  const [t, s] = useState<{ x: number; y: number; body: ReactNode } | null>(null);
  setTip = s;
  if (!t) return null;
  const right = typeof window !== "undefined" && t.x > window.innerWidth - 260;
  return <div className="tip" style={{ left: right ? undefined : t.x + 14, right: right ? window.innerWidth - t.x + 14 : undefined, top: t.y + 14 }}>{t.body}</div>;
}
export const tip = (body: ReactNode) => ({
  onMouseMove: (e: React.MouseEvent) => setTip?.({ x: e.clientX, y: e.clientY, body }),
  onMouseLeave: () => setTip?.(null),
  onFocus: (e: React.FocusEvent) => { const r = (e.target as HTMLElement).getBoundingClientRect(); setTip?.({ x: r.left, y: r.bottom, body }); },
  onBlur: () => setTip?.(null),
});

/* ── KPI карт: дүрс + ТОМ ҮСГИЙН нэр + Plex Mono утга (Бөөрөлжүүтийн .kpi.kpiIc) ── */
const ICON: Record<string, string> = {
  pop: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  hh: "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z",
  area: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15",
  far: "M4 21V5l8-3v19M12 9l8 3v9M2 21h20M8 8h.01M8 12h.01M8 16h.01M16 15h.01M16 18h.01",
  green: "M12 22v-6M12 2l6 9h-3l4 6H5l4-6H6z",
  norm: "M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01",
  cost: "M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  score: "M12 2l3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z",
  parcel: "M3 3h8v8H3zM13 3h8v5h-8zM13 10h8v11h-8zM3 13h8v8H3z",
  school: "M2 9l10-5 10 5-10 5zM6 11.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.5M22 9v6",
  stat: "M3 3v18h18M7 15v3M12 10v8M17 6v12",
};
const RULES: [RegExp, string][] = [
  [/зөрүү|зардал|орлого|хөрөнгө|өртөг|\$/i, "cost"], [/хүн ам/i, "pop"], [/өрх|айл|орон сууц/i, "hh"], [/нэгж талбар|талбаргүй/i, "parcel"],
  [/барилга|far|bcr/i, "far"], [/ногоон/i, "green"], [/сургууль|цэцэрлэг/i, "school"], [/оноо/i, "score"], [/талбай|га\b/i, "area"],
];
const iconOf = (label: string) => RULES.find(([re]) => re.test(label))?.[1] ?? "stat";
export function Kpi({ label, value, unit, sub, tone, icon }: { label: string; value: string; unit?: string; sub?: ReactNode; tone?: "bad" | "good" | "warn"; icon?: string }) {
  return (
    <div className={`kpi kpiIc ${tone ?? ""}`}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICON[icon ?? iconOf(label)] ?? ICON.stat} /></svg>
      <div className="kpiLabel">{label}</div>
      <div className="kpiVal">{value}{unit && <span className="kpiUnit">{unit}</span>}</div>
      {sub && <div className="kpiSub">{sub}</div>}
    </div>
  );
}
// «ТААМАГЛАЛ» шошгыг UI-д харуулахгүй (хэрэглэгч 2026-12-23); зөвхөн «ШАЛГАХ» үлдэнэ
export const Flag = ({ f }: { f?: string }) => (f && f !== "ТААМАГЛАЛ" ? <span className={`flag ${f === "ШАЛГАХ" ? "chk" : ""}`} {...tip(f === "ШАЛГАХ" ? "Нормын заалтыг баталгаажуулах шаардлагатай" : "Концепц шатны таамаглал — зах зээл, мэргэжилтнээр солино")}>{f}</span> : null);

/** Хэсэг хоорондын холбоос — шинжилгээний алхмуудыг дараалан үзэхэд */
export function Links({ items }: { items: { label: string; go: () => void }[] }) {
  return <nav className="xlinks" aria-label="Холбоотой хэсэг"><span>Холбоотой</span>{items.map((i) => <button key={i.label} className="xlink" onClick={i.go}>{i.label} →</button>)}</nav>;
}
export function Section({ title, right, children }: { title?: string; right?: ReactNode; children: ReactNode }) {
  return <section className="sec">{(title || right) && <header>{title && <h3>{title}</h3>}{right}</header>}{children}</section>;
}

export type Bar = { key: string; label: string; value: number | null; color: string; display?: string; mark?: number; tipBody?: ReactNode; active?: boolean };
/** Хэвтээ багана — нэг цуваа; `max`-аар харьцуулна; `mark` = нормын зураас */
export function HBars({ rows, max, onPick, unit = "" }: { rows: Bar[]; max?: number; onPick?: (k: string) => void; unit?: string }) {
  const m = max ?? Math.max(1e-9, ...rows.map((r) => Math.max(r.value ?? 0, r.mark ?? 0)));
  return (
    <div className="hbars">
      {rows.map((r) => (
        <div key={r.key} className={`hbar ${onPick ? "pick" : ""} ${r.active ? "on" : ""}`} role={onPick ? "button" : undefined} aria-pressed={onPick ? r.active : undefined} tabIndex={onPick ? 0 : undefined}
          onClick={() => onPick?.(r.key)} onKeyDown={(e) => {
            if (onPick && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onPick(r.key); }
          }}
          {...tip(r.tipBody ?? <><b>{r.label}</b><br />{r.display ?? nf(r.value, 1)} {unit}</>)}>
          <span className="hbLabel">{r.label}</span>
          <span className="hbTrack">
            {r.value != null && <span className="hbFill" style={{ "--c": r.color, width: `${Math.min(100, Math.max(0, (r.value / m) * 100))}%` } as CSSProperties} />}
            {r.mark != null && <span className="hbMark" style={{ left: `${Math.min(100, (r.mark / m) * 100)}%` }} />}
          </span>
          <span className="hbVal num">{r.display ?? nf(r.value, 0)}</span>
        </div>
      ))}
    </div>
  );
}

export type Seg = { key: string; label: string; value: number; color: string };
type Picks = { picked?: string[]; onPick?: (key: string) => void; pickHint?: string };

function choose(onPick: (key: string) => void, key: string) {
  setTip?.(null);
  onPick(key);
}

function BreakdownLegend({ segs, total, fmt, wide, picked, onPick, pickHint }: Picks & { segs: Seg[]; total: number; fmt: (v: number) => string; wide: boolean }) {
  // Шүүлтээр 0 болсон төрлийг ч нэмж сонгох боломжтой байлгана.
  return <ul className={`ovLegend ${wide ? "wide" : ""}`}>{segs.map((s) => {
    const active = picked?.includes(s.key) ?? false;
    const content = <><i style={{ background: s.color }} /><span>{s.label}</span><b className="num">{fmt(s.value)}</b></>;
    const details = <><b>{s.label}</b><br />{fmt(s.value)} · {nf(total ? s.value / total * 100 : 0, 1)}%</>;
    return onPick ? (
      <li key={s.key}>
        <button type="button" className={chart.choice} aria-pressed={active} onClick={() => choose(onPick, s.key)}
          {...tip(<>{details}<br />{active ? "Шүүлтээс хасах" : pickHint ?? "Газрын зурагт шүүх"}</>)}>{content}</button>
      </li>
    ) : <li key={s.key} {...tip(details)}>{content}</li>;
  })}</ul>;
}

export function Donut({ segs, children, picked, onPick }: Picks & { segs: Seg[]; children: ReactNode }) {
  const live = segs.filter((s) => s.value > 0);
  const total = live.reduce((sum, s) => sum + s.value, 0);
  const fmt = (v: number) => nf(v, 1);
  return (
    <div className="donutChart">
      <div className="donut">
        <svg viewBox="0 0 128 128" aria-hidden="true">
          {!live.length && <circle cx="64" cy="64" r="54" fill="none" stroke="var(--line)" strokeWidth="13" />}
          {live.map((s, i) => {
            const share = s.value / total * 100;
            const start = live.slice(0, i).reduce((sum, x) => sum + x.value, 0) / total * 100;
            const gap = live.length === 1 ? 0 : Math.min(0.72, share / 2);
            return <circle key={s.key} cx="64" cy="64" r="54" fill="none" pathLength="100" strokeWidth="13" stroke={s.color}
              transform="rotate(-90 64 64)" strokeDasharray={`${share - gap} 100`} strokeDashoffset={-start - gap / 2}
              className={onPick ? chart.slice : undefined} data-picked={picked?.includes(s.key)}
              onClick={onPick && (() => choose(onPick, s.key))}
              {...tip(<><b>{s.label}</b><br />{fmt(s.value)} га · {nf(share, 1)}%</>)} />;
          })}
        </svg>
        <div>{children}</div>
      </div>
      <BreakdownLegend segs={onPick ? segs : live} total={total} fmt={fmt} wide picked={picked} onPick={onPick} />
    </div>
  );
}
/** Цайвар дэвсгэр дээр бараан, бараан дээр цагаан бичвэр (hex өнгөнд) */
const onColor = (c: string) => { const m = /^#([0-9a-f]{6})$/i.exec(c); if (!m) return undefined; const n = parseInt(m[1], 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 170 ? "dark" : undefined; };
/** Нэг зурвасын бүрдэл + тайлбар — хэсгүүдийн хооронд 2px зай, том хэсэгт хувь; `wide` = тайлбар нэг баганаар (урт нэр) */
export function Stack({ segs, fmt = (v: number) => nf(v, 0), legend = true, wide = false, picked, onPick, pickHint }: Picks & { segs: Seg[]; fmt?: (v: number) => string; legend?: boolean; wide?: boolean }) {
  const live = segs.filter((s) => s.value > 0);
  const tot = live.reduce((n, s) => n + s.value, 0);
  return (
    <div className="stack">
      <div className={onPick ? `ovSeg ${chart.track}` : "ovSeg"}>
        {live.map((s) => {
          const p = (s.value / tot) * 100;
          const content = p >= 11 && <span className={onColor(s.color)}>{nf(p, 0)}%</span>;
          const props = { className: "ovSegPart", style: { background: s.color, flexGrow: s.value },
            ...tip(<><b>{s.label}</b><br />{fmt(s.value)} · {nf(p, 0)}%{pickHint && <><br />{pickHint}</>}</>) };
          return onPick ? (
            <button key={s.key} {...props} type="button" tabIndex={legend ? -1 : 0} aria-label={s.label}
              aria-pressed={picked?.includes(s.key) ?? false} onClick={() => choose(onPick, s.key)}>{content}</button>
          ) : <span key={s.key} {...props}>{content}</span>;
        })}
      </div>
      {legend && <BreakdownLegend segs={onPick ? segs : live} total={tot} fmt={fmt} wide={wide} picked={picked} onPick={onPick} pickHint={pickHint} />}
    </div>
  );
}

export function Num({ label, value, set, unit, step = 1, min = 0, flag }: { label: string; value: number; set: (v: number) => void; unit?: string; step?: number; min?: number; flag?: string }) {
  return (
    <label className="numRow">
      <span>{label} <Flag f={flag} /></span>
      <span className="numIn"><input type="number" value={Number.isFinite(value) ? value : 0} step={step} min={min} onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) set(Math.max(min, v)); }} />{unit && <em>{unit}</em>}</span>
    </label>
  );
}
export function Tabs<T extends string>({ value, set, items }: { value: T; set: (v: T) => void; items: { k: T; label: string }[] }) {
  return <div className="segTabs" role="tablist">{items.map((i) => <button key={i.k} role="tab" aria-selected={value === i.k} className={value === i.k ? "on" : ""} onClick={() => set(i.k)}>{i.label}</button>)}</div>;
}
export const Pass = ({ ok, icon }: { ok: boolean | null; icon?: boolean }) => {
  const text = ok == null ? "—" : ok ? "Хангасан" : "Хангаагүй";
  // icon: нарийн хүснэгтэд зөвхөн тэмдэг (✓ / !), текст нь уншигч ба tooltip-д
  return icon && ok != null ? <span className={`pass icon ${ok ? "ok" : "no"}`} role="img" aria-label={text} title={text} />
    : <span className={`pass ${ok == null ? "na" : ok ? "ok" : "no"}`}>{text}</span>;
};
