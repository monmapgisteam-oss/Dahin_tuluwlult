"use client";
import { useState, type CSSProperties, type ReactNode } from "react";
import { useApp, weightedScore, type Row } from "@/lib/store";
import { BLD_GROUP, CATS, HH, IND, UTYPE, P, type BuildingStyle, type Cat, type StructureGroup } from "@/lib/config";
import { countStructures } from "@/lib/screening";
import { normFor, normText, passes, scoreColor, scoreLabel } from "@/lib/score";
import { nf } from "@/lib/format";
import { Donut, HBars, Kpi, Pass, Section, Stack } from "../ui";

const FOLD_ICON = {
  chart: "M4 20v-8M12 20V4M20 20v-12",
  table: "M3 4h18v16H3ZM3 10h18M3 15h18M10 10v10",
  doc: "M5 3h10l4 4v14H5ZM9 9h2m-2 4h6m-6 4h6",
};
function Fold({ icon, title, hint, children }: { icon: keyof typeof FOLD_ICON; title: string; hint?: string; children: ReactNode }) {
  return <details>
    <summary>
      <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={FOLD_ICON[icon]} /></svg>
      {title}<span>{hint}</span>
    </summary>
    <div>{children}</div>
  </details>;
}

const structureGroups: StructureGroup[] = ["ger", "house", "apt", "service", "aux", "industrial"];
type StructureControl = { style: BuildingStyle; onHighlight: (style: StructureGroup | "all") => void };

