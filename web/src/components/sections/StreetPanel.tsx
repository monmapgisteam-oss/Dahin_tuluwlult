"use client";
// Замын ангилал: зураг дээр асаах, унтраах жагсаалт, урт; гудамжны хөндлөн огтлол (planning/streets.py · SECT-тэй ижил).
import { useEffect, useState } from "react";
import { useApp } from "@/lib/store";
import { nf } from "@/lib/format";
import { WAYS, loadWayLength, showWays, toggleWay, useWays, type WayLength } from "@/lib/planWays";
import s from "./StreetPanel.module.css";

type Part = "walk" | "bike" | "tree" | "park" | "car";
const SECTION: { id: string; label: string; side: [Part, number][] }[] = [      // захаас тэнхлэг рүү, м
  { id: "main", label: "Гол", side: [["walk", 2.5], ["bike", 1.8], ["tree", 1.5], ["car", 3.5]] },
  { id: "local", label: "Дотоод", side: [["walk", 2], ["park", 2], ["car", 3]] },
  { id: "lane", label: "Нэвтрэх", side: [["walk", 2], ["car", 2.75]] },
];
const FILL: Record<Part, string> = { walk: "#e9d9b4", bike: "#dc5a38", tree: "#8fae5a", park: "#a9b0b9", car: "#5d6875" };
const NAME: Record<Part, string> = { walk: "Явган", bike: "Дугуй", tree: "Мод", park: "Мод, зогсоол", car: "Машин" };
const K = 16, BASE = 74;

function Figure({ part, x, w, flip }: { part: Part; x: number; w: number; flip: boolean }) {
  const c = x + w / 2, at = `translate(${c} ${BASE}) scale(${flip ? -1 : 1} 1)`;
  if (part === "walk") return <g transform={at} fill="#dfe6f0"><circle cx="0" cy="-25" r="3.2" /><path d="M-3-20.500h6l1.500 10-2.500.5L1.500 0h-3L-2-10l-2.500-.5z" /></g>;
  if (part === "bike") return <g transform={at} fill="none" stroke="#dfe6f0" strokeWidth="1.6" strokeLinecap="round"><ellipse cx="0" cy="-5.500" rx="1.800" ry="5.500" /><path d="M0-11v-6M-4-17h8" /><circle cx="0" cy="-27" r="3" fill="#dfe6f0" stroke="none" /><path d="M0-23v6" strokeWidth="5" /></g>;
  if (part === "car") return <g transform={at}><path d="M-14-6q0-6 4-7l3-7h14l3 7q4 1 4 7v4h-28z" fill="#c8d2de" /><path d="M-6-13l2-5h8l2 5z" fill="#37465a" /><path d="M-12-2h5v2h-5zM7-2h5v2H7z" fill="#1d2838" /></g>;
  return <g transform={at}><path d="M0 0v-22" stroke="#8a6b48" strokeWidth="2.4" /><ellipse cx="0" cy="-34" rx="11" ry="15" fill="#7fa650" /><ellipse cx="-3" cy="-38" rx="6" ry="8" fill="#97ba62" /></g>;
}

function CrossSection({ side }: { side: [Part, number][] }) {
  const all = [...side.map(p => ({ part: p[0], m: p[1], flip: false })), ...[...side].reverse().map(p => ({ part: p[0], m: p[1], flip: true }))], total = all.reduce((a, p) => a + p.m, 0), W = total * K, box = 300;
  const row = all.map((p, i) => ({ ...p, x: (box - W) / 2 + all.slice(0, i).reduce((a, q) => a + q.m, 0) * K }));
  return <svg className={s.section} viewBox={`0 14 ${box} 108`} role="img" aria-label={`Гудамжны огтлол, нийт ${nf(total, 1)} м: ${side.map(p => `${NAME[p[0]]} ${nf(p[1], 1)} м`).join(", ")}, хоёр талдаа ижил`}>
    {row.map((p, i) => <g key={i}>
      <Figure part={p.part} x={p.x} w={p.m * K} flip={p.flip} />
      <rect x={p.x} y={BASE - (p.part === "car" || p.part === "park" ? 0 : 2)} width={p.m * K} height={p.part === "car" || p.part === "park" ? 7 : 9} fill={FILL[p.part]} />
      <text x={p.x + p.m * K / 2} y={BASE + 21}>{nf(p.m, 1)}</text>
    </g>)}
    <path d={`M${(box - W) / 2} ${BASE + 29}h${W}M${(box - W) / 2} ${BASE + 26}v6M${(box + W) / 2} ${BASE + 26}v6`} />
    <text x={box / 2} y={BASE + 43} className={s.total}>{nf(total, 1)} м</text>
  </svg>;
}

export default function StreetPanel() {
  const { scen } = useApp(), shown = useWays(), [len, setLen] = useState<WayLength>({}), [open, setOpen] = useState("main"), pick = SECTION.find(x => x.id === open)!;
  useEffect(() => { loadWayLength().then(setLen).catch(e => console.warn("[plan ways]", e)); }, []);
  return <section className={s.box} aria-label="Зам">
    <div className={s.head}><h3>Зам</h3><button type="button" onClick={() => showWays(!shown.size)}>{shown.size ? "Бүгдийг нуух" : "Бүгдийг харуулах"}</button></div>
    <ul className={s.list}>
      {WAYS.map(w => <li key={w.k}><button type="button" aria-pressed={shown.has(w.k)} onClick={() => toggleWay(w.k)}>
        <svg width="26" height="8" aria-hidden="true"><path d="M2 4h22" stroke={w.color} strokeWidth={w.k === "main" ? 5 : w.k === "local" ? 4 : 3} strokeLinecap="round" strokeDasharray={w.dash ? "5 5" : w.k === "walk" ? "1 5" : undefined} /></svg>
        <span>{w.label}</span><b>{len[scen.id] ? `${nf((len[scen.id]?.[w.k] ?? 0) / 1000, 1)} км` : "…"}</b>
      </button></li>)}
    </ul>
    <div className={s.tabs} role="group" aria-label="Гудамжны огтлол">{SECTION.map(x => <button key={x.id} type="button" aria-pressed={open === x.id} onClick={() => setOpen(x.id)}>{x.label}</button>)}</div>
    <CrossSection side={pick.side} />
    <ul className={s.key}>{pick.side.map(([p]) => <li key={p}><i style={{ background: FILL[p] }} />{NAME[p]}</li>)}</ul>
  </section>;
}
