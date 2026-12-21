"use client";
import { useMemo } from "react";
import { useApp } from "@/lib/store";
import { P } from "@/lib/config";
import { GROUP, ITEM, type Group } from "@/lib/cost";
import { relocCost, relocQty, scenFin, scenQty, type ScenOpt } from "@/lib/model";
import { mnt, nf, usdM } from "@/lib/format";
import { Flag, Kpi, Pass, Section, Stack, Tabs, Links } from "../ui";
import { PhasePick } from "./Prep";

const NAME = { soft: "Soft city", super: "Superblock" } as const;
export default function Scenario() {
  const { data, rows, cost, scen, setScen, dn, go } = useApp();
  const calc = (o: ScenOpt) => { const q = scenQty(data!.feats, data!.streets, rows, o, cost); const rc = relocCost(relocQty(rows, o.maxPhase), cost); return { q, rc, f: scenFin(q, rc, o, cost), rel: relocQty(rows, o.maxPhase) }; };
  const both = useMemo(() => (data ? { soft: calc({ ...scen, id: "soft" }), super: calc({ ...scen, id: "super" }) } : null), [data, rows, cost, scen]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!data || !both) return null;
  const { q, f, rel } = both[scen.id];
  const norm = dn.apt;
  const checks: [string, string, string, boolean][] = [
    ["FAR", nf(q.far, 2), `≤ ${norm.far}`, q.far <= norm.far],
    ["BCR", `${nf(q.bcr, 1)}%`, `≤ ${norm.bcr}%`, q.bcr <= norm.bcr],
    ["Нягтшил", `${nf(q.density)} хүн/га`, "300–450", Math.round(q.density) >= 300 && Math.round(q.density) <= 450],
    ["Ногоон", `${nf(q.greenPp, 1)} м²/хүн`, "≥ 6", q.greenPp >= 6],
    ["Цэцэрлэгийн суудал", nf(q.kinderSeats), `≥ ${nf(q.kinderNeed)}`, q.kinderSeats >= q.kinderNeed],
    ["Сургуулийн суудал", nf(q.schoolSeats), `≥ ${nf(q.schoolNeed)}`, q.schoolSeats >= q.schoolNeed],
  ];
  const cmp: [string, (x: ReturnType<typeof calc>) => string][] = [
    ["Айл", (x) => nf(x.q.hh)], ["Хүн ам", (x) => nf(x.q.pop)], ["Дээд давхар", (x) => nf(x.q.maxFloors)], ["FAR", (x) => nf(x.q.far, 2)], ["BCR, %", (x) => nf(x.q.bcr, 1)],
    ["Нягтшил, хүн/га", (x) => nf(x.q.density)], ["Ногоон, м²/хүн", (x) => nf(x.q.greenPp, 1)], ["Гудамж, км", (x) => nf(x.q.streetKm, 1)],
    ["Нийт зардал", (x) => usdM(x.f.total)], ["– үүнээс нийтийн", (x) => usdM(x.f.pub)], ["Орлого", (x) => usdM(x.f.revenue)], ["Зөрүү (нийт)", (x) => usdM(x.f.net)], ["Зөрүү (хөрөнгө оруулагч)", (x) => usdM(x.f.netDev)], ["Зардал, $/м²", (x) => nf(x.f.perM2)],
  ];
  return (
    <>
      <Tabs value={scen.id} set={(id) => setScen({ ...scen, id })} items={[{ k: "soft", label: "Soft city" }, { k: "super", label: "Superblock" }]} />
      <div className="ctl">
        <div className="row"><span className="kpiLabel">Ээлж</span><PhasePick /></div>
        <div className="row"><span className="kpiLabel">Давхрын тохируулга</span>
          <div className="seg">{[-2, -1, 0, 1, 2, 3].map((d) => <button key={d} className={scen.floorDelta === d ? "on" : ""} onClick={() => setScen({ ...scen, floorDelta: d })}>{d > 0 ? `+${d}` : d}</button>)}</div></div>
        <label className="row chk"><span className="kpiLabel">Сул талбайг оруулах (эзэмшил ШАЛГАХ)</span><input type="checkbox" checked={scen.useVacant} onChange={(e) => setScen({ ...scen, useVacant: e.target.checked })} /></label>
      </div>
      <div className="kpis">
        <Kpi label="Айл" value={nf(q.hh)} sub={`нүүх ${nf(rel.hh)} өрх`} />
        <Kpi label="Хүн ам" value={nf(q.pop)} sub={q.keepPop > 0 ? `+ үлдэх ${nf(q.keepPop)}` : undefined} />
        <Kpi label="Талбай" value={nf(q.zoneHa, 1)} unit="га" />
        <Kpi label="Барилга" value={nf(q.bld)} sub={`≤ ${q.maxFloors} давхар`} />
      </div>
      <Section title="Нормын шалгалт (БНбД 30-01-24)">
        <table className="tbl"><tbody>{checks.map(([l, v, n, ok]) => <tr key={l}><td>{l}</td><td className="r num">{v}</td><td className="r num dim">{n}</td><td className="r"><Pass ok={ok} /></td></tr>)}</tbody></table>
      </Section>
      <Section title="Газар ашиглалт (га)"><Stack fmt={(v) => nf(v, 1)} segs={[
        { key: "b", label: "Барилгын суурь", value: q.fp / 1e4, color: "#e9dcc3" }, { key: "g", label: "Ногоон байгууламж", value: (q.greenM2 - (q.green.corridor ?? 0)) / 1e4, color: "#2e9e5b" },
        { key: "c", label: "Үерийн ногоон коридор", value: (q.green.corridor ?? 0) / 1e4, color: "#4aa3d8" }, { key: "s", label: "Гудамж, зогсоол, бусад", value: Math.max(0, q.zoneHa - (q.fp + q.greenM2) / 1e4), color: "#64748b" }]} /></Section>
      <Section title="Зардлын тооцоо" right={<Flag f="ТААМАГЛАЛ" />}>
        <div className="kpis two">
          <Kpi label="Нийт зардал" value={mnt(f.total * cost.rate)} sub={`${usdM(f.total)} · ${nf(f.perM2)} $/м²`} />
          <Kpi label="Орлого − зардал" value={mnt(f.net * cost.rate)} tone={f.net >= 0 ? "good" : "bad"} sub={`орлого ${usdM(f.revenue)}`} />
          <Kpi label="Нийтийн хөрөнгө оруулалт" value={mnt(f.pub * cost.rate)} sub="сургууль, цэцэрлэг, зам, шугам, ногоон" />
          <Kpi label="Хөрөнгө оруулагчийн зөрүү" value={mnt(f.netDev * cost.rate)} tone={f.netDev >= 0 ? "good" : "bad"} sub={`зардал ${usdM(f.dev)}`} />
        </div>
        <Stack wide fmt={usdM} segs={(Object.keys(GROUP) as Group[]).map((g) => ({ key: g, label: GROUP[g].label, color: GROUP[g].color, value: f.byGroup[g] }))} />
        <details><summary>Мөр бүрээр</summary>
          <table className="tbl"><thead><tr><th>Зүйл</th><th className="r">Тоо хэмжээ</th><th className="r">Сая ₮</th></tr></thead><tbody>
            {f.lines.map((l) => <tr key={l.k}><td>{ITEM[l.k].label}</td><td className="r num">{nf(l.qty, l.qty < 100 ? 1 : 0)} <span className="dim">{ITEM[l.k].unit}</span></td><td className="r num">{nf((l.usd * cost.rate) / 1e6)}</td></tr>)}
            <tr><td colSpan={2}>Гэнэтийн {cost.cont}% + зураг төсөл {cost.soft}%</td><td className="r num">{nf(((f.cont + f.soft) * cost.rate) / 1e6)}</td></tr>
            <tr className="tot"><td colSpan={2}>Нийт</td><td className="r num">{nf((f.total * cost.rate) / 1e6)}</td></tr></tbody></table>
        </details>
        <ul className="notes"><li>Борлуулах орон сууц {nf(f.sellRes)} м² × ${nf(cost.priceRes)} · солих байр {nf(both[scen.id].rc.inKindM2)} м² хасагдсан</li></ul>
      </Section>
      <Section title="Хувилбарын харьцуулалт">
        <table className="tbl"><thead><tr><th /><th className={`r ${scen.id === "soft" ? "hl" : ""}`}>{NAME.soft}</th><th className={`r ${scen.id === "super" ? "hl" : ""}`}>{NAME.super}</th></tr></thead>
          <tbody>{cmp.map(([l, fn]) => <tr key={l}><td>{l}</td><td className="r num">{fn(both.soft)}</td><td className="r num">{fn(both.super)}</td></tr>)}</tbody></table>
        <ul className="notes"><li>Айлын хэмжээ {P.scenario.unitM2} м² (нийт талбайгаас ашигтай {P.pop.aptNetRatio * 100}%) · өрх × {P.pop.hhSize}</li></ul>
      </Section>
      <Links items={[{ label: "Үр өгөөж газрын зурагт", go: () => go("prep", "benefit", "homes") }, { label: "Замын хөдөлгөөн", go: () => go("prep", "benefit", "traffic") }, { label: "Ээлж, тохиромжтой байршил", go: () => go("prep", "site") }]} />
    </>
  );
}
