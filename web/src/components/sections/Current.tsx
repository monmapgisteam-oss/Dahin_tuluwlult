"use client";
import { useMemo } from "react";
import { useApp, metricScore, weightedScore } from "@/lib/store";
import { useSuitState } from "@/lib/suitStore";
import { baseline } from "@/lib/baseline";
import { CATS, IND, CURRENT_LEVELS, UTYPE, P, type Cat, type Indicator } from "@/lib/config";
import { levelOf, normFor, normText, passes, currentGrade, scoreLabel } from "@/lib/score";
import { nf } from "@/lib/format";
import { Flag, Pass, Section, Stack, tip, Links, Tabs } from "../ui";
import { useCurrentBy } from "@/lib/zoneStore";
import CurrentZones from "./CurrentZones";
import { BaselineScope, BaselineTraffic, UrbanBasis, WalkingAccess } from "./CurrentDetails";
import ScoreGauge from "../ScoreGauge";
import styles from "../ScoreGauge.module.css";

function difference(v: number, limit: Indicator) {
  const lo = limit.mode === "band" ? limit.optMin : limit.mode === "higher" ? limit.target : undefined;
  const hi = limit.mode === "band" ? limit.optMax : limit.mode === "lower" ? limit.best : undefined;
  const unit = IND[limit.id].unit === "%" ? "нэгж хувь" : IND[limit.id].unit;
  const amount = (n: number) => nf(n, limit.radius ? 1 : limit.decimals) + (unit ? " " + unit : "");
  if (lo != null && v < lo) return amount(lo - v) + " дутуу";
  if (hi != null && v > hi) return amount(v - hi) + " илүү";
  return "—";
}

