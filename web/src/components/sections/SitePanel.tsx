"use client";

import { useEffect, useMemo, useState } from "react";
import { CLEARANCE } from "@/lib/clearance";
import { SCORE_LEVELS } from "@/lib/config";
import { nf } from "@/lib/format";
import { landBudget } from "@/lib/landBudget";
import type { Unit } from "@/lib/model";
import { scoreColor, scoreLabel } from "@/lib/score";
import { assess, type Asset } from "@/lib/screening";
import { selectSite, SITE_BANDS, summarizeSite, type SiteChoice } from "@/lib/siteSelection";
import type { SiteSuit } from "@/lib/siteSuit";
import { useApp } from "@/lib/store";
import { levelIdx, MODELS, paint } from "@/lib/suit";
import { setSuitImage, useSuitState } from "@/lib/suitStore";
import { Section, tip } from "../ui";
import { LandSummary } from "./LandSummary";
import { ExposureTable } from "./SiteObjects";
import css from "./SitePanel.module.css";

type Summary = ReturnType<typeof summarizeSite>;

function ClearanceOptions({ reset }: { reset: () => void }) {
  const { cleared, setCleared } = useApp();
  const { total, A, baseColor, reviewColor, added } = CLEARANCE;
  return <section className={css.project}>
    <header><h3>Газар чөлөөлөх хувилбар</h3><span>Нийт {nf(total, 1)} га</span></header>
    <div className={css.options} role="group" aria-label="Газрын зурагт харуулах талбай">
      {(["A", "B"] as const).map(key => {
        const active = cleared === key;
        const area = CLEARANCE[key];
        return <button key={key} type="button" aria-pressed={active}
          title={active ? "Тохиромжийн зурагт буцах" : "Газрын зурагт харах"}
          onClick={() => { reset(); setCleared(active ? null : key); }}>
          <span>{key === "A" ? "Барилгажаагүй ба чөлөөлж болох" : "Нягтлахыг нэмбэл"}</span>
          <strong>{nf(area, 1)} <small>га</small></strong><em>{nf(area / total * 100)}%</em>
          <span className={css.track} aria-hidden="true">
            <i style={{ width: A / total * 100 + "%", background: baseColor }} />
            {key === "B" && <i style={{ width: added / total * 100 + "%", background: reviewColor }} />}
          </span>
        </button>;
      })}
    </div>
    <div className={css.added}><i style={{ background: reviewColor }} />Нягтлах газар · үйлчилгээ, үйлдвэр зэрэг<b>+{nf(added, 1)} га</b></div>
  </section>;
}

function Ratings({ summary, site, assets, choice, pick, showAll }: {
  summary: Summary; site: SiteSuit; assets: Asset[]; choice: SiteChoice | null;
  pick: (key: SiteChoice) => void; showAll: () => void;
}) {
  const { cleared, suitFilter, go, selected, focus } = useApp();
  const [{ W }, setSuit] = useSuitState();
  const { areas, rows, total, mean } = summary;
  const exposure = useMemo(() => assess(assets, site.final, site.slope, site.depth), [assets, site]);
  const ger = rows.filter(r => r.redev).length;
  const allShown = !cleared && !suitFilter && choice === null && selected == null && !focus;
  const bands = SITE_BANDS.map(b => ({
    ...b, area: areas.slice(b.from, b.to).reduce((s, n) => s + n, 0),
    homes: exposure.levels.slice(b.from, b.to).reduce((s, l) => s + l.g.length + l.house.length, 0),
  }));
  return <Section title="Газрын тохиромж" right={
    <button className={css.mapButton} type="button" aria-pressed={allShown} onClick={showAll}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="14" height="14" aria-hidden="true">
        <path d="m2 6 7-3 6 3 7-3v15l-7 3-6-3-7 3zM9 3v15m6-12v15" />
      </svg>
      {cleared ? "Зурагт харах" : allShown ? "Зурагт идэвхтэй" : "Бүгдийг харах"}
    </button>}>
    <div className={css.scope}>
      <div><b>{nf(total, 2)} га</b><span>Гэр хорооллын {ger} квартал · Барилгажаагүй {rows.length - ger} квартал</span></div>
      <div title={scoreLabel(mean)}><b>{nf(mean)} <small>/ 100</small></b><span>Дундаж оноо</span></div>
    </div>
    <div className={css.bar} aria-hidden="true">
      {areas.map((area, i) => area > 0 && <i key={i} style={{ flex: area, background: SCORE_LEVELS[i].color }} />)}
    </div>
    <div className={css.bands} role="group" aria-label="Тохиромжийн ангиллаар газрын зурагт шүүх">
      {bands.map(b => <button type="button" key={b.key} aria-pressed={choice === b.key}
        onClick={() => pick(b.key)} disabled={!b.area} title={b.range + " оноо"}>
        <span><i style={{ background: SCORE_LEVELS[b.to - 1].color }} />{b.label}</span>
        <b>{nf(b.area, 2)} га</b><small>{nf(b.homes)} сууц</small>
      </button>)}
    </div>
    <div className={css.tools}>
      <details className={css.fold}>
        <summary>5 түвшний задаргаа</summary>
        <div className={css.table}>
          <ExposureTable result={exposure} areas={areas} onPick={showAll} />
        </div>
      </details>
      <button className="xlink" type="button"
        title={[...MODELS.filter(m => W[m.id] > 0).map(m => `${m.label} ${W[m.id]}`), site.rain].filter(Boolean).join(" · ")}
        onClick={() => { setSuit({ tab: "model" }); go("suit"); }}>Шалгуур, жин →</button>
    </div>
  </Section>;
}

