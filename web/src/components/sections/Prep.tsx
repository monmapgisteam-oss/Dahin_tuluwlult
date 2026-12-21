"use client";
import { useEffect, useMemo } from "react";
import { useApp } from "@/lib/store";
import { PHASE, PHASE_COLOR, P } from "@/lib/config";
import { scoreColor, scoreLabel } from "@/lib/score";
import { DEFAULT_W, MODELS, OK_MIN } from "@/lib/suit";
import { setSuitImage } from "@/lib/suitStore";
import { useSiteSuit } from "@/lib/siteSuit";
import { BENEFITS, benefitText, benefitValue, useBenefit, type BenefitId } from "@/lib/benefit";
import { ITEM } from "@/lib/cost";
import { relocCost, relocQty, scenFin, scenQty } from "@/lib/model";
import { mnt, nf, usdM } from "@/lib/format";
import { Flag, HBars, Kpi, Num, Section, Stack, Tabs, tip } from "../ui";
import Traffic from "./Traffic";

export function PhasePick() {
  const { scen, setScen } = useApp();
  return <div className="seg" role="group" aria-label="Ээлж">{[1, 2, 3].map((p) => <button key={p} className={scen.maxPhase === p ? "on" : ""} onClick={() => setScen({ ...scen, maxPhase: p })}>{p === 3 ? "Бүгд" : p === 1 ? "I" : "I + II"}</button>)}</div>;
}

