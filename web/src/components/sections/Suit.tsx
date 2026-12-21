"use client";
// Тохиромжийн үнэлгээ (DSM) — Бөөрөлжүүт төслийн ET самбарын зарчим: шалгуур бүр raster, жинг гулсуураар өгнө,
// «нүд» товчоор тухайн шалгуурын raster-ийг, үгүй бол жинлэсэн эцсийн тохиромжийг газрын зурагт харуулна.
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { SCORE_LEVELS, UTYPE, PHASE } from "@/lib/config";
import { scoreColor, scoreLabel } from "@/lib/score";
import { nf } from "@/lib/format";
import { DEFAULT_W, MODELS, combine, floodDepth, loadPresets, loadSuit, paint, scoreGrid, suitExtent, summarize, unitMeans,
  type FloodResult, type ModelId, type RainPreset, type Scores, type SuitData } from "@/lib/suit";
import { setSuitImage, useSuitState } from "@/lib/suitStore";
import { Hero, Links, ScoreChip, Section, Stack, Tabs, tip } from "../ui";

const Eye = () => <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>;

export default function Suit() {
  const { rows, selected, setSelected, go } = useApp();
  const [st, set] = useSuitState();
  const [data, setData] = useState<SuitData | null>(null);
  const [presets, setPresets] = useState<RainPreset[]>([]);
  const [flood, setFlood] = useState<FloodResult | null>(null);
  const [prog, setProg] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [run, setRun] = useState(0);      // «дахин тооцох» — шийдэгчийг заавал ажиллуулна

  useEffect(() => { let dead = false;
    Promise.all([loadSuit(), loadPresets()]).then(([d, p]) => { if (!dead) { setData(d); setPresets(p); } }).catch((e) => !dead && setErr(String(e.message ?? e)));
    return () => { dead = true; setSuitImage(null); };
  }, []);
  const preset = presets.find((p) => p.T === st.T) ?? null;
  // үер: урьдчилан тооцсон файл эсвэл хөтөч дээрх симуляци
  useEffect(() => {
    if (!data || !preset) return;
    let dead = false; setFlood(null); setProg(0);
    floodDepth(preset, data, (s) => !dead && setProg(s), run > 0).then((f) => { if (!dead) { setFlood(f); setProg(null); } })
      .catch((e) => { if (!dead) { setProg(null); setErr(`Үерийн симуляци: ${e.message ?? e}`); } });
    return () => { dead = true; };
  }, [data, preset, run]);

  const full = useMemo(() => (data ? { ...data, raw: { ...data.raw, flood: flood && flood.info.T === st.T ? flood.depth : undefined } } : null), [data, flood, st.T]);
  const scores = useMemo(() => { if (!full) return null; const s: Scores = {};
    for (const m of MODELS) { const r = full.raw[m.id]; if (r) s[m.id] = scoreGrid(m, r, full.mask); } return s; }, [full]);
  const final = useMemo(() => (full && scores ? combine(scores, st.W, full) : null), [full, scores, st.W]);
  const shown = st.tab === "result" ? "final" : st.shown;
  useEffect(() => {
    if (!full || !scores || !final) return;
    const g = shown === "final" ? final : scores[shown]; if (!g) return;
    setSuitImage({ canvas: paint(g, full.m), ext: suitExtent(full.m), label: shown === "final" ? "Эцсийн тохиромж" : MODELS.find((m) => m.id === shown)!.label });
  }, [full, scores, final, shown]);

  const sum = useMemo(() => (final && full ? summarize(final, full.m) : null), [final, full]);
  const means = useMemo(() => (final && full ? unitMeans(final, full.units) : null), [final, full]);
  const list = useMemo(() => (means ? rows.map((r) => ({ r, s: means.get(r.blk) ?? null })).filter((x) => x.s != null).sort((a, b) => b.s! - a.s!) : []), [rows, means]);
  const part = (f: (r: (typeof rows)[number]) => boolean) => { let a = 0, s = 0; for (const x of list) if (f(x.r)) { a += x.r.area_ha; s += x.s! * x.r.area_ha; } return a ? s / a : null; };
  const wsum = MODELS.reduce((s, m) => s + st.W[m.id], 0);
  const floodNote = prog != null ? `тооцож байна · ${Math.round(prog * 100)}%` : flood ? `дээд гүн ${nf(flood.info.hmax, 1)} м` : "өгөгдөлгүй";

  if (err && !data) return <p className="statusErr">Тохиромжийн өгөгдөл уншигдсангүй: {err}</p>;
  return (
    <>
      <Tabs value={st.tab} set={(tab) => set({ tab })} items={[{ k: "model", label: "Загварын жин" }, { k: "result", label: "Үр дүн" }]} />
      {err && <p className="statusErr" role="alert">{err}</p>}

      {st.tab === "model" && <>
        <div className="suitModels">
          {MODELS.map((m) => { const on = st.shown === m.id, ready = !!scores?.[m.id]; return (
            <div key={m.id} className={`suitModel${on ? " on" : ""}`}>
              <button className="suitEye" aria-pressed={on} disabled={!ready} onClick={() => set({ shown: on ? "final" : m.id })} aria-label={`${m.label} — газрын зураг`} {...tip("Газрын зурагт харуулах")}><Eye /></button>
              <span {...tip(<><b>{m.label}</b>, {m.unit}<br />{m.hint}</>)}>{m.label}<small>{m.id === "flood" ? floodNote : m.note}</small></span>
              <input type="range" min={0} max={100} step={5} value={st.W[m.id]} aria-label={`${m.label} — жин`} aria-valuetext={`${st.W[m.id]}%`} onChange={(e) => set({ W: { ...st.W, [m.id]: +e.target.value } as Record<ModelId, number> })} />
              <b className="num">{st.W[m.id]}%</b>
            </div>); })}
        </div>
        <div className="suitRamp" aria-label="Тохиромжийн түвшин"><span>0</span>{[...SCORE_LEVELS].reverse().map((L) => <i key={L.label} style={{ background: L.color }} {...tip(`${L.label} ${L.min}–${Math.min(100, L.max)}`)} />)}<span>100</span></div>
        <label className="suitRow"><span>Үерийн бороо</span>
          <select value={st.T} onChange={(e) => set({ T: +e.target.value })} aria-label="Үерийн тооцооны бороо">{presets.map((p) => <option key={p.T} value={p.T}>{p.name} · {nf(p.total_mm, 0)} мм / {p.d / 60} цаг</option>)}</select></label>
        <div className="row">
          <span className="kpiLabel">Жингийн нийлбэр <b className="num">{wsum}</b></span>
          <span className="suitBtns">
            <button className="btn" disabled={prog != null || !preset} onClick={() => setRun((n) => n + 1)} {...tip("Үерийн симуляцийг энэ хөтөч дээр дахин ажиллуулна (WebGL)")}>Үер дахин тооцох</button>
            <button className="btn" onClick={() => set({ W: DEFAULT_W })}>Анхдагч жин</button>
          </span>
        </div>
        {full && <p className="suitSrc">DSM · {nf(full.m.cellGround, 0)} м тор · {nf(full.m.areaHa, 1)} га{flood ? ` · үер: ${flood.info.name} (${flood.info.baked ? "урьдчилан тооцсон" : "энэ хөтөч дээр"}), ≥ 0.1 м усанд автах ${nf(flood.info.wetHa, 1)} га` : ""}</p>}
      </>}

      {st.tab === "result" && <>
        <Hero eyebrow="Эцсийн тохиромж" value={nf(sum?.mean, 0)} unit="/ 100" chip={<ScoreChip score={nf(sum?.mean, 0)} label={scoreLabel(sum?.mean)} color={scoreColor(sum?.mean)} />}>
          {sum && <Stack segs={SCORE_LEVELS.map((L, i) => ({ key: L.label, label: L.label, color: L.color, value: sum.areas[i] }))} fmt={(v) => `${nf(v, 1)} га`} />}
        </Hero>
        <Links items={[{ label: "Энэ үнэлгээгээр талбай сонгох", go: () => go("prep", "site") }, { label: "Үр өгөөж", go: () => go("prep", "benefit", "homes") }]} />
        <Section title="Бүсээр">
          <table className="tbl"><tbody>
            <tr><td>Дахин төлөвлөх хэсэг</td><td className="r num">{nf(part((r) => !!r.redev), 0)}</td></tr>
            <tr><td>Үлдэх хэсэг</td><td className="r num">{nf(part((r) => !r.redev), 0)}</td></tr>
          </tbody></table>
        </Section>
        <Section title="Хэсгээр" right={<span className="muted">дундаж оноо</span>}>
          <table className="tbl pick">
            <thead><tr><th>Хэсэг</th><th>Төрөл</th><th>Ээлж</th><th className="r">Оноо</th></tr></thead>
            <tbody>{list.map(({ r, s }) => (
              <tr key={r.blk} className={selected === r.blk ? "on" : ""} onClick={() => setSelected(selected === r.blk ? null : r.blk)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setSelected(r.blk)}>
                <td className="num">{r.name}</td><td>{UTYPE[r.utype]?.label ?? "—"}</td><td>{r.redev && r.phase ? PHASE[r.phase] : "—"}</td>
                <td className="r"><span className="suitCell" style={{ "--c": scoreColor(s) } as React.CSSProperties}><i />{nf(s, 0)}</span></td>
              </tr>))}</tbody>
          </table>
        </Section>
      </>}
    </>
  );
}
