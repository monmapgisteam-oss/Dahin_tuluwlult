"use client";
// Агаарын бохирдлын симуляц: гэр, байшин бүрийн яндан → PM2.5-ын газрын түвшний 1 цагийн концентрац (Гауссын загвар),
// 24 цагийн салхи (ERA5, Бөөрөлжүүтийн суурьшлын цэг) ба салхиар хөвөх утааны анимац. Бөөрөлжүүтийн тоос, үнэрийн
// симуляцийн (DustSim, OdorSection) аргыг ашиглав. Самбарын бүтэц нь Түгжрэлийн (Traffic) самбартай ижил.
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Point from "@arcgis/core/geometry/Point";
import { onMainView } from "@/lib/mainView";
import { useApp } from "@/lib/store";
import { useBenefit, useRates } from "@/lib/benefit";
import { nf } from "@/lib/format";
import { AIR_BANDS, getAirHour, setAir, useAir, type AirSeason } from "@/lib/air/airStore";
import { STABILITY_LABEL, briggsRural, downwind, plumeField, plumeTable, settling, windAt, type Grid, type PlumeCase, type Stability } from "@/lib/air/dispersion";
import { Section, tip } from "./ui";
import s from "./sections/Traffic.module.css";

const LAT0 = 47.92, K = Math.cos(LAT0 * Math.PI / 180), R = 6378137;
/** lon/lat → газрын бодит метр (Web Mercator × cos φ0; 3 км хүрээнд хангалттай) */
const toM = (lon: number, lat: number): [number, number] =>
  [R * lon * Math.PI / 180 * K, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)) * K];
const STACK = { H: 4, sy0: 2, sz0: 1.5 };          // гэр ~3 м, байшин ~5 м яндан
const SEASON_DAYS = 240, COLD = 1.4;                // халаалтын улирал, хүйтэн сарын коэффициент
const EF_DEFAULT = 10;                              // кг PM2.5 / т нүүрс (түүхий нүүрс, уламжлалт зуух)
const MAX_DIST = 3000, MARGIN = 1500, CELL = 20;
// Зуухны 24 цагийн ачаалал (харьцангуй): оройн гал түлэлт 18–21 цаг, өглөө 6–8 цаг, шөнө бага
const HEAT = [0.6, 0.4, 0.3, 0.3, 0.3, 0.5, 1.0, 1.4, 1.2, 0.8, 0.6, 0.5, 0.5, 0.5, 0.5, 0.6, 0.8, 1.3, 1.9, 2.2, 2.0, 1.6, 1.2, 0.9];
const HEAT_SUM = HEAT.reduce((a, b) => a + b, 0), HEAT_MAX = Math.max(...HEAT);
const SEASONS: [AirSeason, string][] = [["winter", "Өвөл"], ["autumn", "Намар"], ["spring", "Хавар"]];
const SEASON_LOAD: Record<AirSeason, number> = { winter: 1, autumn: 0.55, spring: 0.5 };   // халаалтын ачаалал өвөлтэй харьцуулахад
const MEANDER = [[-1, 0.1], [-0.5, 0.2], [0, 0.4], [0.5, 0.2], [1, 0.1]] as const;          // ±22° салхины хэлбэлзэл
const pad = (n: number) => String(n).padStart(2, "0");
type When = "before" | "after";

type WindHour = { h: number; u: number; dir: number | null; cls: Stability };
type WindSeason = { mean_speed: number; calm: number; rose: number[]; prevailing: number; hours: WindHour[] };
type Wind = { source: string; compass: string[]; seasons: Record<AirSeason, WindSeason> };
type Src = { x: number; y: number; q: number };
type Field = { g: Grid; img: HTMLCanvasElement; max: number; over50: number; over15: number };
type Day = { n: number; max: number; over50: number; over15: number; pop50: number };

let windP: Promise<Wind | null> | null = null;
const loadWind = () => (windP ??= fetch("/air/wind.json").then(r => r.ok ? r.json() as Promise<Wind> : null).catch(() => null));

