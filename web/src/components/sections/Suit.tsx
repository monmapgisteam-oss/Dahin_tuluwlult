"use client";
// Тохиромжийн үнэлгээ (DSM) — Бөөрөлжүүт төслийн ET самбарын зарчим: шалгуур бүр raster, жинг гулсуураар өгнө,
// «нүд» товчоор тухайн шалгуурын raster-ийг, үгүй бол жинлэсэн эцсийн тохиромжийг газрын зурагт харуулна.
import { useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "@/lib/store";

import { nf } from "@/lib/format";
import { Exposure } from "./SiteObjects";
import SuitWeights from "./SuitWeights";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { MODELS, levelIdx, combine, floodDepth, loadPresets, loadSuit, paint, scoreGrid, suitExtent, summarize, unitMeans,
  type FloodResult, type RainPreset, type Scores, type SuitData } from "@/lib/suit";
import { setSuitImage, useSuitState } from "@/lib/suitStore";
import { Section, Tabs } from "../ui";
import ScoreGauge from "../ScoreGauge";

// Үерийн шинжилгээ: Бөөрөлжүүтийн үерийн симуляци (components/FloodView.tsx) — газрын зураг + баруун самбарыг хамарна
const FloodView = dynamic(() => import("../FloodView").then((m) => m.FloodView), { ssr: false, loading: () => <p className="muted" style={{ padding: 16 }}>Үерийн симуляцийг ачаалж байна…</p> });
const SUIT_TABS = [{ k: "model", label: "Загварын жин" }, { k: "result", label: "Үр дүн" }, { k: "flood", label: "Үерийн шинжилгээ" }] as const;

export default function Suit() {
  const { visibleRows, setSuitFilter, setFocus } = useApp();
  const [st, set] = useSuitState();
  useEffect(() => { setSuitFilter(null); setFocus(null); }, [st.tab, st.T, st.W, visibleRows, setSuitFilter, setFocus]);

  const floodOn = st.tab === "flood";
  // Симуляцийг анх нээхэд л ачаална; дараа нь нуугаад төлвийг нь хадгална
  const [opened, setOpened] = useState(false);
  useEffect(() => { if (floodOn) setOpened(true); }, [floodOn]);
  const [shell, setShell] = useState<HTMLElement | null>(null);
  useEffect(() => { setShell(document.querySelector<HTMLElement>(".shell")); }, []);
  const tabs = <Tabs value={st.tab} set={tab => set({ tab })} items={[...SUIT_TABS]} />;
  // Үерийн табд самбарын гарчиг, табууд ХЭВЭЭР харагдана: симуляцийн тохиргооны самбар табуудын доороос эхэлнэ
  const overlay = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!floodOn || !opened) return;
    const panel = document.querySelector<HTMLElement>(".shell > .panel");
    const update = () => {
      const ov = overlay.current, t = panel?.querySelector<HTMLElement>(".panelBody > .segTabs");
      if (!ov || !t) return;
      ov.style.setProperty("--flood-top", `${Math.round(t.getBoundingClientRect().bottom - ov.getBoundingClientRect().top + 10)}px`);
    };
    update();
    const ro = new ResizeObserver(update);
    if (panel) ro.observe(panel);
    window.addEventListener("resize", update);
    return () => { ro.disconnect(); window.removeEventListener("resize", update); };
  }, [floodOn, opened, shell]);
  return <>
    {tabs}
    {!floodOn && <SuitAssessment />}
    {opened && shell && createPortal(<div className="floodOverlay" ref={overlay} hidden={!floodOn}>
      <div className="floodOverlayBody"><FloodView active={floodOn} /></div>
    </div>, shell)}
  </>;
}

