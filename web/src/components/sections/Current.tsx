"use client";
import { useMemo, useState } from "react";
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
import styles from "./CurrentReport.module.css";

function difference(v: number, limit: Indicator) {
  const lo = limit.mode === "band" ? limit.optMin : limit.mode === "higher" ? limit.target : undefined;
  const hi = limit.mode === "band" ? limit.optMax : limit.mode === "lower" ? limit.best : undefined;
  const unit = IND[limit.id].unit === "%" ? "нэгж хувь" : IND[limit.id].unit;
  const amount = (n: number) => nf(n, limit.radius ? 1 : limit.decimals) + (unit ? " " + unit : "");
  if (lo != null && v < lo) return amount(lo - v) + " дутуу";
  if (hi != null && v > hi) return amount(v - hi) + " илүү";
  return "—";
}

const PAGE_SIZE = 5;

function SectionRanking() {
  const { visibleRows, selected, setSelected, metric, vacantMap } = useApp();
  const [descending, setDescending] = useState(false);
  const [page, setPage] = useState(0);
  const ranked = useMemo(() => visibleRows.map(r => ({ r, s: metricScore(r, metric, vacantMap) }))
    .sort((a, b) => {
      if (a.s == null || b.s == null) return Number(a.s == null) - Number(b.s == null);
      return descending ? b.s - a.s : a.s - b.s;
    }), [visibleRows, metric, vacantMap, descending]);
  const start = page * PAGE_SIZE;
  const pages = Math.ceil(ranked.length / PAGE_SIZE);
  return <Section title={vacantMap ? "Сул газрын тохиромж" : "Хэсгийн эрэмбэ"} right={<div className={styles.sort} role="group" aria-label="Оноогоор эрэмбэлэх">
    {[false, true].map(desc => <button key={String(desc)} type="button" aria-pressed={descending === desc}
      onClick={() => { setDescending(desc); setPage(0); }}>{desc ? "Ихээс" : "Багаас"}</button>)}
  </div>}>
    <div className={styles.rankHead}><span>№</span><span>Хэсэг</span><span>Төрөл</span><span>Талбай</span><span>Оноо</span></div>
    {ranked.slice(start, start + PAGE_SIZE).map(({ r, s }, i) => {
      const grade = currentGrade(s);
      return <button key={r.blk} type="button" className={styles.rankRow} aria-pressed={selected === r.blk}
        onClick={() => setSelected(selected === r.blk ? null : r.blk)}>
        <span>{start + i + 1}</span><b>{r.name}</b><span>{UTYPE[r.utype].label}</span><span>{nf(r.area_ha, 1)} га</span>
        <span className="scoreTag" style={{ background: grade.color, color: grade.ink }} title={scoreLabel(s)}>{nf(s)}</span>
      </button>;
    })}
    {pages > 1 && <div className={styles.pager}>
      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>← Өмнөх</button>
      <select value={page} aria-label="Эрэмбийн хуудас" onChange={e => setPage(+e.target.value)}>
        {Array.from({ length: pages }, (_, i) => <option key={i} value={i}>
          {i * PAGE_SIZE + 1}–{Math.min((i + 1) * PAGE_SIZE, ranked.length)} / {ranked.length}
        </option>)}
      </select>
      <button type="button" disabled={page === pages - 1} onClick={() => setPage(page + 1)}>Дараах →</button>
    </div>}
  </Section>;
}