function fieldImage(v: Float32Array, g: Grid) {
  const img = document.createElement("canvas"); img.width = g.nx; img.height = g.ny;
  const ctx = img.getContext("2d")!, data = ctx.createImageData(g.nx, g.ny);
  const cols = AIR_BANDS.map(([value, hex]) => ({ log: Math.log(value), value, rgb: [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) }));
  let max = 0, n50 = 0, n15 = 0;
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const c = v[j * g.nx + i]; if (c > max) max = c;
    if (c >= 50) n50++; if (c >= 15) n15++;
    const cv = Math.max(cols[0].value, c);
    let b = 0; while (b < cols.length - 1 && cv >= cols[b + 1].value) b++;
    const a = cols[b], z = cols[Math.min(b + 1, cols.length - 1)], t = a === z ? 0 : Math.max(0, Math.min(1, (Math.log(cv) - a.log) / (z.log - a.log)));
    const o = ((g.ny - 1 - j) * g.nx + i) * 4;
    for (let k = 0; k < 3; k++) data.data[o + k] = Math.round(a.rgb[k] + (z.rgb[k] - a.rgb[k]) * t);
    data.data[o + 3] = 190;
  }
  ctx.putImageData(data, 0, 0);
  const km2 = (n: number) => n * g.cell * g.cell / 1e6;
  return { img, max, over50: km2(n50), over15: km2(n15) };
}

/** Тухайн цагийн салхи → тархалтын тохиолдол (ERA5-ын цагийн дундаж чиглэл; 16 чиглэлийн бутархай индекс) */
const plumeCase = (w: WindHour, fallback: number): PlumeCase =>
  ({ u10: Math.max(0.8, w.u), sector: (w.dir ?? fallback * 22.5) / 22.5, cls: w.cls, wake: STACK, vs: settling(1.5, 1500), maxDist: MAX_DIST });

/** 1 г/с ялгаралтай яндангуудын талбар (салхины хэлбэлзлээр жинлэсэн) — бодит q-аар шугаман үржүүлнэ */
function unitField(sources: Src[], c: PlumeCase, g: Grid) {
  const v = new Float32Array(g.nx * g.ny);
  if (!sources.length) return v;
  for (const [off, w] of MEANDER) {
    const cs = { ...c, sector: c.sector + off }, f = plumeField(sources, cs, g, plumeTable(cs));
    for (let k = 0; k < v.length; k++) v[k] += w * f[k];
  }
  return v;
}

function smokeSprite() {
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const x = c.getContext("2d")!, gr = x.createRadialGradient(32, 32, 1, 32, 32, 31);
  gr.addColorStop(0, "rgba(92,88,84,.55)"); gr.addColorStop(.45, "rgba(110,106,100,.28)"); gr.addColorStop(1, "rgba(120,116,110,0)");
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return c;
}
const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

