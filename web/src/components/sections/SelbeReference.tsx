"use client";
import { useApp } from "@/lib/store";
import { mnt, nf } from "@/lib/format";
import { DEFAULT_COST } from "@/lib/cost";
import { P } from "@/lib/config";
import type { ScenQty } from "@/lib/model";
import { Section, Flag } from "../ui";

import source from "@/config/selbe.json";
import type { relocCost } from "@/lib/model";

const budget = source.clearance;
const school = source.school.budget / source.school.seats, kinder = source.kinder.budget / source.kinder.seats;
const land = budget.filter(r=>r.id===74 || r.id===75).reduce((a,r)=>a+r.budget,0);
const cleanup = budget.filter(r=>r.id===76 || r.id===77).reduce((a,r)=>a+r.budget,0);
const perHome = source.housing.budget / source.housing.homes;
const lines = ["Орон сууцны газар","Үйлчилгээний газар","Буулгалт, цэвэрлэгээ","Том объектын буулгалт"];

export default function SelbeReference({ q,rc }: {q: ScenQty;rc:ReturnType<typeof relocCost>}) {
  const { cost, setCost } = useApp();
  const demo = rc.lines.find(l=>l.k==="demo")!.usd * cost.rate;
  const reference = q.schoolSeats * school + q.kinderSeats * kinder;
  const applied = (q.schoolSeats * cost.usd.schoolSeat + q.kinderSeats * cost.usd.kinderSeat) * cost.rate;
  function setSeats(useReference: boolean) {
    const {schoolSeat,kinderSeat} = DEFAULT_COST.usd;
    setCost({...cost, usd:{ ...cost.usd, schoolSeat: useReference ? school/cost.rate : schoolSeat,
      kinderSeat: useReference ? kinder/cost.rate : kinderSeat }});
  }
  return <Section title="Сэлбэ · төсвийн жишиг" right={<Flag f="ШАЛГАХ" />}>
    <table className="tbl"><thead><tr><th title={`${source.snapshot} · 74–77`}>6-р багц · тэрбум ₮</th><th className="r">Төсөв</th><th className="r">Гэрээ</th></tr></thead>
      <tbody>{budget.map((r,i)=><tr key={r.id}><td title={r.label}>{lines[i]}</td><td className="r num">{nf(r.budget/1e9,3)}</td><td className="r num">{r.contract===null?"—":nf(r.contract/1e9,3)}</td></tr>)}
        <tr className="tot"><td>Сэлбийн нийт төсөв</td><td className="r num">{nf((land+cleanup)/1e9,3)}</td><td className="r num">—</td></tr>
      </tbody></table>
    <div className="suitSrc">
      <div className="row"><span>Буулгалт · Сэлбэ</span><span>{nf(cleanup/1e9,3)} тэрбум ₮ · {nf(cleanup/(land+cleanup)*100,2)}%</span></div>
      <div className="row"><span>Буулгалт · Сонголт</span><span>{mnt(demo)}{rc.total>0 && cost.rate>0 && ` · ${nf(demo/(rc.total*cost.rate)*100,2)}%`}</span></div>
    </div>
    <details><summary>Солих байрны өртөг</summary>
      <table className="tbl"><tbody>
        <tr><td>Сэлбэ · {nf(source.housing.homes)} айлын дундаж</td><td className="r num">{nf(perHome/1e6,2)} сая ₮</td></tr>
        <tr><td>Солих {nf(rc.inKindHh)} байр · Сэлбийн жишиг</td><td className="r num">{mnt(perHome*rc.inKindHh)}</td></tr>
        <tr><td>Манай загвар · {nf(cost.inKindM2)} м²/өрх</td><td className="r num">{mnt(rc.inKindM2/P.pop.aptNetRatio*cost.usd.gfaRes*cost.rate)}</td></tr>
      </tbody></table>
    </details>
    <details><summary>Сургууль, цэцэрлэгийн өртөг</summary>
      <table className="tbl"><thead><tr><th>Төсөл</th><th className="r">Суудал</th><th className="r">Сая ₮ / суудал</th></tr></thead><tbody>
        <tr><td>{source.school.n} сургууль</td><td className="r num">{nf(source.school.seats)}</td><td className="r num">{nf(school/1e6,2)}</td></tr>
        <tr><td>{source.kinder.n} цэцэрлэг</td><td className="r num">{nf(source.kinder.seats)}</td><td className="r num">{nf(kinder/1e6,2)}</td></tr>
      </tbody></table>
      <div className="suitSrc">
        <div className="row"><span>Суудал · Сургууль / Цэцэрлэг</span><span>{nf(q.schoolSeats)} / {nf(q.kinderSeats)}</span></div>
        <div className="row"><span>Сэлбийн жишиг</span><span>{mnt(reference)}</span></div>
        <div className="row"><span>Одоогийн үнэ · {nf(cost.rate)} ₮/USD</span><span>{mnt(applied)}</span></div>
      </div>
      <div className="row"><button className="btn" title="Бүх хувилбар · Суудлын үнэ" disabled={!(cost.rate>0)} onClick={()=>setSeats(true)}>Жишиг хэрэглэх</button>
      <button className="btn" onClick={()=>setSeats(false)}>Анхны үнэ</button></div>
    </details>
  </Section>;
}