export default function Prep() {
  const { data, rows, cost, setCost, scen, setScen, selected, setSelected, prepView: tab, setPrepView: setTab, benefit, setBenefit, go } = useApp();
  const cand = useMemo(() => rows.filter((r) => r.site != null).sort((a, b) => (b.site ?? 0) - (a.site ?? 0)), [rows]);
  const { site, err: siteErr } = useSiteSuit(useMemo(() => cand.map((r) => r.blk), [cand]));
  const ben = useBenefit();
  // «Талбай сонгох» табд тохиромжийн raster-ийг (нэр дэвшигч хэсгүүдэд) газрын зурагт өгнө
  useEffect(() => { if (tab !== "site" || !site) return; setSuitImage({ canvas: site.canvas, ext: site.ext, label: "Тохиромжтой байршил" }); return () => setSuitImage(null); }, [tab, site]);
  const q = useMemo(() => relocQty(rows, scen.maxPhase), [rows, scen.maxPhase]);
  const rc = useMemo(() => relocCost(q, cost), [q, cost]);
  const sq = useMemo(() => (data ? scenQty(data.feats, data.streets, rows, scen, cost) : null), [data, rows, scen, cost]);
  if (!data || !sq) return null;
  const fin = scenFin(sq, rc, scen, cost);
  const ph = [1, 2, 3].map((p) => { const u = rows.filter((r) => r.redev && r.phase === p); const ha = u.reduce((s, r) => s + r.area_ha, 0); return { p, n: u.length, ha, hh: u.reduce((s, r) => s + r.hh_low, 0), site: u.reduce((s, r) => s + (r.site ?? 0) * r.area_ha, 0) / (ha || 1) }; });
  const candHa = cand.reduce((s, r) => s + r.area_ha, 0), okHa = cand.reduce((s, r) => s + (r.site_ha ?? 0), 0), candMean = cand.reduce((s, r) => s + (r.site ?? 0) * r.area_ha, 0) / (candHa || 1);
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
        <div className="kpis three">
          <Kpi label={`Тохиромжтой ≥ ${OK_MIN}`} value={nf(okHa, 1)} unit="га" sub={`нэр дэвшигч ${nf(candHa, 1)} га-гийн ${nf((okHa / (candHa || 1)) * 100, 0)}%`} tone="good" />
          <Kpi label="Дундаж оноо" value={nf(candMean, 0)} unit="/ 100" sub={scoreLabel(candMean)} />
          <Kpi label="Нэр дэвшигч" value={nf(cand.length)} sub={`гэр хороолол ${nf(cand.filter((r) => r.redev).length)} · сул ${nf(cand.filter((r) => !r.redev).length)}`} />
        </div>
        <Section title="Ээлж дараалал" right={<span className="muted">тохиромжтойгоос нь эхэлнэ</span>}><table className="tbl"><thead><tr><th>Ээлж</th><th className="r">Хэсэг</th><th className="r">Талбай, га</th><th className="r">Өрх</th><th className="r">Тохиромж</th></tr></thead>
          <tbody>{ph.map((x) => <tr key={x.p}><td><i className="sw" style={{ background: PHASE_COLOR[x.p] }} />{PHASE[x.p]}</td><td className="r num">{x.n}</td><td className="r num">{nf(x.ha, 1)}</td><td className="r num">{nf(x.hh)}</td>
            <td className="r"><span className="suitCell" style={{ "--c": scoreColor(x.site) } as React.CSSProperties}><i />{nf(x.site, 0)}</span></td></tr>)}</tbody></table></Section>
        <Section title="Тохиромжтой байршил" right={<button className="xlink" onClick={() => go("suit")}>Шалгуур, жин →</button>}>
          <ul className="notes">
            <li>Оноо = «Тохиромжийн үнэлгээ · DSM»-ийн эцсийн тохиромжийн хэсгийн дундаж. Жин: {MODELS.filter((m) => DEFAULT_W[m.id] > 0).map((m) => `${m.label} ${DEFAULT_W[m.id]}`).join(" · ")}{site?.rain ? ` · үер: ${site.rain}` : ""}.</li>
            <li>Газрын зураг: нүд бүрийн тохиромж (нэр дэвшигч хэсгүүдэд), хүрээний өнгө — ээлж.</li>
          </ul>
          {siteErr && <p className="statusErr" role="alert">Тохиромжийн raster уншигдсангүй: {siteErr}</p>}
          <div className="rank site">{cand.map((r, i) => { const c = site?.crit.get(r.blk); return (
            <button key={r.blk} className={selected === r.blk ? "on" : ""} onClick={() => setSelected(r.blk)}
              {...tip(<><b>{r.name}</b> · {PHASE[r.phase]} · {r.utype === "vacant" ? "сул талбай" : `${nf(r.hh_low)} өрх`}<br />Тохиромжтой {nf(r.site_ha, 1)} га ({nf(r.site_ok, 0)}%)
                {c && <><br />{MODELS.filter((m) => c[m.id] != null).map((m) => `${m.label} ${nf(c[m.id], 0)}`).join(" · ")}</>}</>)}>
              <span className="num dim">{i + 1}</span><span>{r.name}</span><span className="dim">{nf(r.site_ha, 1)} га</span>
              <span className="mini"><i style={{ width: `${r.site}%`, background: scoreColor(r.site) }} /></span><span className="num">{nf(r.site, 0)}</span>
            </button>); })}</div>
        </Section>
      </>)}
      {tab === "benefit" && ben && (() => {
        const T = ben.total, def = BENEFITS.find((b) => b.id === benefit)!;
        const head: Record<BenefitId, string> = { homes: `+${nf(T.homes)} айл`, stove: `−${nf(T.stove)} зуух`, green: `${nf(T.green / 1e4, 1)} га`,
          kinder: `${nf(T.kinderB, 0)} → ${nf(T.kinderA, 0)}%`, school: `${nf(T.schoolB, 0)} → ${nf(T.schoolA, 0)}%`, traffic: "симуляци" };
        const list = [...ben.units.values()].map((u) => ({ u, v: benefitValue(u, benefit), r: rows.find((x) => x.blk === u.blk)! })).filter((x) => x.v != null).sort((a, b) => b.v! - a.v!);
        const max = Math.max(1, ...list.map((x) => Math.abs(x.v!)));
        return (<>
        <div className="row"><span className="kpiLabel">Хувилбар</span>
          <div className="seg" role="group" aria-label="Хувилбар">{(["soft", "super"] as const).map((id) => <button key={id} className={scen.id === id ? "on" : ""} onClick={() => setScen({ ...scen, id })}>{id === "soft" ? "Soft city" : "Superblock"}</button>)}</div></div>
        <div className="benChips" role="group" aria-label="Газрын зурагт харуулах үр өгөөж">{BENEFITS.map((b) => (
          <button key={b.id} className={benefit === b.id ? "on" : ""} aria-pressed={benefit === b.id} onClick={() => setBenefit(b.id)} style={{ "--c": b.ramp[3] } as React.CSSProperties}>
            <span>{b.label}</span><b className="num">{head[b.id]}</b></button>))}</div>
        {benefit === "traffic" ? <Traffic /> : <Section title={def.title} right={<span className="muted">газрын зурагт</span>}>
          {benefit === "homes" && <div className="kpis two">
            <Kpi label="Одоо (нүүх өрх)" value={nf(T.removedHh)} unit="өрх" /><Kpi label="Шинэ орон сууц" value={nf(T.newHh)} unit="айл" sub={`${nf(T.newHh / (T.removedHh || 1), 1)}× · цэвэр +${nf(T.homes)}`} tone="good" /></div>}
          {benefit === "stove" && <div className="kpis two">
            <Kpi label="Унтрах зуух" value={nf(T.stove)} unit="өрх" tone="good" /><Kpi label="Түлшний бууралт" value={nf(T.stove * cost.coalT)} unit="т/жил" sub="ТААМАГЛАЛ: өрхийн жилийн хэрэглээ" /></div>}
          {benefit === "green" && <div className="kpis two">
            <Kpi label="Шинэ ногоон байгууламж" value={nf(T.green / 1e4, 1)} unit="га" tone="good" /><Kpi label="Нэг хүнд" value={nf(sq.greenPp, 1)} unit="м²/хүн" sub={`одоо ${nf(data.meta.greenM2 / (data.meta.pop || 1), 1)} м²/хүн · норм 6`} /></div>}
          {(benefit === "kinder" || benefit === "school") && (() => { const k = benefit === "kinder"; return <div className="kpis two">
            <Kpi label={`Одоо · ${ben.radius[benefit]} м дотор`} value={nf(k ? T.kinderB : T.schoolB, 0)} unit="% хүн ам" tone="bad" />
            <Kpi label="Дахин төлөвлөсний дараа" value={nf(k ? T.kinderA : T.schoolA, 0)} unit="% хүн ам" sub={`шинэ ${k ? "цэцэрлэг" : "сургууль"} ${nf(k ? T.kinderN : T.schoolN)} · ${nf(k ? sq.kinderSeats : sq.schoolSeats)} суудал`} tone="good" /></div>; })()}
          <ul className="notes">
            {benefit === "homes" && <li>Хэсэг бүрт: шинэ айл − нүүх өрх. Орон сууцны талбай / {P.scenario.unitM2} м².</li>}
            {benefit === "stove" && <li>Гэр, байшин бүр нэг зуухтай гэж тооцсон. <Flag f="ТААМАГЛАЛ" /></li>}
            {benefit === "green" && <li>Цэцэрлэгт хүрээлэн, хашааны ногоон, үерийн замын коридор — газрын зурагт ногооноор.</li>}
            {(benefit === "kinder" || benefit === "school") && <li>Хэсэг бүрт: {ben.radius[benefit]} м дотор хүртээмжтэй хүн амын хувийн өсөлт. Шинэ байгууламж хүртэлх зай = шулуун зай × 1.3. <Flag f="ТААМАГЛАЛ" /></li>}
          </ul>
          <div className="rank ben">{list.slice(0, 40).map(({ u, v, r }, i) => (
            <button key={u.blk} className={selected === u.blk ? "on" : ""} onClick={() => setSelected(u.blk)}>
              <span className="num dim">{i + 1}</span><span>{r.name}</span><span className="dim">{r.redev && u.scope ? PHASE[r.phase] : "үлдэх"}</span>
              <span className="mini"><i style={{ width: `${(Math.abs(v!) / max) * 100}%`, background: def.ramp[3] }} /></span><span className="num">{benefitText(v!, benefit)}</span>
            </button>))}</div>
        </Section>}
        <Section title="Орлого ба зардал">
          <HBars rows={[{ key: "c", label: "Нийт зардал", value: fin.total, color: "var(--viz-5)", display: usdM(fin.total) }, { key: "r", label: "Борлуулалтын орлого", value: fin.revenue, color: "var(--viz-3)", display: usdM(fin.revenue) }]} />
          <div className="kpis two"><Kpi label="Зөрүү" value={mnt(fin.net * cost.rate)} tone={fin.net >= 0 ? "good" : "bad"} sub={usdM(fin.net)} /><Kpi label="Орлого / зардал" value={nf(fin.revenue / (fin.total || 1), 2)} /></div>
          <button className="xlink" onClick={() => go("scenario")}>Хувилбарын зураглал, зардлын задаргаа →</button>
        </Section>
      </>); })()}
    </>
  );
}
