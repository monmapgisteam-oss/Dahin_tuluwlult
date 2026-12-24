"use client";
import { useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { P } from "@/lib/config";
import { GROUP, ITEM, type Group } from "@/lib/cost";
import { inScope, relocCost, scenFin, scenQty, type ScenOpt } from "@/lib/model";
import { planReloc } from "@/lib/clearance";
import { PLAN_LAND } from "@/lib/planLand";
import { mnt, nf, usdM } from "@/lib/format";
import { Flag, Kpi, Pass, Section, Stack } from "../ui";
import { PLAN_IDS, PLAN_OPTIONS, PLAN_NAMES, type PlanId } from "@/lib/plans";
import PlanCompare from "./PlanCompare";
import ScenarioControls from "./ScenarioControls";
import DistrictPanel from "./DistrictPanel";
import ds from "./DistrictPanel.module.css";
import { openPlan, setDistricts, useDistricts } from "@/lib/districtStore";

export default function Scenario() {
  const { data, rows, visibleRows, selected, cost, scen, dn } = useApp();
  const districts = useDistricts();
  const [comparison, setComparison] = useState<PlanId>("super");
  const other = comparison !== scen.id ? comparison : scen.id === "soft" ? "super" : "soft";
  const cases = useMemo(() => {
    if (!data) return null;
    const rel = planReloc(scen.site, rows, data.inventory.assets), rc = relocCost(rel, cost);
    const calc = (id: PlanId) => {
      const o: ScenOpt = { ...scen, id };
      const q = scenQty(data.feats, data.streets, rows, o, cost);
      return { q, f: scenFin(q, rc, o, cost), rel, rc };
    };
    return Object.fromEntries(PLAN_IDS.map(id => [id, calc(id)])) as Record<PlanId, ReturnType<typeof calc>>;
  }, [data, rows, cost, scen]);
  if (!data || !cases) return null;
  const byZone = districts.open && !!districts.board;
  const modes = districts.board && <div className={ds.modes} role="group" aria-label="Төлөвлөлтийн хэлбэр">
    <button type="button" aria-pressed={!byZone} onClick={() => setDistricts({ open: false, closed: true })}>Нийт төсөл</button>
    <button type="button" aria-pressed={byZone} onClick={() => { if (!byZone) void openPlan(scen.id); }}>Бүсчилсэн төлөвлөлт</button>
  </div>;
  if (byZone) return <>{modes}<DistrictPanel /></>;
  const { q, f, rel, rc } = cases[scen.id];
  const scope = selected == null ? visibleRows : visibleRows.filter(r => r.blk === selected);
  const filtered = scope !== rows;
  const blocks = new Set(scope.map((r) => r.blk));
  // Хэсэгт хамаарах үзүүлэлтийг шүүнэ. Хамтын дэд бүтэц, өртөг, норм нь хувилбарын нийт хэмжээнд байна.
  const shown = filtered ? scenQty(data.feats.filter((f) => blocks.has(f.blk)), [], scope, scen, cost) : q;
  const moving = filtered ? planReloc(scen.site, scope, data.inventory.assets) : rel;
  const L = PLAN_LAND.sites[scen.site];
  // Зам, гудамж: одоогийн зам (хэвээр) ба шинээр төлөвлөсөн гудамж, төрлөөр
  const existingKm = data.streets.reduce((m, s) => m + (inScope(s, scen) && s.cls === "existing" ? s.len : 0), 0) / 1000;
  const km = (...cls: string[]) => cls.reduce((m, k) => m + (q.street[k] ?? 0), 0);
  const roads: [string, number, string][] = [
    ["Шинэ гол гудамж", km("perimeter", "collector"), "блокийн тор, тээврийн"],
    ["Шинэ дотоод гудамж", km("local", "inner"), "блок доторх"],
    ["Холбоос гудамж", km("link"), "одоогийн мухар замыг үргэлжлүүлж холбосон"],
    ["Нэвтрэх гудамж", km("access"), `гудамжнаас хол барилгад хүрэх · мухар ≤ ${P.scenario.land.accessMaxM} м`],
  ];
  const balance: [string, number, string][] = [
    [scen.site === "A" ? "Сул ба чөлөөлж болох газар" : "Нягтлах газрыг нэмсэн талбай", L.cleared, "Бэлтгэл → Талбай сонгох"],
    ["− Одоогийн зам, гудамж", L.roads, "хэвээр үлдэнэ"],
    ["− Хадгалах хорооллын хашаа, зай", L.other, "хэвээр үлдэнэ"],
    ["Төлөвлөх талбай", L.plan, "шинэ блок"],
    ["· барилгажих", L.suitable, `≥${P.suit.okMin} оноо, хязгаарлалтгүй`],
    ["· үерийн ногоон зурвас", L.flood, "барилгагүй"],
    ["· хамгаалалтын ногоон", L.protect, "эгц, тохиромж бага"],
  ];
  const norm = dn.apt;
  const checks: [string, string, string, boolean][] = [
    ["FAR", nf(q.far, 2), `≤ ${norm.far}`, q.far <= norm.far],
    ["BCR", `${nf(q.bcr, 1)}%`, `≤ ${norm.bcr}%`, q.bcr <= norm.bcr],
    ["Нягтшил", `${nf(q.density)} хүн/га`, "300–450", Math.round(q.density) >= 300 && Math.round(q.density) <= 450],
    ["Ногоон", `${nf(q.greenPp, 1)} м²/хүн`, "≥ 6", q.greenPp >= 6],
    ["Цэцэрлэгийн суудал", nf(q.kinderSeats), `≥ ${nf(q.kinderNeed)}`, q.kinderSeats >= q.kinderNeed],
    ["Сургуулийн суудал", nf(q.schoolSeats), `≥ ${nf(q.schoolNeed)}`, q.schoolSeats >= q.schoolNeed],
    ["Барилгын суурийн тохиромж", `${nf(q.suit, 1)} оноо`, `≥ ${P.suit.okMin}`, q.suit >= P.suit.okMin],
  ];
  const cmp: [string, (x: NonNullable<typeof cases>[PlanId]) => string][] = [
    ["Шинэ сууц", (x) => nf(x.q.hh)], ["Нүүх өрхийг хасаад", (x) => nf(x.q.hh - x.rel.hh)], ["Шинэ хүн ам", (x) => nf(x.q.pop)], ["Дээд давхар", (x) => nf(x.q.maxFloors)], ["FAR", (x) => nf(x.q.far, 2)], ["BCR, %", (x) => nf(x.q.bcr, 1)],
    ["Нягтшил, хүн/га", (x) => nf(x.q.density)], ["Ногоон, м²/хүн", (x) => nf(x.q.greenPp, 1)], ["Гудамж, км", (x) => nf(x.q.streetKm, 1)],
    ["Сургуулийн суудал", (x) => nf(x.q.schoolSeats)], ["Цэцэрлэгийн суудал", (x) => nf(x.q.kinderSeats)], ["Зогсоол", (x) => nf(x.q.stalls)],
    ["Тэгшилгээ, м³", (x) => x.q.gradedLots ? nf(x.q.cutM3 + x.q.fillM3) : "—"],
    ["Нийт зардал", (x) => usdM(x.f.total)], ["– үүнээс нийтийн", (x) => usdM(x.f.pub)], ["Орлого", (x) => usdM(x.f.revenue)], ["Зөрүү (нийт)", (x) => usdM(x.f.net)], ["Зөрүү (хөрөнгө оруулагч)", (x) => usdM(x.f.netDev)], ["Зардал, $/м²", (x) => nf(x.f.perM2)],
  ];
  return (
    <>
      {modes}
      <ScenarioControls q={shown} moving={moving.hh} scope={filtered ? scope[0] && selected != null ? scope[0].name : `Шүүсэн хэсэг · ${scope.length}` : "Нийт төсөл"} />
      <details>
        <summary>Нүүлгэлт ба барилгажих талбай</summary>
        <div className="kpis two">
          <Kpi label="Нүүх өрх" value={nf(moving.hh)} sub={`гэр ${nf(moving.gers)} · байшин ${nf(moving.houses)}`} />
          <Kpi label="Барилгажих талбай" value={nf(shown.buildHa, 1)} unit="га" />
        </div>
      </details>
      {filtered && <strong>Хувилбарын нийт дүн</strong>}
      <PlanCompare cases={cases} />
      <details>
        <summary>Төлөвлөх газрын тэнцэл · нийт төсөл</summary>
        <table className="tbl"><thead><tr><th>Газар</th><th className="r">га</th><th className="r">Тайлбар</th></tr></thead>
          <tbody>{balance.map(([label, ha, note]) => <tr key={label} className={label === "Төлөвлөх талбай" ? "tot" : ""}><td>{label}</td><td className="r num">{nf(ha, 2)}</td><td className="r dim">{note}</td></tr>)}</tbody>
        </table>
        <div className="muted">Одоогийн зам бүгд хэвээр. Шинэ гудамж одоогийн замаас салаална. Барилга зөвхөн «Тохиромж»-ийн ≥{P.suit.okMin} оноотой, хязгаарлалтгүй газарт. FAR, BCR, нягтралыг барилгажих талбайд тооцов.</div>
      </details>
      <Section title="Зам, гудамж" right={<span className="muted">нийт төсөл · км</span>}>
        <table className="tbl"><tbody>
          <tr><td>Одоогийн зам</td><td className="r num">{nf(existingKm, 1)}</td><td className="r dim">бүгд хэвээр</td></tr>
          {roads.filter(([, v]) => v > 0).map(([label, v, note]) => <tr key={label}><td>{label}</td><td className="r num">{nf(v, 2)}</td><td className="r dim">{note}</td></tr>)}
          <tr className="tot"><td>Шинээр төлөвлөсөн</td><td className="r num">{nf(q.streetKm, 1)}</td><td className="r dim">одоогийн замаас салаалсан</td></tr>
        </tbody></table>
        <div className="muted">Барилга бүр одоогийн зам эсвэл шинэ гудамжнаас {P.scenario.land.farBuildM} м-ээс холгүй. Зурагт «Харагдац → Гудамж»-аар одоогийн ба шинэ гудамжийг ялгаж харна.</div>
      </Section>
      <Section title="Төлөвлөлтийн шалгуур" right={<Flag f="ШАЛГАХ" />}>
        <table className="tbl"><thead><tr><th>Үзүүлэлт</th><th className="r">Төлөвлөсөн</th><th className="r">Норм</th><th className="r">Төлөв</th></tr></thead><tbody>{checks.map(([l, v, n, ok]) => <tr key={l}><td>{l}</td><td className="r num">{v}</td><td className="r num dim">{n}</td><td className="r"><Pass ok={ok} /></td></tr>)}</tbody></table>
      </Section>
      <Section title="Газар ашиглалт (га)"><Stack fmt={(v) => nf(v, 1)} segs={[
        { key: "b", label: "Шинэ барилгын суурь", value: q.fp / 1e4, color: "#e9dcc3" }, { key: "g", label: "Ногоон байгууламж", value: (q.greenM2 - (q.green.corridor ?? 0)) / 1e4, color: "#2e9e5b" },
        { key: "c", label: "Үерийн ногоон коридор", value: (q.green.corridor ?? 0) / 1e4, color: "#4aa3d8" }, { key: "s", label: "Гудамж, зогсоол, бусад", value: Math.max(0, q.zoneHa - (q.fp + q.greenM2) / 1e4), color: "#64748b" }]} /></Section>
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
    </>
  );
}
