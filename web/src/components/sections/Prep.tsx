"use client";
import { useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { PHASE, PHASE_COLOR, P } from "@/lib/config";
import { ITEM } from "@/lib/cost";
import { relocCost, relocQty, scenFin, scenQty } from "@/lib/model";
import { mnt, nf, usdM } from "@/lib/format";
import { Flag, HBars, Kpi, Num, Section, Stack, Tabs, tip } from "../ui";

export function PhasePick() {
  const { scen, setScen } = useApp();
  return <div className="seg" role="group" aria-label="Ээлж">{[1, 2, 3].map((p) => <button key={p} className={scen.maxPhase === p ? "on" : ""} onClick={() => setScen({ ...scen, maxPhase: p })}>{p === 3 ? "Бүгд" : p === 1 ? "I" : "I + II"}</button>)}</div>;
}

export default function Prep() {
  const { data, rows, cost, setCost, scen, selected, setSelected, setPrepView } = useApp();
  const [tab, setTabRaw] = useState<"reloc" | "cost" | "site" | "benefit">("reloc");
  const setTab = (t: typeof tab) => { setTabRaw(t); setPrepView(t === "site" ? "site" : "reloc"); };
  const q = useMemo(() => relocQty(rows, scen.maxPhase), [rows, scen.maxPhase]);
  const rc = useMemo(() => relocCost(q, cost), [q, cost]);
  const sq = useMemo(() => (data ? scenQty(data.feats, data.streets, rows, scen, cost) : null), [data, rows, scen, cost]);
  if (!data || !sq) return null;
  const fin = scenFin(sq, rc, scen, cost);
  const cand = rows.filter((r) => r.site != null).sort((a, b) => (b.site ?? 0) - (a.site ?? 0));
  const ph = [1, 2, 3].map((p) => { const u = rows.filter((r) => r.redev && r.phase === p); return { p, n: u.length, ha: u.reduce((s, r) => s + r.area_ha, 0), hh: u.reduce((s, r) => s + r.hh_low, 0) }; });
  return (
    <>
      <Tabs value={tab} set={setTab} items={[{ k: "reloc", label: "Нүүлгэх" }, { k: "cost", label: "Зардал" }, { k: "site", label: "Талбай сонгох" }, { k: "benefit", label: "Үр өгөөж" }]} />
      <div className="row"><span className="kpiLabel">Хамрах ээлж</span><PhasePick /></div>
      {tab === "reloc" && (<>
        <div className="kpis">
          <Kpi label="Талбай" value={nf(q.ha, 1)} unit="га" sub={`${q.units} хэсэг`} />
          <Kpi label="Талбар" icon="parcel" value={nf(q.parcels)} />
          <Kpi label="Нүүх өрх" value={nf(q.hh)} sub={`~${nf(q.pop)} хүн`} />
          <Kpi label="Талбаргүй" value={nf(q.untitled)} tone={q.untitled ? "warn" : undefined} />
        </div>
        <Section title="Сууцны төрөл"><Stack segs={[{ key: "g", label: "Гэр", value: q.gers, color: "#c97d55" }, { key: "h", label: "Байшин", value: q.houses, color: "#bf9440" }]} /></Section>
        <Section title="Газрын эрх (м²)"><Stack fmt={(v) => `${nf(v / 1e4, 1)} га`} segs={[{ key: "o", label: "Өмчлөх", value: q.landOwn, color: "#e09a5e" }, { key: "p", label: "Эзэмших / ашиглах", value: q.landPoss, color: "#958ad6" }]} /></Section>
        <Section title="Нэгж талбарын төлөв"><Stack segs={[{ key: "v", label: "Хүчинтэй", value: q.valid, color: "#3aa588" }, { key: "c", label: "Цуцлагдсан / хугацаа дууссан", value: q.cancel, color: "#d07070" }, { key: "o", label: "Бусад (шинэчлэх, төсөл)", value: Math.max(0, q.parcels - q.valid - q.cancel), color: "#7d8886" }]} /></Section>
        <Section title="Буулгах барилга"><table className="tbl"><tbody>
          <tr><td>Сууцны байшин</td><td className="r num">{nf(q.houses)} ш</td><td className="r num">{nf(q.houseM2)} м²</td></tr>
          <tr><td>Туслах барилга</td><td className="r num">—</td><td className="r num">{nf(q.auxM2)} м²</td></tr>
          <tr><td>Гэр</td><td className="r num">{nf(q.gers)} ш</td><td className="r num">{nf(q.gers * P.pop.gerFootM2)} м²</td></tr>
        </tbody></table></Section>
      </>)}
      {tab === "cost" && (<>
        <div className="kpis two">
          <Kpi label="Газар чөлөөлөлтийн зардал" value={mnt(rc.total * cost.rate)} sub={usdM(rc.total)} />
          <Kpi label="Нэг өрхөд" value={mnt((rc.total / (q.hh || 1)) * cost.rate)} sub={`${nf(rc.inKindHh)} өрх байраар солино`} />
        </div>
        <Section title="Нөхцөл">
          <Num label="Газраа орон сууцаар солих өрх" unit="%" step={5} value={cost.inKindShare} set={(v) => setCost({ ...cost, inKindShare: Math.min(100, v) })} flag="ТААМАГЛАЛ" />
          <Num label="Түр суурьшуулах хугацаа" unit="сар" value={cost.rentMonths} set={(v) => setCost({ ...cost, rentMonths: v })} flag="ТААМАГЛАЛ" />
        </Section>
        <Section title="Задаргаа" right={<Flag f="ТААМАГЛАЛ" />}>
          <table className="tbl"><thead><tr><th>Зүйл</th><th className="r">Тоо хэмжээ</th><th className="r">Нэгж үнэ, $</th><th className="r">Сая ₮</th></tr></thead>
            <tbody>{rc.lines.map((l) => (
              <tr key={l.k}><td>{ITEM[l.k].label}</td><td className="r num">{nf(l.qty)} <span className="dim">{ITEM[l.k].unit}</span></td>
                <td className="r"><input className="cell" type="number" value={cost.usd[l.k]} onChange={(e) => setCost({ ...cost, usd: { ...cost.usd, [l.k]: +e.target.value || 0 } })} /></td>
                <td className="r num">{nf((l.usd * cost.rate) / 1e6)}</td></tr>))}
              <tr><td colSpan={3}>Зохион байгуулалт {cost.admin}%</td><td className="r num">{nf((rc.admin * cost.rate) / 1e6)}</td></tr>
              <tr className="tot"><td colSpan={3}>Нийт</td><td className="r num">{nf((rc.total * cost.rate) / 1e6)}</td></tr></tbody></table>
        </Section>
      </>)}
      {tab === "site" && (<>
        <Section title="Ээлж дараалал"><table className="tbl"><thead><tr><th>Ээлж</th><th className="r">Хэсэг</th><th className="r">Талбай, га</th><th className="r">Өрх</th><th className="r">Өрх/га</th></tr></thead>
          <tbody>{ph.map((x) => <tr key={x.p}><td><i className="sw" style={{ background: PHASE_COLOR[x.p] }} />{PHASE[x.p]}</td><td className="r num">{x.n}</td><td className="r num">{nf(x.ha, 1)}</td><td className="r num">{nf(x.hh)}</td><td className="r num">{nf(x.hh / (x.ha || 1), 1)}</td></tr>)}</tbody></table></Section>
        <Section title="Сонголтын оноо" right={<Flag f="ТААМАГЛАЛ" />}>
          <ul className="notes"><li>Хэрэгцээ 30% · Гадарга, үер 30% · Хүртээмж 20% · Чөлөөлөх хялбар 20%</li></ul>
          <div className="rank site">{cand.slice(0, 45).map((r, i) => (
            <button key={r.blk} className={selected === r.blk ? "on" : ""} onClick={() => setSelected(r.blk)}
              {...tip(<><b>{r.name}</b> · {r.utype === "vacant" ? "сул талбай" : `${nf(r.hh_low)} өрх`}<br />Хэрэгцээ {nf(r.site_need)} · Гадарга {nf(r.site_feas)} · Хүртээмж {nf(r.site_acc)} · Хялбар {nf(r.site_ease)}</>)}>
              <span className="num dim">{i + 1}</span><span>{r.name}</span><span className="dim">{r.utype === "vacant" ? "сул" : `${nf(r.hh_low)} өрх`}</span>
              <span className="mini"><i style={{ width: `${r.site}%`, background: PHASE_COLOR[r.phase] }} /></span><span className="num">{nf(r.site, 0)}</span>
            </button>))}</div>
        </Section>
      </>)}
      {tab === "benefit" && (<>
        <div className="kpis two">
          <Kpi label="Шинэ орон сууц" value={nf(sq.hh)} unit="айл" sub={`одоо ${nf(q.hh)} өрх → ${nf(sq.hh / (q.hh || 1), 1)}×`} />
          <Kpi label="Цэвэр нэмэгдэх" value={nf(sq.hh - q.hh)} unit="айл" sub={`~${nf(sq.pop - q.pop)} хүн`} />
          <Kpi label="Ногоон байгууламж" value={nf(sq.greenM2 / 1e4, 1)} unit="га" sub={`${nf(sq.greenPp, 1)} м²/хүн`} tone="good" />
          <Kpi label="Сургууль / цэцэрлэг" value={`${nf(sq.schoolSeats)} / ${nf(sq.kinderSeats)}`} unit="суудал" />
        </div>
        <Section title="Орчны үр өгөөж" right={<Flag f="ТААМАГЛАЛ" />}><table className="tbl"><tbody>
          <tr><td>Унтрах зуух (өрх)</td><td className="r num">{nf(q.hh)}</td></tr>
          <tr><td>Түлшний хэрэглээний бууралт</td><td className="r num">{nf(q.hh * cost.coalT)} т/жил</td></tr>
          <tr><td>Нүхэн жорлон, муу усны нүх (нэгж талбар)</td><td className="r num">{nf(q.parcels)}</td></tr>
          <tr><td>Үерийн замаас чөлөөлөх ногоон коридор</td><td className="r num">{nf((sq.green.corridor ?? 0) / 1e4, 1)} га</td></tr>
        </tbody></table></Section>
        <Section title="Орлого ба зардал">
          <HBars rows={[{ key: "c", label: "Нийт зардал", value: fin.total, color: "var(--viz-5)", display: usdM(fin.total) }, { key: "r", label: "Борлуулалтын орлого", value: fin.revenue, color: "var(--viz-3)", display: usdM(fin.revenue) }]} />
          <div className="kpis two"><Kpi label="Зөрүү" value={mnt(fin.net * cost.rate)} tone={fin.net >= 0 ? "good" : "bad"} sub={usdM(fin.net)} /><Kpi label="Орлого / зардал" value={nf(fin.revenue / (fin.total || 1), 2)} /></div>
        </Section>
      </>)}
    </>
  );
}
