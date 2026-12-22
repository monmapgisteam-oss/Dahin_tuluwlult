"use client";

import { nf } from "@/lib/format";
import { LAND_LABELS, type LandBudget, type LandGroup } from "@/lib/landBudget";
import { useApp } from "@/lib/store";
import { OK_MIN, SITE_T, DEFAULT_W, MODEL_IDS } from "@/lib/suit";
import { useSuitState } from "@/lib/suitStore";
import { Section } from "../ui";

export function LandSummary({budget, filter, pick}: {
  budget: LandBudget; filter: LandGroup | null; pick: (n: LandGroup | null) => void;
}) {
  const {screen, scen, setScen, go} = useApp();
  const [{W,T}] = useSuitState();
  const changed = T !== SITE_T || MODEL_IDS.some(m => W[m] !== DEFAULT_W[m]);
  return <Section title="Төлөвлөх боломжтой газар" right={<span className="muted">≥{OK_MIN} оноо · га</span>}>
    <table className="tbl"><thead><tr><th>Газрын ангилал</th><th className="r">Талбай</th><th className="r">Нөхцөл</th></tr></thead>
      <tbody>{LAND_LABELS.map((name,i)=><tr key={name} className={filter===i?"on":""}>
        <td><button className="link" aria-pressed={filter===i} onClick={()=>pick(i===filter?null:i as LandGroup)}>
          {name}{filter===i?" ✓":""}</button></td>
        <td className="r num">{nf(budget.groups[i],2)}</td>
        <td className="r">{["≤ "+screen.cap+" давхар","Эрх, хил, объект","Эрх шалгах",scen.useVacant?"Схемд орсон":"Нөөц"][i]}</td>
      </tr>)}
      <tr className="tot"><td>Эхний хоёр ангилал</td><td className="r num">{nf(budget.potential,2)}</td><td className="r">Нягталсны дараа</td></tr>
      </tbody></table>
    <div className="row">
      <label className="kpiLabel"><input type="checkbox" checked={scen.useVacant} onChange={e=>setScen({...scen,useVacant:e.target.checked})} /> Нөөц газрыг схемд оруулах</label>
      <button className="xlink" onClick={()=>filter===null ? go("scenario") : pick(null)}>{filter===null?"Хувилбарууд →":"Бүгдийг харах"}</button>
    </div>
    {changed && <div className="suitSrc">Схемийн суурь · Анхны жин · Т{SITE_T}</div>}
  </Section>;
}