export default function Current() {
  const { data, rows, visibleRows, filters, toggleFilter, overall, inds, dn, metric, setMetric, selected, setSelected, pubOnly, go } = useApp();
  const [, setSuit] = useSuitState();
  const [by, setBy] = useCurrentBy();
  const tab = (metric === "score" ? "score" : metric.startsWith("cat:") ? metric.slice(4) : inds.find((i) => i.id === metric)?.cat ?? "score") as "score" | Cat;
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
  const differences = checks.filter(c => !c.ind.ref && c.ok !== true &&
    (!c.grouped.length || c.grouped.includes(false) || c.grouped.length < scope.length));
  const score = weightedScore(scope, r => metricScore(r, metric));
  const measuredHa = scope.reduce((sum, r) => sum + (metricScore(r, metric) != null ? r.area_ha : 0), 0);
  const levels = CURRENT_LEVELS.map((L, i) => ({ key: L.label, label: L.label, color: L.color,
    value: scope.reduce((s, r) => levelOf(metricScore(r, metric)) === i ? s + r.area_ha : s, 0) }));
  return (
    <>
      {byTabs}
      <Section title={title} right={tab === "hazard" && <span className="chip warn" {...tip(data.meta.terrain.source)}>{data.meta.terrain.hasDsm ? "DSM" : "Түр DEM 30 м"}</span>}>
        <BaselineScope scope={scope} />
        <ScoreGauge score={score} colorOf={s => currentGrade(s).color} onPick={key => setMetric(key === "cat:" + tab ? "score" : key)} groups={CATS.map((c) => ({
          key: "cat:" + c.key, label: c.short, value: weightedScore(scope, (r) => r.sc.cats[c.key]), active: tab === c.key,
        }))} />
        <details>
          <summary>Үнэлгээний түвшнээр</summary>
          <Stack segs={levels} fmt={(v) => `${nf(v, 1)} га`} picked={filters.levels} onPick={(key) => toggleFilter("levels", key)} />
          {measuredHa < base.area - .001 && <div className="muted">Үнэлээгүй · {nf(base.area - measuredHa, 2)} га</div>}
        </details>
      </Section>
      {tab === "logistic" && scope.length > 0 && <BaselineTraffic households={base.samplePop / P.pop.hhSize} />}
      <div className={styles.reports}>
        {!scope.length ? <p className="muted" role="status">Шүүлтэд тохирох хэсэг алга.</p> : <>
          <Section title={unit ? `${unit.name} · Үзүүлэлт ба норм` : "Үзүүлэлт ба норм"} right={assessed.length > 0 && (
            <span className={styles.count}><b>{assessed.filter(c => c.ok).length} / {assessed.length}</b> хангасан</span>
          )}>
            <table className={`tbl ${styles.metrics}`}>
              <thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Норм</th><th className="r">Төлөв</th></tr></thead>
              {CATS.map(cat => {
                const group = checks.filter(c => c.ind.cat === cat.key);
                if (!group.length) return null;
                return <tbody key={cat.key}>
                  {tab === "score" && <tr className={styles.category}><th scope="rowgroup" colSpan={4}>{cat.short}</th></tr>}
                  {group.map(({ ind, eff, v, ok, grouped }) => {
                    const meta = IND[ind.id];
                    const passed = grouped.filter(Boolean).length;
                    const toggle = () => setMetric(ind.ref || metric === ind.id ? "cat:" + ind.cat : ind.id);
                    return <tr key={ind.id} className={metric === ind.id ? "on" : ""} onClick={toggle} tabIndex={0}
                      onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}
                      {...tip(<><b>{meta.name}</b><br />{meta.norm}{!ind.ref && <><br />Жин · {ind.weight}</>}
                        {grouped.length > 0 && <><br />{grouped.length} хэсгээс {passed} нь хангасан</>}
                        {meta.flag && <><br /><Flag f={meta.flag} /></>}</>)}>
                      <td>{meta.short}{meta.flag && <span className={styles.flag} aria-label={meta.flag} role="img">{meta.flag === "ШАЛГАХ" ? "?" : "≈"}</span>}</td>
                      <td className="r val"><b>{nf(v, ind.radius ? 1 : ind.decimals)}</b>{v != null && meta.unit && <small>{meta.unit}</small>}</td>
                      <td className="r norm">{grouped.length ? "Төрлөөр" : ind.ref || !eff ? "—" : normText(eff, meta.unit)}</td>
                      <td className="r">{ind.ref ? <span className="muted">Лавлах</span> : grouped.length
                        ? <span className={styles.ratio} aria-label={`${grouped.length} хэсгээс ${passed} нь хангасан`}>{passed}/{grouped.length}</span>
                        : <Pass ok={ok} />}</td>
                    </tr>;
                  })}
                </tbody>;
              })}
            </table>
            <div className={styles.key}>
              {checks.some(c => IND[c.ind.id].flag === "ШАЛГАХ") && <span><i className={styles.flag}>?</i> Шалгах</span>}
              {checks.some(c => IND[c.ind.id].flag === "ТААМАГЛАЛ") && <span><i className={styles.flag}>≈</i> Таамаглал</span>}
              {checks.some(c => c.grouped.length > 0) && <span>Хангасан / шалгасан хэсэг</span>}
            </div>
            <div className={styles.folds}>
              <details><summary>Нормоос зөрсөн хэмжээ</summary>
                <dl className={styles.differences}>
                  {differences.length === 0 && <div><dt>Үнэлсэн үзүүлэлт</dt><dd>Бүгд хангасан</dd></div>}
                  {differences.map(({ ind, eff, v, grouped }) => <div key={ind.id}>
                    <dt>{IND[ind.id].short}</dt>
                    <dd>{grouped.length ? <>
                      {grouped.filter(x => !x).length} хэсэгт хэтэрсэн
                      {grouped.length < scope.length && <> · {scope.length - grouped.length} үнэлээгүй</>}
                    </> : v == null ? "Өгөгдөл дутуу" : !eff ? "Норм хамаарахгүй" : difference(v, eff)}</dd>
                  </div>)}
                </dl>
              </details>
              {(tab === "urban" || tab === "score") && <UrbanBasis base={base} full={full} unit={unit} />}
              {sel && <details>
                <summary>{sel.name} · Онооны задаргаа</summary>
                <div>
                  <div className={styles.selected}>
                    <b>{UTYPE[sel.utype].label}</b>
                    <button className="link" type="button" onClick={() => setSelected(null)}>Сонголт цуцлах</button>
                  </div>
                  <div className="muted">{nf(sel.area_ha, 2)} га · {nf(sel.hh)} өрх · {nf(sel.pop)} хүн · {nf(sel.sc.score)} оноо</div>
                  <dl className={styles.scores}>
                    {inds.filter(i => !i.ref).map(({ id }) => {
                      const value = sel.sc.parts[id], grade = currentGrade(value);
                      return <div key={id}>
                        <dt>{IND[id].short}</dt>
                        <dd className="scoreTag" style={{ background: grade.color, color: grade.ink }}>{nf(value)}</dd>
                      </div>;
                    })}
                  </dl>
                </div>
              </details>}
            </div>
          </Section>
          {access.length > 0 && <WalkingAccess access={access} pop={base.samplePop} social={tab === "social" || tab === "score" ? base.social : null} />}
          {tab === "hazard" && (
            <Section title="Бүх төсөл · налуугийн ангилал">
              <Stack fmt={(v) => `${nf(v, 1)}%`} segs={data.meta.terrain.slopeShare.map((v, i) => ({ key: String(i), value: v, label: `${data.meta.terrain.slopeBreaks[i]}${i < 4 ? "–" + data.meta.terrain.slopeBreaks[i + 1] : "+"}%`, color: ["#2e7d32", "#8bc34a", "#fdd835", "#f57c00", "#b71c1c"][i] }))} />
              <ul className="notes"><li>Өндөр {nf(data.meta.terrain.elevMin)}–{nf(data.meta.terrain.elevMax)} м · дундаж налуу {nf(data.meta.terrain.slopeMean, 1)}%</li>
                <li>Үерийн замын зурвас {nf(data.meta.terrain.floodAreaHa, 1)} га · эгц налуу (≥{P.hazard.steepPct}%) {nf(data.meta.terrain.steepAreaHa, 1)} га</li></ul>
            </Section>)}
          <SectionRanking key={metric + ":" + visibleRows.map(r => r.blk).join(",")} />
        </>}
        <details className={styles.related}>
          <summary>Холбоотой хэсгүүд</summary>
          <Links items={[{ label: "Гэр, барилгын тохиромж · 5 түвшин", go: () => {
            setSuit({ tab: "result", shown: "final" });
            go("suit");
            // Reapply the selected geography after changing panels. Rating levels differ between maps.
            for (const group of ["types", "homes"] as const) {
              for (const value of filters[group]) toggleFilter(group, value);
            }
            if (selected != null) setSelected(selected);
          } }, { label: "Замын хөдөлгөөний симуляци", go: () => go("prep", "benefit", "traffic") }, { label: "Дахин төлөвлөлтийн үр өгөөж", go: () => go("prep", "benefit", "homes") }]} />
        </details>
      </div>
    </>
  );
}