function SiteRanking({ rows, site, select }: { rows: Summary["rows"]; site: SiteSuit; select: (blk: number | null) => void }) {
  const { selected } = useApp();
  const [byArea, sort] = useState(false);
  const [expanded, expand] = useState(false);
  const ranking = byArea ? [...rows].sort((a, b) => b.site_ha - a.site_ha) : rows;
  const visible = expanded ? ranking : ranking.slice(0, 3);
  return <Section title="Кварталын эрэмбэ" right={
    <div className={css.sort} role="group" aria-label="Эрэмбэлэх үзүүлэлт">
      <button type="button" aria-pressed={!byArea} onClick={() => sort(false)}>Оноо</button>
      <button type="button" aria-pressed={byArea} onClick={() => sort(true)}>Талбай</button>
    </div>}>
    <div className={css.ranking}>
      <div><span>№</span><span>Квартал</span><span>Тохиромжтой</span><span>Дундаж оноо</span></div>
      {visible.map((r, index) => {
        const crit = site.crit.get(r.blk);
        return <button type="button" key={r.blk} aria-pressed={selected === r.blk}
          onClick={() => select(selected === r.blk ? null : r.blk)}
          {...tip(<><b>{r.name}</b> · {r.utype === "vacant" ? "барилгажаагүй газар" : `${nf(r.hh_low)} өрх`}<br />
            Тохиромжтой {nf(r.site_ha, 2)} га ({nf(r.site_ok)}%)
            {crit && <><br />{MODELS.filter(m => crit[m.id] != null).map(m => `${m.label} ${nf(crit[m.id])}`).join(" · ")}</>}</>)}>
          <small>{index + 1}</small><b>{r.name}</b><span>{nf(r.site_ha, 2)} га</span>
          <span className="mini"><i style={{ width: r.site + "%", background: scoreColor(r.site) }} /></span><b>{nf(r.site)}</b>
        </button>;
      })}
    </div>
    {rows.length > 3 && <button className={css.expand} type="button" aria-expanded={expanded}
      onClick={() => expand(!expanded)}>{expanded ? "Хураах" : `Бүх ${rows.length} кварталыг харах`}</button>}
  </Section>;
}

export default function SitePanel({ site, candidates, assets, error }: {
  site: SiteSuit | null; candidates: Unit[]; assets: Asset[]; error: string;
}) {
  const { screen, setSelected, setCleared, suitFilter, setSuitFilter, focusRequest } = useApp();
  const [choice, choose] = useState<SiteChoice | null>(null);
  const summary = useMemo(() => site && summarizeSite(candidates, site.shown, site.units, site.mean), [site, candidates]);
  const budget = useMemo(() => site?.land && site.slope
    ? landBudget(site.land, site.shown, site.slope, screen.cap, site.meta.cellGround) : null, [site, screen.cap]);
  useEffect(() => { choose(null); }, [site]);
  useEffect(() => {
    if (!site || !summary || !budget) return;
    const ranked = focusRequest && summary.rows.find(r => r.blk === focusRequest.blk);
    const view = suitFilter ? {
      label: SCORE_LEVELS[suitFilter.level].label,
      grid: site.shown.map(v => levelIdx(v) === suitFilter.level ? v : NaN),
    } : choice !== null ? selectSite(site.shown, budget.cells, choice) : ranked ? {
      label: `${ranked.name} · ${nf(ranked.site)} оноо`,
      grid: site.shown.map((v, i) => site.units[i] === ranked.blk ? v : NaN),
    } : null;
    const siteMean = new Map(summary.rows.map(r => [r.blk, r.site]));
    setSuitImage({ canvas: view ? paint(view.grid, site.meta) : site.canvas, ext: site.ext, siteMean,
      label: view?.label ?? "Тохиромжтой байршил" });
    return () => setSuitImage(null);
  }, [site, summary, budget, choice, suitFilter, focusRequest]);
  function reset() { setSelected(null); setSuitFilter(null); choose(null); }
  function showAll() { reset(); setCleared(null); }
  function pick(key: SiteChoice) { showAll(); choose(choice === key ? null : key); }
  return <div className={css.panel}>
    <ClearanceOptions reset={reset} />
    {!site && !error && <p className="muted">{candidates.length ? "Талбайг тооцож байна…" : "Шүүлтэд тохирох газар алга."}</p>}
    {site && summary && budget && <>
      <Ratings site={site} summary={summary} assets={assets} choice={choice} pick={pick} showAll={showAll} />
      <LandSummary budget={budget} filter={choice} pick={pick} />
      <SiteRanking rows={summary.rows} site={site} select={blk => { showAll(); setSelected(blk); }} />
    </>}
  </div>;
}