function SuitAssessment() {
  const { data: appData, rows, visibleRows, selected, setSelected, suitFilter, setSuitFilter } = useApp();
  const [st] = useSuitState();
  const scopeId = suitFilter ? suitFilter.block : selected;
  const scope = useMemo(()=>scopeId==null ? visibleRows : visibleRows.filter(r=>r.blk===scopeId),[scopeId,visibleRows]);
  const assets = useMemo(() => {
    const blocks = new Set(scope.map(r=>r.blk));
    return appData?.inventory.assets.filter(a=>blocks.has(a.blk)) ?? [];
  }, [appData,scope]);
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
    let dead = false; setErr(""); setFlood(null); setProg(0);
    floodDepth(preset, data, (s) => !dead && setProg(s), run > 0).then((f) => { if (!dead) { setFlood(f); setProg(null); } })
      .catch((e) => { if (!dead) { setProg(null); setErr(`Үерийн симуляци: ${e.message ?? e}`); } });
    return () => { dead = true; };
  }, [data, preset, run]);

  const mask = useMemo(() => {
    if (!data || scope === rows) return data?.mask;
    const blocks = new Set(scope.map((r) => r.blk));
    return data.mask.map((value, i) => blocks.has(data.units[i]) ? value : 0);
  }, [data, scope, rows]);
  const full = useMemo(() => (data && mask ? { ...data, raw: { ...data.raw, flood: flood && flood.info.T === st.T ? flood.depth : undefined } } : null), [data, mask, flood, st.T]);
  const scores = useMemo(() => { if (!full) return null; const s: Scores = {};
    for (const m of MODELS) { const r = full.raw[m.id]; if (r) s[m.id] = scoreGrid(m, r, full.mask); } return s; }, [full]);
  const siteGrid = useMemo(() => (full && scores && full.raw.flood ? combine(scores, st.W, full) : null), [full, scores, st.W]);
  const final = useMemo(() => siteGrid && mask && mask !== data?.mask ? siteGrid.map((s,i)=>mask[i]?s:NaN) : siteGrid, [siteGrid,mask,data]);
  const shown = st.tab === "result" ? "final" : st.shown;
  const displayed = useMemo(() => {
    if (!final || !scores) return null;
    if (shown !== "final") return scores[shown]?.map((v, i) => mask?.[i] ? v : NaN) ?? null;
    return suitFilter ? final.map(v => levelIdx(v) === suitFilter.level ? v : NaN) : final;
  }, [final, scores, shown, suitFilter, mask]);
  useEffect(() => {
    if (!full || !displayed) { setSuitImage(null); return; }
    setSuitImage({ canvas: paint(displayed, full.m), ext: suitExtent(full.m), label: shown === "final" ? "Эцсийн тохиромж" : MODELS.find((m) => m.id === shown)!.label });
  }, [full, displayed, shown]);

  const summaryGrid = st.tab === "model" ? displayed : final;
  const sum = useMemo(() => summaryGrid && full ? summarize(summaryGrid, full.m) : null, [summaryGrid, full]);
  const means = useMemo(() => (final && full ? unitMeans(final, full.units) : null), [final, full]);
  const list = useMemo(() => (means ? visibleRows.map((r) => ({ r, s: means.get(r.blk) ?? null })).filter((x) => x.s != null).sort((a, b) => b.s! - a.s!) : []), [visibleRows, means]);
  const part = (f: (r: (typeof rows)[number]) => boolean) => { let a = 0, s = 0; for (const x of list) if (f(x.r)) { a += x.r.area_ha; s += x.s! * x.r.area_ha; } return a ? s / a : null; };
  const wsum = MODELS.reduce((s, m) => s + st.W[m.id], 0);

  if (err && !data) return <p className="statusErr">Тохиромжийн өгөгдөл уншигдсангүй: {err}</p>;
  return (
    <>
      {err && <p className="statusErr" role="alert">{err}</p>}

      {st.tab === "model" && <SuitWeights
        total={wsum} mean={sum?.mean ?? null} ready={!!final} meta={full?.m}
        presets={presets} progress={prog} flood={flood?.info.T === st.T ? flood.info : undefined}
        recalculate={() => setRun(n => n + 1)} />}

      {st.tab === "result" && <>
        <Section title="Эцсийн тохиромж" right={scope.length===1 && scopeId!=null?<button className="xlink" onClick={()=>{setSelected(null);setSuitFilter(null)}}>{scope[0].name} · Хаах</button>:undefined}>
          <ScoreGauge score={sum?.mean ?? null} groups={[
            { key: "redev", label: "Дахин төлөвлөх квартал", value: part((r) => !!r.redev) },
            { key: "keep", label: "Үлдэх квартал", value: part((r) => !r.redev) },
          ]} />
        </Section>
        {full && siteGrid && sum && flood && wsum > 0 && <Exposure assets={assets} block={scopeId??undefined} grid={siteGrid} title={scope===rows?"Төслийн талбай ба одоогийн сууц":"Шүүсэн кварталын газар ба сууц"} slope={full.raw.slope} depth={full.raw.flood} areas={sum.areas} />}
        {!wsum && <p className="statusErr">Нэгээс доошгүй шалгуурын жинг нэмнэ үү.</p>}
        {!flood && !err && <p className="muted">Үерийн загварыг тооцож байна…</p>}
        {scope===rows && sum && <div className="suitSrc">Төслийн хил · {nf(appData?.meta.areaHa,2)} га</div>}
      </>}
    </>
  );
}
