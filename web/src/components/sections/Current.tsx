"use client";
import { useMemo } from "react";
import { useApp, metricScore } from "@/lib/store";
import { CATS, IND, SCORE_LEVELS, UTYPE, P, type Cat } from "@/lib/config";
import { levelOf, normFor, normText, passes, scoreColor, scoreInk, scoreInd, scoreLabel } from "@/lib/score";
import { nf } from "@/lib/format";
import { Flag, Hero, Pass, ScoreChip, Section, Stack, Tabs, tip, Links } from "../ui";

export default function Current() {
  const { data, rows, overall, inds, setInds, dn, metric, setMetric, selected, setSelected, pubOnly, setPubOnly, go } = useApp();
  const tab = (metric === "score" ? "score" : metric.startsWith("cat:") ? metric.slice(4) : inds.find((i) => i.id === metric)?.cat ?? "score") as "score" | Cat;
  const list = useMemo(() => [...rows].map((r) => ({ r, s: metricScore(r, metric) })).sort((a, b) => (a.s ?? 999) - (b.s ?? 999)), [rows, metric]);
  if (!data) return null;
  const sel = rows.find((r) => r.blk === selected);
  const shown = tab === "score" ? inds.filter((i) => !i.ref) : inds.filter((i) => i.cat === tab);
  const title = metric === "score" ? "Нийт оноо" : metric.startsWith("cat:") ? CATS.find((c) => c.key === tab)!.label : IND[metric].name;
  const levels = SCORE_LEVELS.map((L, i) => ({ key: L.label, label: L.label, color: L.color, value: list.filter((x) => levelOf(x.s) === i).reduce((s, x) => s + x.r.area_ha, 0) }));
  const setRadius = (id: string, radius: number) => setInds(inds.map((i) => (i.id === id ? { ...i, radius } : i)));
  return (
    <>
      <Tabs value={tab} set={(k) => setMetric(k === "score" ? "score" : "cat:" + k)} items={[{ k: "score", label: "Нийт" }, ...CATS.map((c) => ({ k: c.key, label: c.short }))]} />
      {(() => { const sc0 = tab === "score" ? overall.score : metric.startsWith("cat:") ? overall.cats[tab as Cat] : scoreInd(overall.raw[metric], normFor(inds.find((i) => i.id === metric)!, "apt", dn)); return (
        <Hero eyebrow={title} value={nf(sc0, 0)} unit="/ 100" chip={<span className="ovChips">{tab === "hazard" && <span className="chip warn" {...tip(data.meta.terrain.source)}>{data.meta.terrain.hasDsm ? "DSM" : "Түр DEM 30 м"}</span>}<ScoreChip score={nf(sc0, 0)} label={scoreLabel(sc0)} color={scoreColor(sc0)} /></span>}>
          <Stack segs={levels} fmt={(v) => `${nf(v, 1)} га`} />
        </Hero>); })()}
      <Section title="Үзүүлэлт">
        <table className="tbl pick">
          <thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Норм</th><th className="r">Жин</th><th /></tr></thead>
          <tbody>{shown.map((ind) => {
            const eff = normFor(ind, "apt", dn), v = overall.raw[ind.id];
            return (
              <tr key={ind.id} className={metric === ind.id ? "on" : ""} onClick={() => setMetric(metric === ind.id ? "cat:" + ind.cat : ind.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && setMetric(ind.id)} {...tip(<><b>{IND[ind.id].name}</b><br />{IND[ind.id].norm}</>)}>
                <td>{IND[ind.id].short} <Flag f={IND[ind.id].flag} /></td>
                <td className="r num">{nf(v, ind.decimals)} {IND[ind.id].unit}</td>
                <td className="r num">{normText(eff, IND[ind.id].unit)}</td>
                <td className="r num">{ind.ref ? "—" : ind.weight}</td>
                <td className="r">{ind.ref ? <span className="pass na">лавлагаа</span> : <Pass ok={passes(v, eff)} />}</td>
              </tr>);
          })}</tbody>
        </table>
        {shown.some((i) => i.radius) && <div className="radii">Радиус {shown.filter((i) => i.radius).map((i) => (
          <label key={i.id}>{IND[i.id].short}<select value={i.radius} onChange={(e) => setRadius(i.id, +e.target.value)}>{P.radii.map((r) => <option key={r} value={r}>{r} м</option>)}</select></label>))}</div>}
        {shown.some((i) => i.id === "school" || i.id === "health") && <label className="row chk" style={{ marginTop: 8 }}><span className="kpiLabel">Зөвхөн төрийн сургууль, өрхийн ЭМТ</span><input type="checkbox" checked={pubOnly} onChange={(e) => setPubOnly(e.target.checked)} /></label>}
      </Section>
      {tab === "hazard" && (
        <Section title="Гадаргын налуугийн ангилал (талбайн %)">
          <Stack fmt={(v) => `${nf(v, 1)}%`} segs={data.meta.terrain.slopeShare.map((v, i) => ({ key: String(i), value: v, label: `${data.meta.terrain.slopeBreaks[i]}${i < 4 ? "–" + data.meta.terrain.slopeBreaks[i + 1] : "+"}%`, color: ["#2e7d32", "#8bc34a", "#fdd835", "#f57c00", "#b71c1c"][i] }))} />
          <ul className="notes"><li>Өндөр {nf(data.meta.terrain.elevMin)}–{nf(data.meta.terrain.elevMax)} м · дундаж налуу {nf(data.meta.terrain.slopeMean, 1)}%</li>
            <li>Үерийн замын зурвас {nf(data.meta.terrain.floodAreaHa, 1)} га · эгц налуу (≥{P.hazard.steepPct}%) {nf(data.meta.terrain.steepAreaHa, 1)} га</li></ul>
        </Section>)}
      {sel && (
        <Section title={`Хэсэг ${sel.name} · ${UTYPE[sel.utype].label}`} right={<button className="link" onClick={() => setSelected(null)}>✕</button>}>
          <div className="kpis three"><div className="kpi"><div className="kpiLabel">Талбай</div><div className="kpiVal">{nf(sel.area_ha, 2)}<span className="kpiUnit">га</span></div></div>
            <div className="kpi"><div className="kpiLabel">Өрх / хүн</div><div className="kpiVal">{nf(sel.hh)}<span className="kpiUnit">/ {nf(sel.pop)}</span></div></div>
            <div className="kpi"><div className="kpiLabel">Оноо</div><div className="kpiVal"><i className="sw" style={{ background: scoreColor(sel.sc.score) }} />{nf(sel.sc.score, 0)}</div></div></div>
          <table className="tbl"><tbody>{inds.filter((i) => !i.ref).map((ind) => {
            const eff = normFor(ind, sel.utype, dn), v = sel.raw[ind.id], s = sel.sc.parts[ind.id];
            return <tr key={ind.id}><td>{IND[ind.id].short}</td><td className="r num">{nf(v, ind.decimals)} {IND[ind.id].unit}</td><td className="r num dim">{normText(eff, IND[ind.id].unit)}</td>
              <td className="r"><span className="scoreTag" style={{ background: scoreColor(s), color: scoreInk(s) }}>{s == null ? "—" : nf(s, 0)}</span></td></tr>;
          })}</tbody></table>
        </Section>)}
      <Section title="Хэсгийн эрэмбэ (муугаас)">
        <div className="rank">{list.slice(0, 40).map(({ r, s }, i) => (
          <button key={r.blk} className={selected === r.blk ? "on" : ""} onClick={() => setSelected(r.blk)}>
            <span className="num dim">{i + 1}</span><span>{r.name}</span><span className="dim">{UTYPE[r.utype].label}</span><span className="num dim">{nf(r.area_ha, 1)} га</span>
            <span className="scoreTag" style={{ background: scoreColor(s), color: scoreInk(s) }} {...tip(scoreLabel(s))}>{s == null ? "—" : nf(s, 0)}</span>
          </button>))}</div>
      </Section>
      <Links items={[{ label: "Тохиромжийн үнэлгээ (DSM)", go: () => go("suit") }, { label: "Замын хөдөлгөөний симуляци", go: () => go("prep", "benefit", "traffic") }, { label: "Дахин төлөвлөлтийн үр өгөөж", go: () => go("prep", "benefit", "homes") }]} />
    </>
  );
}