/** Газрын зургийн давхарга: дэвсгэр концентрац + яндан + хөвөх утаа */
function useOverlay(field: Field | null, sources: Src[], c: PlumeCase | null, play: boolean) {
  const live = useRef({ field, sources, c, play });
  live.current = { field, sources, c, play };
  useEffect(() => {
    let view: __esri.MapView | null = null, canvas: HTMLCanvasElement | null = null, raf = 0, last = performance.now();
    const sprite = smokeSprite(), pt = new Point({ spatialReference: { wkid: 3857 } });
    type Puff = { s: number; t: number; ttl: number; n: number };
    const puffs: Puff[] = [];
    const screen = (xm: number, ym: number) => { pt.x = xm / K; pt.y = ym / K; return view!.toScreen(pt); };
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (!view || !canvas) return;
      const { field: f, sources: S, c: cs, play: moving } = live.current;
      const dpr = window.devicePixelRatio || 1, w = view.width, h = view.height;
      if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
      const ctx = canvas.getContext("2d")!; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (!S.length) return;
      // 3 цэгээс affine (дэлгэцийн px / метр)
      const cx = S[0].x, cy = S[0].y, D = 500;
      const o = screen(cx, cy), ex = screen(cx + D, cy), ey = screen(cx, cy + D);
      if (!o || !ex || !ey) return;
      const ax = (ex.x - o.x) / D, bx = (ex.y - o.y) / D, ay = (ey.x - o.x) / D, by = (ey.y - o.y) / D;
      const toS = (x: number, y: number): [number, number] => [o.x + ax * (x - cx) + ay * (y - cy), o.y + bx * (x - cx) + by * (y - cy)];
      // 1) дэвсгэр концентрац
      if (f) {
        const [tlx, tly] = toS(f.g.x0, f.g.y0 + f.g.ny * f.g.cell);
        ctx.save(); ctx.setTransform(dpr * ax * f.g.cell, dpr * bx * f.g.cell, -dpr * ay * f.g.cell, -dpr * by * f.g.cell, dpr * tlx, dpr * tly);
        ctx.imageSmoothingEnabled = true; ctx.globalAlpha = 0.78; ctx.drawImage(f.img, 0, 0); ctx.restore();
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const pxm = Math.hypot(ax, bx);
      // 2) хөвөх утаа: салхины дагуу u·t, хажуу тийш σy(x)-ээр тарна
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (cs) {
        const [dx, dy] = downwind(cs.sector), u = windAt(cs.u10, cs.wake.H, cs.cls), speed = 45;   // анимацийн хурдасгалт ×45
        const want = Math.min(1400, S.length * 2);
        while (puffs.length < want) puffs.push({ s: (Math.random() * S.length) | 0, t: Math.random() * 60, ttl: 40 + Math.random() * 40, n: gauss() });
        puffs.length = want;
        for (const p of puffs) {
          if (moving) p.t += dt;
          if (p.t > p.ttl || p.s >= S.length) { p.s = (Math.random() * S.length) | 0; p.t = 0; p.ttl = 40 + Math.random() * 40; p.n = gauss(); }
          const src = S[p.s], d = u * p.t * speed, sy = Math.hypot(briggsRural(cs.cls, Math.max(1, d)).sy, cs.wake.sy0);
          const x = src.x + dx * d + dy * p.n * sy, y = src.y + dy * d - dx * p.n * sy;
          const [qx, qy] = toS(x, y);
          if (qx < -40 || qy < -40 || qx > w + 40 || qy > h + 40) continue;
          const r = Math.max(3, Math.min(60, (6 + sy * 0.9) * pxm));
          ctx.globalAlpha = Math.min(1, p.t / 2) * Math.max(0, 1 - p.t / p.ttl) * 0.55;
          ctx.drawImage(sprite, qx - r, qy - r, 2 * r, 2 * r);
        }
      }
      // 3) яндан
      ctx.globalAlpha = 1; ctx.fillStyle = "#3b2f2a"; ctx.strokeStyle = "rgba(255,190,120,.9)"; ctx.lineWidth = 1;
      const rr = Math.max(1.6, Math.min(3.2, pxm * 2.5));
      for (const p of S) { const [qx, qy] = toS(p.x, p.y); if (qx < 0 || qy < 0 || qx > w || qy > h) continue; ctx.beginPath(); ctx.arc(qx, qy, rr, 0, 6.283); ctx.fill(); ctx.stroke(); }
    };
    const stop = onMainView((v) => {
      if (!v || view) return;
      view = v as __esri.MapView;
      const host = (view.container as HTMLElement | null)?.querySelector(".esri-view-surface") ?? view.container;
      if (!host) return;
      canvas = document.createElement("canvas");
      canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2";
      (host as HTMLElement).appendChild(canvas);
      raf = requestAnimationFrame(frame);
    });
    return () => { stop(); cancelAnimationFrame(raf); canvas?.remove(); };
  }, []);
}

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