export default function Overview({ style, onHighlight }: StructureControl) {
  const { data, visibleRows, selected, households, parcelCounts, filters, toggleFilter, overall, inds, dn, setSection, setMetric } = useApp();
  const [openCat, setOpenCat] = useState<Cat | null>(null);
  if (!data) return null;
  const m = data.meta;
  const selectedRow = visibleRows.find((r) => r.blk === selected);
  const rows = selectedRow ? [selectedRow] : visibleRows;
  const scoped = !!selectedRow || Object.values(filters).some((keys) => keys.length > 0);
  const unit = rows.length === 1 ? rows[0] : null;
  const sum = (get: (r: Row) => number) => rows.reduce((s, r) => s + get(r), 0);
  const unitArea = scoped ? sum((r) => r.area_ha) : m.unitAreaHa;
  const hh = scoped ? sum((r) => r.hh) : m.hh;
  const structures = countStructures(data.inventory.assets, rows);
  const parcels = !scoped ? m.counts.parcels : parcelCounts && sum((r) => parcelCounts.get(r.blk)?.count ?? 0);
  const valid = !scoped ? m.parcelStatus["Хүчинтэй"] : parcelCounts && sum((r) => parcelCounts.get(r.blk)?.valid ?? 0);
  const byType = Object.entries(UTYPE).map(([key, { label, color }]) => ({
    key, label, color, value: sum((r) => r.utype === key ? r.area_ha : 0),
  }));
  const byHome = Object.entries(HH).map(([key, [label, color]]) => ({
    key, label, color, value: scoped ? sum((r) => households.get(r.blk)?.[key] ?? 0) : m.hhByKind[key] ?? 0,
  }));
  const score = scoped ? weightedScore(rows, (r) => r.sc.score) : overall.score;
  const categories = CATS.map((c) => {
    const value = scoped ? weightedScore(rows, (r) => r.sc.cats[c.key]) : overall.cats[c.key];
    return { key: c.key, label: c.short, value, color: scoreColor(value), display: nf(value, 0), active: openCat === c.key };
  });
  const head = ["far", "bcr", "density", "green", "bus", "kinder", "school", "health"];
  const openScore = () => { setMetric("score"); setSection("current"); };
  return (
    <>
      <div className="ovHero">
        <div className="ovArea">
          <span>{unit ? `${unit.name} кварталын талбай` : scoped ? "Шүүсэн кварталуудын талбай" : "Төслийн нийт талбай"}</span>
          <div className="ovHeroNum">{nf(scoped ? unitArea : m.areaHa, unit ? 2 : 1)} <small>га</small></div>
          <span>{nf(rows.length)} квартал{!scoped && " · БЗД 2, 30, 31-р хороо"}</span>
        </div>
        <button type="button" className="ovScore" onClick={openScore} title="Нийцлийн үнэлгээг дэлгэрүүлж харах" style={{ "--c": scoreColor(score) } as CSSProperties}>
          <span>Стандартын нийцэл</span>
          <span className="ovGrade">{score != null && `${nf(score)} / 100 · `}{scoreLabel(score)}</span>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="m6 3 5 5-5 5" /></svg>
          {score != null && <span className="ovMeter" aria-hidden="true"><i style={{ width: `${score}%` }} /></span>}
        </button>
      </div>
      <div className="kpis">
        <Kpi label="Хүн ам" value={nf(unit ? unit.pop : scoped ? hh * P.pop.hhSize : m.pop)} sub="тооцоолсон" />
        <Kpi label="Өрх" value={nf(hh)} />
        <Kpi label="Нэгж талбар" icon="parcel" value={nf(parcels)} sub={`хүчинтэй ${nf(valid)}`} />
        <Kpi label="Барилга" value={nf(scoped ? sum((r) => r.n_bld) : m.counts.buildings)} sub={`гэр ${nf(structures.ger)}`} />
      </div>
      <Section title="Замын зурвасыг хассан талбай" right={<span>{nf(unitArea, unit ? 2 : 1)} га</span>}>
        <Donut segs={byType} picked={filters.types} onPick={(key) => toggleFilter("types", key)}>
          <b>{nf(rows.length)}</b>квартал
        </Donut>
      </Section>
      <Section title="Сууцны төрлөөрх өрхийн тоо" right={<span>{nf(hh)} өрх</span>}>
        <Stack segs={byHome} picked={filters.homes} onPick={(key) => toggleFilter("homes", key)}
          pickHint="Ийм сууцтай өрх бүхий кварталуудыг шүүх" />
        <div className="bldLegend ovStructures" role="group" aria-label="Барилга, гэрийн тоо">
          <div className="bldHead">
            <b>Барилга, гэрийг зурагт тодруулах</b>
            <button type="button" aria-pressed={style === "all"} onClick={() => onHighlight("all")}>Бүгд</button>
          </div>
          {structureGroups.map(key => {
            const active = style === key;
            const label = key === "ger" ? "Гэр" : BLD_GROUP[key];
            return <button key={key} type="button" aria-pressed={active} disabled={!structures[key] && !active}
              title={active ? "Тодруулгыг арилгах" : `${label} · Газрын зурагт тодруулах`}
              onClick={() => onHighlight(active ? "all" : key)}>
              <i className={key === "ger" ? "gerDot" : undefined} />{label}<b>{nf(structures[key])}</b>
            </button>;
          })}
        </div>
      </Section>
      <div className="overviewFolds">
        <Fold icon="chart" title="Стандартын нийцэл" hint={`${CATS.length} бүлэг`}>
          <HBars max={100} onPick={(k) => setOpenCat(openCat === k ? null : k as Cat)} rows={categories} />
          {openCat && (() => {
            // Бүлгийн оноо = доторх үзүүлэлтийн онооны жинтэй дундаж (талбайгаар жигнэсэн)
            const list = inds.filter((i) => i.cat === openCat && !i.ref && i.weight > 0);
            return <div className="catBreak">
              <table className="tbl">
                <thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Норм</th><th className="r">Оноо</th><th className="r">Жин</th></tr></thead>
                <tbody>{list.map((ind) => {
                  const eff = normFor(ind, unit?.utype ?? "apt", dn), v = (unit ?? overall).raw[ind.id];
                  const sc = weightedScore(rows, (r) => r.sc.parts[ind.id] ?? null);
                  return <tr key={ind.id}><td>{IND[ind.id].short}</td>
                    <td className="r num">{nf(v, ind.decimals)} {IND[ind.id].unit}</td>
                    <td className="r num dim">{["far", "bcr"].includes(ind.id) && !unit ? "төрлөөр" : normText(eff, IND[ind.id].unit)}</td>
                    <td className="r num"><b style={{ color: scoreColor(sc) }}>{nf(sc, 0)}</b></td>
                    <td className="r num dim">{ind.weight}</td></tr>;
                })}</tbody>
              </table>
            </div>;
          })()}
        </Fold>
        <Fold icon="table" title={scoped && !unit ? "Төслийн үзүүлэлт ба норм" : "Гол үзүүлэлт ба норм"} hint={`${head.length} үзүүлэлт`}>
          <table className="tbl">
            <thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Норм</th><th className="r">Төлөв</th></tr></thead>
            <tbody>{head.map((id) => {
              const ind = inds.find((i) => i.id === id)!; const eff = normFor(ind, unit?.utype ?? "apt", dn); const v = (unit ?? overall).raw[id];
              return <tr key={id}><td>{IND[id].short}</td><td className="r num">{nf(v, ind.decimals)} {IND[id].unit}</td><td className="r num">{normText(eff, IND[id].unit)}{ind.radius ? ` · ${ind.radius} м` : ""}</td><td className="r"><Pass ok={passes(v, eff)} /></td></tr>;
            })}</tbody>
          </table>
        </Fold>
      </div>
    </>
  );
}
