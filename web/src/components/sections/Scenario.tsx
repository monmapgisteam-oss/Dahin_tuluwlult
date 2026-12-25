"use client";
// 05 · Нэг төлөвлөгөө, таван загвар: сонгох, гол тоо, харьцуулалт, зардал. Тэнцэл, норм, гудамжны хүснэгт энд гарахгүй.
import { useMemo } from "react";
import { useApp } from "@/lib/store";
import { relocCost, scenFin, scenQty, type ScenOpt } from "@/lib/model";
import { planReloc } from "@/lib/clearance";
import { mnt, nf } from "@/lib/format";
import { PLAN_IDS, PLAN_NAMES, type PlanId } from "@/lib/plans";
import ScenarioControls from "./ScenarioControls";

export default function Scenario() {
  const { data, rows, cost, scen, setScen } = useApp();
  const cases = useMemo(() => {
    if (!data) return null;
    const rel = planReloc(scen.site, rows, data.inventory.assets), rc = relocCost(rel, cost);
    const calc = (id: PlanId) => {
      const o: ScenOpt = { ...scen, id }, q = scenQty(data.feats, data.streets, rows, o, cost);
      return { q, f: scenFin(q, rc, o, cost), rel };
    };
    return Object.fromEntries(PLAN_IDS.map(id => [id, calc(id)])) as Record<PlanId, ReturnType<typeof calc>>;
  }, [data, rows, cost, scen]);
  if (!cases) return null;
  const { q, f, rel } = cases[scen.id];
  return <>
    <ScenarioControls q={q} />
    <details>
      <summary>Таван загварыг харьцуулах</summary>
      <table className="tbl pick">
        <thead><tr><th>Загвар</th><th className="r">Айл</th><th className="r">Ногоон, га</th><th className="r">Зардал</th></tr></thead>
        <tbody>{PLAN_IDS.map(id => <tr key={id} className={scen.id === id ? "on" : ""} onClick={() => setScen({ ...scen, id })}>
          <td><button type="button" className="link" aria-pressed={scen.id === id}>{PLAN_NAMES[id]}</button></td>
          <td className="r num">{nf(cases[id].q.hh)}</td>
          <td className="r num">{nf(cases[id].q.greenM2 / 1e4, 0)}</td><td className="r num">{mnt(cases[id].f.total * cost.rate)}</td>
        </tr>)}</tbody>
      </table>
    </details>
    <details>
      <summary>Зардал, нүүлгэн шилжүүлэлт</summary>
      <table className="tbl"><tbody>
        <tr><td>Нийт зардал</td><td className="r num">{mnt(f.total * cost.rate)}</td></tr>
        <tr><td>Борлуулалтын орлого</td><td className="r num">{mnt(f.revenue * cost.rate)}</td></tr>
        <tr><td>Нүүлгэн шилжүүлэх өрх</td><td className="r num">{nf(rel.hh)}</td></tr>
        <tr className="tot"><td>Цэвэр нэмэгдэх айл</td><td className="r num">{nf(q.hh - rel.hh)}</td></tr>
      </tbody></table>
    </details>
  </>;
}