export function AirPanel() {
  const { data, cost } = useApp();
  const ben = useBenefit(), rates = useRates(), air = useAir();
  const [wind, setWind] = useState<Wind | null | undefined>(undefined);
  const [field, setField] = useState<Field | null>(null);
  const [days, setDays] = useState<Partial<Record<When, Day>>>({});
  const cache = useRef(new Map<string, Float32Array>());
  const id = useId();
  useEffect(() => { let off = false; loadWind().then(w => { if (!off) setWind(w); }); return () => { off = true; }; }, []);
  useEffect(() => { setAir({ on: true }); return () => setAir({ on: false, playing: false }); }, []);

  const ef = rates.emission ?? EF_DEFAULT;
  const kgDay = cost.coalT * 1000 / SEASON_DAYS * COLD * SEASON_LOAD[air.season];   // кг нүүрс / өдөр нэг зуухнаас
  const qAt = (h: number) => kgDay * (HEAT[h] / HEAT_SUM) * ef / 3600;               // г/с: кг нүүрс/цаг × г PM2.5/кг
  const base = useMemo(() => {
    const all = data ? data.dw.filter(w => w.kind === "ger" || w.kind === "house") : [];
    const pick = (when: When) => all.filter(w => when === "before" || !ben?.units.get(w.blk)?.removedHh || w.keep)
      .map(w => { const [x, y] = toM(w.lon, w.lat); return { x, y, q: 1 }; });
    return { before: pick("before"), after: pick("after") };
  }, [data, ben]);
  const grid = useMemo<Grid | null>(() => {
    if (!base.before.length) return null;
    const xs = base.before.map(p => p.x), ys = base.before.map(p => p.y);
    const x0 = Math.min(...xs) - MARGIN, y0 = Math.min(...ys) - MARGIN;
    return { x0, y0, nx: Math.ceil((Math.max(...xs) + MARGIN - x0) / CELL), ny: Math.ceil((Math.max(...ys) + MARGIN - y0) / CELL), cell: CELL };
  }, [base]);
  const season = wind?.seasons[air.season];
  const hourWind = season?.hours[air.hour];
  const c = useMemo(() => hourWind && season ? plumeCase(hourWind, season.prevailing) : null, [hourWind, season]);
  const sources = base[air.when];
  const unit = (when: When, h: number) => {
    const key = `${when}|${air.season}|${h}`;
    let v = cache.current.get(key);
    if (!v && grid && season) { v = unitField(base[when], plumeCase(season.hours[h], season.prevailing), grid); cache.current.set(key, v); }
    return v ?? null;
  };
  useEffect(() => { cache.current.clear(); }, [base, grid]);

  // тухайн цагийн талбар
  useEffect(() => {
    if (!grid || !season) return;
    const t = setTimeout(() => {
      const u = unit(air.when, air.hour); if (!u) return;
      const q = qAt(air.hour), v = new Float32Array(u.length);
      for (let k = 0; k < v.length; k++) v[k] = u[k] * q;
      setField({ g: grid, ...fieldImage(v, grid) });
    }, 20);
    return () => clearTimeout(t);
  }, [grid, season, base, air.when, air.hour, kgDay, ef]); // eslint-disable-line react-hooks/exhaustive-deps

  // 24 цагийн дундаж: цаг бүрийг ээлжлэн бодно (самбар гацахгүй)
  useEffect(() => {
    if (!grid || !season || !data) return;
    let off = false, timer = 0;
    const pts = data.dw.map(w => { const [x, y] = toM(w.lon, w.lat); return { k: Math.floor((y - grid.y0) / grid.cell) * grid.nx + Math.floor((x - grid.x0) / grid.cell), pop: w.pop }; });
    const run = (when: When, h: number, acc: Float32Array) => {
      if (off) return;
      const u = unit(when, h)!, q = qAt(h) / 24;
      for (let k = 0; k < acc.length; k++) acc[k] += u[k] * q;
      if (h < 23) { timer = window.setTimeout(() => run(when, h + 1, acc), 0); return; }
      let max = 0, n50 = 0, n15 = 0, pop50 = 0;
      for (const x of acc) { if (x > max) max = x; if (x >= 50) n50++; if (x >= 15) n15++; }
      for (const p of pts) if (acc[p.k] >= 50) pop50 += p.pop;
      const km2 = (n: number) => n * grid.cell * grid.cell / 1e6;
      setDays(d => ({ ...d, [when]: { n: base[when].length, max, over50: km2(n50), over15: km2(n15), pop50 } }));
      if (when === "before") timer = window.setTimeout(() => run("after", 0, new Float32Array(grid.nx * grid.ny)), 0);
    };
    setDays({});
    timer = window.setTimeout(() => run("before", 0, new Float32Array(grid.nx * grid.ny)), 400);
    return () => { off = true; clearTimeout(timer); };
  }, [grid, season, data, base, kgDay, ef]); // eslint-disable-line react-hooks/exhaustive-deps

  // тоглуулах: ×1 = 1 цаг / 4 сек
  useEffect(() => {
    if (!air.playing) return;
    const t = window.setInterval(() => setAir({ hour: (getAirHour() + 1) % 24 }), 4000 / air.speed);
    return () => clearInterval(t);
  }, [air.playing, air.speed]);

  useOverlay(field, sources, c, air.playing);

  const compass = wind?.compass ?? [];
  const dirName = hourWind?.dir != null ? compass[Math.round(hourWind.dir / 22.5) % 16] : "—";
  const curve = HEAT.map((v, h) => `${h ? "L" : "M"}${h * 12 + 6} ${44 - 40 * v / HEAT_MAX}`).join("");
  const x = air.hour * 12 + 6;
  const row = (name: string, f: (d: Day) => string, hint?: string) => <tr><td {...(hint ? tip(hint) : {})}>{name}</td>
    {(["before", "after"] as const).map(k => <td key={k} className="r num">{days[k] ? f(days[k]!) : "…"}</td>)}</tr>;

  return <Section title="24 цагийн утааны тархалт">
    <div className="trafBar">
      <div className="segTabs" role="group" aria-label="Газрын зурагт харуулах тохиолдол">
        {(["before", "after"] as const).map(k => <button key={k} className={air.when === k ? "on" : ""} aria-pressed={air.when === k}
          onClick={() => setAir({ when: k })}>{k === "before" ? "Одоо" : "Төлөвлөлтийн дараа"}</button>)}
      </div>
    </div>
    <div className={`${s.card} ${s.controls} ${s.daily}`}>
      <div className={s.days} role="group" aria-label="Улирал">
        {SEASONS.map(([k, n]) => <button key={k} aria-pressed={air.season === k} onClick={() => setAir({ season: k })}>{n}</button>)}
      </div>
      <div className={s.clockRow}>
        <span className={s.clock} aria-label="Симуляцийн цаг">{pad(air.hour)}<small>:00</small></span>
        <button className={s.play} disabled={!field} aria-pressed={air.playing} onClick={() => setAir({ playing: !air.playing })}>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d={air.playing ? "M3 2h4v12H3zm6 0h4v12H9z" : "M4 2l10 6-10 6Z"} /></svg>
          {air.playing ? "Түр зогсоох" : "Тоглуулах"}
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

    <article className={s.card} data-case="now" aria-label="Салхи">
      <header><strong>Салхи · {pad(air.hour)}:00</strong><span>{SEASONS.find(([k]) => k === air.season)![1]}</span></header>
      {hourWind && season ? <div className={s.chart}>
        <WindRose rose={season.rose} dir={hourWind.dir} compass={compass} />
        <dl className="airWindDl">
          <div><dt>Чиглэл</dt><dd>{dirName}-аас</dd></div>
          <div><dt>Хурд</dt><dd>{nf(hourWind.u, 1)} м/с</dd></div>
          <div><dt>Тогтворжилт</dt><dd>{STABILITY_LABEL[hourWind.cls]}</dd></div>
        </dl>
      </div> : <span className="muted">{wind === undefined ? "Салхины өгөгдлийг ачаалж байна…" : "Салхины өгөгдөл алга."}</span>}
    </article>

    <article className={s.card} data-case={air.when === "before" ? "now" : "plan"} aria-label="Агаарын чанар">
      <header><strong>Агаарын чанар · {pad(air.hour)}:00</strong><span>{air.when === "before" ? "Одоо" : "Төлөвлөлтийн дараа"}</span></header>
      <dl className={s.totals} style={{ marginTop: 9 }}>
        <div><dt>Яндан</dt><dd>{nf(sources.length)}</dd></div>
        <div {...tip("Тухайн 1 цагийн хамгийн өндөр PM2.5, мкг/м³")}><dt>Хамгийн их</dt><dd>{field ? nf(field.max) : "…"}</dd></div>
        <div {...tip("1 цагийн PM2.5 > 50 мкг/м³ болох талбай")}><dt>{"> 50 талбай"}</dt><dd>{field ? nf(field.over50, 2) + " км²" : "…"}</dd></div>
      </dl>
      <div className="airScale">
        <i style={{ background: `linear-gradient(90deg, ${AIR_BANDS.map(([, col], k) => `${col} ${k * 100 / (AIR_BANDS.length - 1)}%`).join(", ")})` }} />
        <div>{AIR_BANDS.map(([v]) => <span key={v}>{v}</span>)}</div>
        <em>PM2.5, мкг/м³</em>
      </div>
    </article>

    <details className={s.details} open>
      <summary>24 цагийн дундаж</summary>
      <table className="tbl trafTbl"><thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Дараа</th></tr></thead><tbody>
        {row("Яндан", d => nf(d.n))}
        {row("Нүүрс, т/өдөр", d => nf(d.n * kgDay / 1000, 1))}
        {row("Хамгийн их PM2.5", d => nf(d.max), "24 цагийн дундаж, мкг/м³")}
        {row("MNS 4585 давсан, км²", d => nf(d.over50, 2), "24 цагийн дундаж > 50 мкг/м³")}
        {row("ДЭМБ давсан, км²", d => nf(d.over15, 2), "24 цагийн дундаж > 15 мкг/м³")}
        {row("Өртөх хүн ам", d => nf(d.pop50), "24 цагийн дундаж > 50 мкг/м³ газарт амьдардаг хүн")}
      </tbody></table>
    </details>
    <div className="muted">Салхи: ERA5 1995–2024 · Бөөрөлжүүтийн цэг</div>
  </Section>;
}
