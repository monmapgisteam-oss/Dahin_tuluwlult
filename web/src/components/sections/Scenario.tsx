"use client";
import { useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { GROUP, ITEM, type Group } from "@/lib/cost";
import { relocCost, relocQty, scenFin, scenQty, type ScenOpt } from "@/lib/model";
import { mnt, nf, usdM } from "@/lib/format";
import { Flag, Kpi, Pass, Section, Stack, Links } from "../ui";
import { PLAN_IDS, PLAN_OPTIONS, PLAN_NAMES, type PlanId } from "@/lib/plans";
import PlanCompare from "./PlanCompare";
import ScenarioControls from "./ScenarioControls";

export default function Scenario() {
  const { data, rows, visibleRows, selected, cost, scen, dn, go } = useApp();
  const [comparison, setComparison] = useState<PlanId>("super");
  const other = comparison !== scen.id ? comparison : scen.id === "soft" ? "super" : "soft";
  const cases = useMemo(() => {
    if (!data) return null;
    const rel = relocQty(rows, scen.maxPhase), rc = relocCost(rel, cost);
    const calc = (id: PlanId) => {
      const o: ScenOpt = { ...scen, id };
      const q = scenQty(data.feats, data.streets, rows, o, cost);
      return { q, f: scenFin(q, rc, o, cost), rel, rc };
    };
    return Object.fromEntries(PLAN_IDS.map(id => [id, calc(id)])) as Record<PlanId, ReturnType<typeof calc>>;
  }, [data, rows, cost, scen]);
  if (!data || !cases) return null;
  const { q, f, rel, rc } = cases[scen.id];
  const scope = selected == null ? visibleRows : visibleRows.filter(r => r.blk === selected);
  const filtered = scope !== rows;
  const blocks = new Set(scope.map((r) => r.blk));
  // Хэсэгт хамаарах үзүүлэлтийг шүүнэ. Хамтын дэд бүтэц, өртөг, норм нь хувилбарын нийт хэмжээнд байна.
  const shown = filtered ? scenQty(data.feats.filter((f) => blocks.has(f.blk)), [], scope, scen, cost) : q;
  const norm = dn.apt;
  const checks: [string, string, string, boolean][] = [
    ["FAR", nf(q.far, 2), `≤ ${norm.far}`, q.far <= norm.far],
    ["BCR", `${nf(q.bcr, 1)}%`, `≤ ${norm.bcr}%`, q.bcr <= norm.bcr],
    ["Нягтшил", `${nf(q.density)} хүн/га`, "300–450", Math.round(q.density) >= 300 && Math.round(q.density) <= 450],
    ["Ногоон", `${nf(q.greenPp, 1)} м²/хүн`, "≥ 6", q.greenPp >= 6],
    ["Цэцэрлэгийн суудал", nf(q.kinderSeats), `≥ ${nf(q.kinderNeed)}`, q.kinderSeats >= q.kinderNeed],
    ["Сургуулийн суудал", nf(q.schoolSeats), `≥ ${nf(q.schoolNeed)}`, q.schoolSeats >= q.schoolNeed],
  ];
  const cmp: [string, (x: NonNullable<typeof cases>[PlanId]) => string][] = [
    ["Шинэ сууц", (x) => nf(x.q.hh)], ["Нүүх өрхийг хасаад", (x) => nf(x.q.hh - x.rel.hh)], ["Бүсийн хүн ам", (x) => nf(x.q.pop + x.q.keepPop)], ["Дээд давхар", (x) => nf(x.q.maxFloors)], ["FAR", (x) => nf(x.q.far, 2)], ["BCR, %", (x) => nf(x.q.bcr, 1)],
    ["Нягтшил, хүн/га", (x) => nf(x.q.density)], ["Ногоон, м²/хүн", (x) => nf(x.q.greenPp, 1)], ["Гудамж, км", (x) => nf(x.q.streetKm, 1)],
    ["Сургуулийн суудал", (x) => nf(x.q.schoolSeats)], ["Цэцэрлэгийн суудал", (x) => nf(x.q.kinderSeats)], ["Зогсоол", (x) => nf(x.q.stalls)],
    ["Тэгшилгээ, м³", (x) => x.q.gradedLots ? nf(x.q.cutM3 + x.q.fillM3) : "—"],
    ["Нийт зардал", (x) => usdM(x.f.total)], ["– үүнээс нийтийн", (x) => usdM(x.f.pub)], ["Орлого", (x) => usdM(x.f.revenue)], ["Зөрүү (нийт)", (x) => usdM(x.f.net)], ["Зөрүү (хөрөнгө оруулагч)", (x) => usdM(x.f.netDev)], ["Зардал, $/м²", (x) => nf(x.f.perM2)],
  ];
  return (
    <>
      <ScenarioControls q={shown} />
      {filtered && <strong>{selected != null ? scope[0]?.name : "Шүүсэн хэсгүүд"} · Төлөвлөлт</strong>}
      {filtered && <strong>Хувилбарын нийт дүн</strong>}
      <PlanCompare cases={cases} />
      <Section title="Төлөвлөлтийн шалгуур" right={<Flag f="ШАЛГАХ" />}>
        <table className="tbl"><tbody>{checks.map(([l, v, n, ok]) => <tr key={l}><td>{l}</td><td className="r num">{v}</td><td className="r num dim">{n}</td><td className="r"><Pass ok={ok} /></td></tr>)}</tbody></table>
      </Section>
      <Section title="Газар ашиглалт (га)"><Stack fmt={(v) => nf(v, 1)} segs={[
        { key: "b", label: "Шинэ, үлдэх суурь", value: (q.fp + q.keepFp) / 1e4, color: "#e9dcc3" }, { key: "g", label: "Ногоон байгууламж", value: (q.greenM2 - (q.green.corridor ?? 0)) / 1e4, color: "#2e9e5b" },
        { key: "c", label: "Үерийн ногоон коридор", value: (q.green.corridor ?? 0) / 1e4, color: "#4aa3d8" }, { key: "s", label: "Гудамж, зогсоол, бусад", value: Math.max(0, q.zoneHa - (q.fp + q.keepFp + q.greenM2) / 1e4), color: "#64748b" }]} /></Section>
      <Section title="Газар шорооны ажил" right={<span className="muted">DTM · {nf(q.gradedLots)}/{nf(q.lots)} блок</span>}>
        <div className="kpis two">
          <Kpi label="Ухалт" value={q.gradedLots ? nf(q.cutM3) : "—"} unit="м³" />
          <Kpi label="Дүүргэлт" value={q.gradedLots ? nf(q.fillM3) : "—"} unit="м³" />
        </div>
      </Section>
      <Section title="Зардлын тооцоо" right={<Flag f="ТААМАГЛАЛ" />}>
        <div className="kpis two">
          <Kpi label="Нийт зардал" value={mnt(f.total * cost.rate)} sub={`${usdM(f.total)} · ${nf(f.perM2)} $/м²`} />
          <Kpi label="Орлого − зардал" value={mnt(f.net * cost.rate)} tone={f.net >= 0 ? "good" : "bad"} sub={`орлого ${usdM(f.revenue)}`} />
          <Kpi label="Нийтийн хөрөнгө оруулалт" value={mnt(f.pub * cost.rate)} />
          <Kpi label="Хөрөнгө оруулагчийн зөрүү" value={mnt(f.netDev * cost.rate)} tone={f.netDev >= 0 ? "good" : "bad"} sub={`зардал ${usdM(f.dev)}`} />
        </div>
        <Stack wide fmt={usdM} segs={(Object.keys(GROUP) as Group[]).map((g) => ({ key: g, label: GROUP[g].label, color: GROUP[g].color, value: f.byGroup[g] }))} />
        <details><summary>Зардлын задаргаа</summary>
          <table className="tbl"><thead><tr><th>Зүйл</th><th className="r">Тоо хэмжээ</th><th className="r">Сая ₮</th></tr></thead><tbody>
            {f.lines.map((l) => <tr key={l.k}><td>{ITEM[l.k].label}</td><td className="r num">{nf(l.qty, l.qty < 100 ? 1 : 0)} <span className="dim">{ITEM[l.k].unit}</span></td><td className="r num">{nf((l.usd * cost.rate) / 1e6)}</td></tr>)}
            <tr><td colSpan={2}>Нүүлгэлтийн зохион байгуулалт {cost.admin}%</td><td className="r num">{nf(rc.admin * cost.rate / 1e6)}</td></tr>
            <tr><td colSpan={2}>Гэнэтийн {cost.cont}% + зураг төсөл {cost.soft}%</td><td className="r num">{nf(((f.cont + f.soft) * cost.rate) / 1e6)}</td></tr>
            <tr className="tot"><td colSpan={2}>Нийт</td><td className="r num">{nf((f.total * cost.rate) / 1e6)}</td></tr></tbody></table>
        </details>
      </Section>
      <Section title="Хоёр загварын дэлгэрэнгүй">
        <label className="row"><span className="kpiLabel">Харьцуулах загвар</span>
          <select value={other} onChange={e => setComparison(e.target.value as PlanId)}>
            {PLAN_OPTIONS.filter(({ k }) => k !== scen.id).map(({ k, label }) => <option key={k} value={k}>{label}</option>)}
          </select>
        </label>
        <table className="tbl"><thead><tr><th /><th className="r hl">{PLAN_NAMES[scen.id]}</th><th className="r">{PLAN_NAMES[other]}</th></tr></thead>
          <tbody>{cmp.map(([l, fn]) => <tr key={l}><td>{l}</td><td className="r num">{fn(cases[scen.id])}</td><td className="r num">{fn(cases[other])}</td></tr>)}</tbody></table>
      </Section>
      <Links items={[{ label: "Үр өгөөж газрын зурагт", go: () => go("prep", "benefit", "homes") }, { label: "Замын хөдөлгөөн", go: () => go("prep", "benefit", "traffic") }, { label: "Тохиромжтой байршил", go: () => go("prep", "site") }]} />
    </>
  );
}