export default function Current() {
  const { data, rows, visibleRows, filters, toggleFilter, overall, inds, dn, metric, setMetric, selected, setSelected, pubOnly, go } = useApp();
  const [, setSuit] = useSuitState();
  const [by, setBy] = useCurrentBy();
  const tab = (metric === "score" ? "score" : metric.startsWith("cat:") ? metric.slice(4) : inds.find((i) => i.id === metric)?.cat ?? "score") as "score" | Cat;
  const list = useMemo(() => visibleRows.map((r) => ({ r, s: metricScore(r, metric) })).sort((a, b) => (a.s ?? 999) - (b.s ?? 999)), [visibleRows, metric]);
  const sel = visibleRows.find((r) => r.blk === selected);
  const scope = useMemo(() => sel ? [sel] : visibleRows, [sel, visibleRows]);
  const base = useMemo(() => baseline(scope, data?.dw ?? [], filters.homes, inds, pubOnly), [data, scope, filters.homes, inds, pubOnly]);
  if (!data) return null;
  // Үнэлгээний нэгж: нэгж талбар (шинжилгээний хэсэг) эсвэл 2040 ерөнхий төлөвлөгөөний бүс
  const byTabs = <Tabs value={by} set={setBy} items={[{ k: "parcel", label: "Нэгж талбараар" }, { k: "zone", label: "Бүсээр (2040)" }]} />;
  if (by === "zone") return <>{byTabs}<CurrentZones /></>;
  const unit = scope.length === 1 ? scope[0] : null;
  const full = scope.length === rows.length;
  const type = scope.length && scope.every(r => r.utype === scope[0].utype) ? scope[0].utype : null;
  const shown = tab === "score" ? inds.filter((i) => !i.ref) : inds.filter((i) => i.cat === tab);
  const access = base.access.filter(a => shown.some(i => i.id === a.id));
  const title = metric === "score" ? undefined : metric.startsWith("cat:") ? CATS.find((c) => c.key === tab)!.label : IND[metric].name;
  const checks = shown.map((ind) => {
    const eff = normFor(ind, type ?? "", dn);
    // Project-wide density and green include streets. Use the unrounded net area for FAR and BCR.
    const v = full && ind.radius == null && !ind.byType ? overall.raw[ind.id] : base.raw[ind.id];
    const grouped = ind.byType && !type ? scope.map(r => passes(r.raw[ind.id], normFor(ind, r.utype, dn))).filter(x => x != null) : [];
    return { ind, eff, v, ok: ind.ref ? null : passes(v, eff), grouped };
  });
  const assessed = checks.filter(({ ok }) => ok != null);
  const score = weightedScore(scope, r => metricScore(r, metric));
  const measuredHa = scope.reduce((sum, r) => sum + (metricScore(r, metric) != null ? r.area_ha : 0), 0);
  const levels = CURRENT_LEVELS.map((L, i) => ({ key: L.label, label: L.label, color: L.color,
    value: scope.reduce((s, r) => levelOf(metricScore(r, metric)) === i ? s + r.area_ha : s, 0) }));
  return (
    <>
      {byTabs}
      <Section title={title} right={tab === "hazard" && <span className="chip warn" {...tip(data.meta.terrain.source)}>{data.meta.terrain.hasDsm ? "DSM" : "Түр DEM 30 м"}</span>}>
        <BaselineScope scope={scope} />
        <>
        <ScoreGauge score={score} colorOf={s => currentGrade(s).color} onPick={key => setMetric(key === "cat:" + tab ? "score" : key)} groups={CATS.map((c) => ({
          key: "cat:" + c.key, label: c.short, value: weightedScore(scope, (r) => r.sc.cats[c.key]), active: tab === c.key,
        }))} />
        <details>
          <summary>Үнэлгээний түвшнээр</summary>
          <Stack segs={levels} fmt={(v) => `${nf(v, 1)} га`} picked={filters.levels} onPick={(key) => toggleFilter("levels", key)} />
          {measuredHa < base.area - .001 && <div className="muted">Үнэлээгүй · {nf(base.area - measuredHa, 2)} га</div>}
        </details>
        </>
      </Section>
      {!scope.length ? <p className="muted" role="status">Шүүлтэд тохирох хэсэг алга.</p> : <>
      <>
      {access.length > 0 && tab !== "score" && <WalkingAccess access={access} pop={base.samplePop} social={tab === "social" ? base.social : null} />}
      {tab === "logistic" && <BaselineTraffic households={base.samplePop / P.pop.hhSize} />}
      <Section title={unit ? `${unit.name} · үзүүлэлт ба норм` : !full ? "Шүүсэн хэсгийн үзүүлэлт" : "Үзүүлэлт ба норм"} right={assessed.length > 0 && (
        <span className={styles.count}><b>{assessed.filter(({ ok }) => ok).length}</b> / {assessed.length} хангасан</span>
      )}>
        <table className="tbl pick">
          <thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Норм</th><th className="c">Төлөв</th></tr></thead>
          <tbody>{checks.map(({ ind, eff, v, ok, grouped }) => {
            const toggle = () => setMetric(ind.ref || metric === ind.id ? "cat:" + ind.cat : ind.id);
            return (
              <tr key={ind.id} className={metric === ind.id ? "on" : ""} onClick={toggle} tabIndex={0}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}
                {...tip(<><b>{IND[ind.id].name}</b><br />{IND[ind.id].norm}{!ind.ref && <><br />Жин: {ind.weight}</>}</>)}>
                <td>{IND[ind.id].short} <Flag f={IND[ind.id].flag} /></td>
                <td className="r num val"><b>{nf(v, ind.radius ? 1 : ind.decimals)}</b>{v != null && IND[ind.id].unit && <small>{IND[ind.id].unit}</small>}</td>
                <td className="r num norm">{grouped.length ? "Төрлөөр" : ind.ref ? "—" : normText(eff, IND[ind.id].unit)}</td>
                <td className="c">{ind.ref ? <span className="pass na">лавл.</span> : grouped.length
                  ? <span className="num">{grouped.filter(Boolean).length}/{grouped.length}</span>
                  : <Pass ok={ok} icon />}</td>
              </tr>);
          })}</tbody>
        </table>
        {(tab === "urban" || tab === "score") && <UrbanBasis base={base} full={full} unit={unit} />}
        <details><summary>Нормоос зөрсөн хэмжээ</summary>
          <ul className="notes">{checks.filter(c => !c.ind.ref && c.ok !== true && !c.grouped.length).map(({ ind, eff, v }) =>
            <li key={ind.id}><b>{IND[ind.id].short}</b> · {v == null ? "өгөгдөл дутуу" : !eff ? "норм хамаарахгүй" : difference(v, eff)}</li>)}
            {checks.filter(c => c.grouped.length > 0).map(({ind, grouped}) =>
              <li key={ind.id}><b>{IND[ind.id].short}</b> · {grouped.filter(x => !x).length} хэсэгт хэтэрсэн · {scope.length - grouped.length} хэсэгт үнэлээгүй</li>)}
            {assessed.length > 0 && assessed.every(c => c.ok) && <li>Норм хангасан</li>}
          </ul>
        </details>
      </Section>
      {tab === "score" && <WalkingAccess access={access} pop={base.samplePop} social={base.social} />}
      {tab === "hazard" && (
        <Section title="Бүх төсөл · налуугийн ангилал">
          <Stack fmt={(v) => `${nf(v, 1)}%`} segs={data.meta.terrain.slopeShare.map((v, i) => ({ key: String(i), value: v, label: `${data.meta.terrain.slopeBreaks[i]}${i < 4 ? "–" + data.meta.terrain.slopeBreaks[i + 1] : "+"}%`, color: ["#2e7d32", "#8bc34a", "#fdd835", "#f57c00", "#b71c1c"][i] }))} />
          <ul className="notes"><li>Өндөр {nf(data.meta.terrain.elevMin)}–{nf(data.meta.terrain.elevMax)} м · дундаж налуу {nf(data.meta.terrain.slopeMean, 1)}%</li>
            <li>Үерийн замын зурвас {nf(data.meta.terrain.floodAreaHa, 1)} га · эгц налуу (≥{P.hazard.steepPct}%) {nf(data.meta.terrain.steepAreaHa, 1)} га</li></ul>
        </Section>)}
      {sel && (
        <Section title={`Хэсэг ${sel.name} · ${UTYPE[sel.utype].label}`} right={<button className="link" onClick={() => setSelected(null)}>✕</button>}>
          <div className="kpis three"><div className="kpi"><div className="kpiLabel">Талбай</div><div className="kpiVal">{nf(sel.area_ha, 2)}<span className="kpiUnit">га</span></div></div>
            <div className="kpi"><div className="kpiLabel">Өрх / хүн</div><div className="kpiVal">{nf(sel.hh)}<span className="kpiUnit">/ {nf(sel.pop)}</span></div></div>
            <div className="kpi"><div className="kpiLabel">Оноо</div><div className="kpiVal"><i className="sw" style={{ background: currentGrade(sel.sc.score).color }} />{nf(sel.sc.score, 0)}</div></div></div>
          <table className="tbl"><tbody>{inds.filter((i) => !i.ref).map((ind) => {
            const eff = normFor(ind, sel.utype, dn), v = base.raw[ind.id], s = sel.sc.parts[ind.id];
            return <tr key={ind.id}><td>{IND[ind.id].short}</td><td className="r num">{nf(v, ind.decimals)} {IND[ind.id].unit}</td><td className="r num dim">{normText(eff, IND[ind.id].unit)}</td>
              <td className="r"><span className="scoreTag" style={{ background: currentGrade(s).color, color: currentGrade(s).ink }}>{s == null ? "—" : nf(s, 0)}</span></td></tr>;
          })}</tbody></table>
        </Section>)}
      <Section title="Хэсгийн эрэмбэ (муугаас)">
        <div className="rank">{list.slice(0, 40).map(({ r, s }, i) => (
          <button key={r.blk} className={selected === r.blk ? "on" : ""} onClick={() => setSelected(selected === r.blk ? null : r.blk)}>
            <span className="num dim">{i + 1}</span><span>{r.name}</span><span className="dim">{UTYPE[r.utype].label}</span><span className="num dim">{nf(r.area_ha, 1)} га</span>
            <span className="scoreTag" style={{ background: currentGrade(s).color, color: currentGrade(s).ink }} {...tip(scoreLabel(s))}>{s == null ? "—" : nf(s, 0)}</span>
          </button>))}</div>
      </Section>
      </>
      </>}
      <Links items={[{ label: "Гэр, барилгын тохиромж · 5 түвшин", go: () => {
        setSuit({ tab: "result", shown: "final" });
        go("suit");
        // Reapply the selected geography after changing panels. Rating levels differ between maps.
        for (const group of ["types", "homes"] as const) {
          for (const value of filters[group]) toggleFilter(group, value);
        }
        if (selected != null) setSelected(selected);
      } }, { label: "Замын хөдөлгөөний симуляци", go: () => go("prep", "benefit", "traffic") }, { label: "Дахин төлөвлөлтийн үр өгөөж", go: () => go("prep", "benefit", "homes") }]} />
    </>
  );
}
