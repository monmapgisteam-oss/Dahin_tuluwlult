"use client";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { HH, P, SCORE_LEVELS } from "@/lib/config";
import { scoreColor, scoreLabel } from "@/lib/score";
import { MODELS, OK_MIN, levelIdx, paint } from "@/lib/suit";
import { setSuitImage, useSuitState } from "@/lib/suitStore";
import { landBudget, type LandGroup } from "@/lib/landBudget";
import { LandSummary } from "./LandSummary";
import { useSiteSuit } from "@/lib/siteSuit";
import { CLEARANCE, clearanceQty } from "@/lib/clearance";
import { clearOf } from "@/lib/screening";
import { Screening, Exposure } from "./SiteObjects";
import SelbeReference from "./SelbeReference";
import { ITEM } from "@/lib/cost";
import { relocCost, scenQty } from "@/lib/model";
import { mnt, nf, usdM } from "@/lib/format";
import { Flag, Kpi, Num, Section, Stack, Tabs, tip } from "../ui";
import Benefits from "./Benefits";

function ClearanceOptions() {
  const { cleared, setCleared } = useApp();
  const { A, total, added, baseColor, reviewColor } = CLEARANCE;
  return <Section title="Талбайн хувилбарууд" right={<span className="muted">Бүх төсөл · {nf(total, 1)} га</span>}>
    <div className="clrOpts" role="group" aria-label="Газрын зурагт харуулах талбай">
      {(["A", "B"] as const).map(key => {
        const active = cleared === key;
        const area = CLEARANCE[key];
        return <button key={key} type="button" aria-pressed={active} onClick={() => setCleared(active ? null : key)}
          title={active ? "Дахин дарж тохиромжийн зурагт буцах" : "Газрын зурагт харуулах"}>
          <span className="clrOptT">
            <i aria-hidden="true" />
            {key === "A" ? "Сул болон чөлөөлж болох газар" : "Нягтлах газрыг нэмбэл"}
          </span>
          <b>{nf(area, 1)} <small>га</small></b>
          <span className="clrTrack" aria-hidden="true">
            <i style={{ width: `${100 * A / total}%`, background: baseColor }} />
            {key === "B" && <i style={{ width: `${100 * added / total}%`, background: reviewColor }} />}
          </span>
          <span className="clrShare">{nf(100 * area / total)}%</span>
          {key === "B" && <span className="clrAdded"><i style={{ background: reviewColor }} />Үйлчилгээ, үйлдвэр зэрэг <strong>+{nf(added, 1)} га</strong></span>}
        </button>;
      })}
    </div>
  </Section>;
}

export default function Prep() {
  const { data, rows, visibleRows, filters, toggleFilter, cost, setCost, scen, selected, setSelected, prepView: tab, setPrepView: setTab, go, screen, setScreen, suitFilter, setSuitFilter, setFocus } = useApp();
  const [{ W, T }, setSuit] = useSuitState();
  const candidates = useMemo(() => visibleRows.filter(r=>r.site != null && (r.redev ? r.phase<=scen.maxPhase : true)), [visibleRows,scen.maxPhase]);
  const [choice, choose] = useState<LandGroup | null>(null);
  const { site, err: siteErr } = useSiteSuit(useMemo(() => tab==="site" ? candidates.map(r=>r.blk) : tab==="reloc" ? visibleRows.map(r=>r.blk) : [], [candidates,visibleRows,tab]), tab==="site");
  const budget = useMemo(()=>site?.land && site.slope && tab==="site" ?
    landBudget(site.land,site.shown,site.slope,screen.cap,site.meta.cellGround) : null, [site,tab,screen.cap]);
  const { cand, areas } = useMemo(() => {
    const areas = SCORE_LEVELS.map(()=>0);
    if (!site || tab !== "site") return { cand: [], areas };
    const counts = new Map<number, { n: number; ok: number; bins: number[] }>();
    for (let i=0; i<site.shown.length; i++) {
      const score=site.shown[i];
      if (!Number.isFinite(score)) continue;
      const id=site.units[i];
      const stat=counts.get(id) ?? { n:0, ok:0, bins:SCORE_LEVELS.map(()=>0) };
      stat.n++;
      if (score*100>=OK_MIN) stat.ok++;
      stat.bins[levelIdx(score)]++;
      counts.set(id,stat);
    }
    const cand=candidates.map(r=>{
      const stat=counts.get(r.blk);
      if (stat) stat.bins.forEach((n,k)=>{ areas[k]+=r.area_ha*n/stat.n; });
      return {...r,site:site.mean.get(r.blk)??null,site_ok:stat?100*stat.ok/stat.n:null,site_ha:stat?r.area_ha*stat.ok/stat.n:null};
    }).sort((a,b)=>(b.site??0)-(a.site??0));
    return { cand, areas };
  }, [site,candidates,tab]);
  useEffect(()=>{choose(null);setSuitFilter(null);setFocus(null)},[tab, visibleRows, T, W, scen.maxPhase, setSuitFilter, setFocus]);
  useEffect(() => {
    if (tab !== "site" || !site) return;
    const canvas = suitFilter ? paint(site.shown.map(v=>levelIdx(v)===suitFilter.level?v:NaN),site.meta)
      : choice!==null && budget ? paint(site.shown.map((s,i)=>budget.cells[i]===choice+1?s:NaN),site.meta) : site.canvas;
    const siteMean = new Map<number,number>();
    for (const r of cand) if (r.site != null) siteMean.set(r.blk, r.site);
    setSuitImage({ canvas, ext: site.ext, siteMean, label: "Тохиромжтой байршил" });
    return () => setSuitImage(null);
  }, [tab, site, suitFilter, cand, choice, budget]);
  const inventory = useMemo(()=>{
    const blocks = new Set((tab==="site" ? candidates : visibleRows.filter(r=>r.phase<=scen.maxPhase && (tab==="reloc"&&!screen.planOnly || r.redev))).map(r=>r.blk));
    return data?.inventory.assets.filter(a=>blocks.has(a.blk)) ?? [];
  }, [data,visibleRows,candidates,screen.planOnly,tab,scen.maxPhase]);
  const q = useMemo(() => {
    const filtered = inventory.filter(a=>(screen.status==null || clearOf(a)===screen.status) && (selected==null || a.blk===selected));
    return clearanceQty(visibleRows, filtered, scen.maxPhase);
  },[inventory,screen,visibleRows,selected,scen.maxPhase]);
  const rc = useMemo(() => relocCost(q, cost), [q, cost]);
  const sq = useMemo(() => (data ? scenQty(data.feats, data.streets, rows, scen, cost) : null), [data, rows, scen, cost]);
  if (!data || !sq) return null;
  const selectedName = selected == null ? null : rows.find(r=>r.blk===selected)?.name;
  // газрын эрх / талбарын төлөвөөр газрын зургийг шүүх (дахин дарвал цуцална)
  const lotPicked = screen.lot ? [screen.lot] : [];
  const pickLot = (k: string) => setScreen({ ...screen, lot: screen.lot === k ? null : k });
  // газрын бүтэц: олговортой талбар / бусад талбар / талбаргүй (өнгөний шүүлтээс үл хамаарна)
  // нүүлгэх таб: сонгосон өнгөний (анхдагч — чөлөөлөх боломжтой) нэгж талбарын талбай ба түүн дээрх байшин, гэр
  const clrSel = (() => {
    const cls = screen.status ?? 0, inSel = (x: { blk: number }) => selected == null || x.blk === selected;
    const lots = inventory.filter((x) => x.k === "p" && clearOf(x) === cls && inSel(x));
    const houses = inventory.filter((x) => x.k === "b" && x.kind === "house" && clearOf(x) === cls && inSel(x));
    return { name: ["Чөлөөлөх боломжтой талбай", "Нягтлах талбай", "Чөлөөлөх боломжгүй талбай"][cls], ha: lots.reduce((s, x) => s + (x.area ?? 0), 0) / 1e4, lots: lots.length,
      houses: houses.length, houses2: houses.filter((x) => (x.floors ?? 1) >= 2).length, gers: inventory.filter((x) => x.k === "g" && clearOf(x) === cls && inSel(x)).length };
  })();
  const land = (() => {
    const vis = new Set(visibleRows.map((r) => r.blk));
    const lots = data.inventory.assets.filter(x => x.k === "p" && (selected != null ? x.blk === selected : vis.has(x.blk)));
    const comp = lots.reduce((s, x) => s + (x.charge ?? 0), 0) / 1e4, all = lots.reduce((s, x) => s + (x.area ?? 0), 0) / 1e4;
    const nLots = lots.filter((x) => (x.charge ?? 0) > 0).length;
    const total = selected != null ? (rows.find(r => r.blk === selected)?.area_ha ?? all) : visibleRows.length === rows.length ? data.meta.areaHa : visibleRows.reduce((s, r) => s + r.area_ha, 0);
    return { total, comp, lots: nLots, other: Math.max(0, all - comp), free: Math.max(0, total - all) };
  })();
  const candHa = cand.reduce((s, r) => s + r.area_ha, 0), candMean = cand.reduce((s, r) => s + (r.site ?? 0) * r.area_ha, 0) / (candHa || 1);
  return (
    <>
      {tab!=="benefit" && <Tabs value={tab} set={(v)=>{setSelected(null);setTab(v)}} items={[{ k: "reloc", label: "Нүүлгэх" }, { k: "cost", label: "Зардал" }, { k: "site", label: "Талбай сонгох" }]} />}
      {siteErr && <p className="statusErr" role="alert">{siteErr}</p>}
      {(tab === "reloc" || tab === "cost") && <Screening assets={inventory} grid={site?.final} />}
      {tab === "reloc" && screen.status!==2 && (<>
        <Section title={`${selectedName ?? "Төсөл"} · ${clrSel.name}`}>
          <div className="kpis">
            <Kpi label={clrSel.name} icon="parcel" value={nf(clrSel.ha, 2)} unit="га" sub={`нийт ${nf(land.total, 1)} га-гийн ${nf(clrSel.ha / land.total * 100, 0)}%`} />
            <Kpi label="Нэгж талбар" value={nf(clrSel.lots)} sub="энэ газар дээрх" />
            <Kpi label="Байшин" value={nf(clrSel.houses)} sub={`үүнээс 2 давхар ${nf(clrSel.houses2)}`} />
            <Kpi label="Гэр" value={nf(clrSel.gers)} />
          </div>
        </Section>
        <Section title="Сууцны төрөл"><Stack segs={[{ key: "g", label: "Гэр", value: q.gers, color: HH.ger[1] }, { key: "h", label: "Байшин", value: q.houses, color: HH.house[1] }]} /></Section>
        <Section title="Газрын эрх (га)"><Stack fmt={(v) => `${nf(v / 1e4, 1)} га`} picked={lotPicked} onPick={(k) => pickLot(k)} pickHint="Газрын зурагт шүүх" segs={[{ key: "right:o", label: "Өмчлөх", value: q.landOwn, color: "#e09a5e" }, { key: "right:p", label: "Эзэмших / ашиглах", value: q.landPoss, color: "#958ad6" }]} /></Section>
        <Section title="Нэгж талбарын төлөв"><Stack picked={lotPicked} onPick={(k) => pickLot(k)} pickHint="Газрын зурагт шүүх" segs={[{ key: "status:v", label: "Хүчинтэй", value: q.valid, color: "#3aa588" }, { key: "status:c", label: "Цуцлагдсан / хугацаа дууссан", value: q.cancel, color: "#d07070" }, { key: "status:o", label: "Бусад (шинэчлэх, төсөл)", value: Math.max(0, q.parcels - q.valid - q.cancel), color: "#7d8886" }]} /></Section>
        <Section title="Буулгалтын урьдчилсан тоо"><table className="tbl"><tbody>
          <tr><td>Сууцны байшин</td><td className="r num">{nf(q.houses)} ш</td><td className="r num">{nf(q.houseM2)} м²</td></tr>
          <tr><td className="dim">· үүнээс 2 давхар</td><td className="r num">{nf(q.houses2)} ш</td><td className="r num dim">—</td></tr>
          <tr><td>Туслах барилга</td><td className="r num">—</td><td className="r num">{nf(q.auxM2)} м²</td></tr>
          <tr><td>Гэр</td><td className="r num">{nf(q.gers)} ш</td><td className="r num">{nf(q.gers * P.pop.gerFootM2)} м²</td></tr>
        </tbody></table></Section>
      </>)}
      {screen.status===2 && (tab==="cost" || tab==="reloc") && <div className="suitSrc">Чөлөөлөх боломжгүй объект · Нүүлгэлтгүй</div>}
      {tab === "cost" && screen.status!==2 && (<>
        <div className="kpiLabel">{selectedName ?? "Гэр хороолол"} · {nf(q.parcels)} талбар · {nf(q.hh)} өрх</div>
        <div className="kpis two">
          <Kpi label="Чөлөөлөлтийн зардал" value={rc.total?mnt(rc.total * cost.rate):"—"} sub={rc.total?usdM(rc.total):"Тооцох объект алга"} />
          <Kpi label="Нэг өрхөд" value={q.hh ? mnt(rc.total / q.hh * cost.rate) : "—"} sub={`${nf(rc.inKindHh)} өрх байраар солино`} />
        </div>
        <Section title={`${selectedName ?? "Төсөл"} · газрын олговор`} right={<span className="muted">нийт {nf(land.total, 1)} га</span>}>
          <Stack fmt={(v) => `${nf(v, 1)} га`} segs={[
            { key: "comp", label: "Олговортой чөлөөлөх", value: land.comp, color: "#36b38a" },
            { key: "other", label: "Бусад нэгж талбар", value: land.other, color: "#8a939c" },
            { key: "free", label: "Талбаргүй газар", value: land.free, color: "#c9d0d6" }]} />
          <p className="muted small">Олговортой: гэр хороолол, амины сууцны {nf(land.lots)} нэгж талбар. Бусад: орон сууц, үйлчилгээ, төрийн, чөлөөлөх боломжгүй талбар. Талбаргүй: гудамж, сул, бүртгэлгүй газар — олговоргүй.</p>
        </Section>
        <Section title="Олговрын хувилбар" right={<Flag f="ТААМАГЛАЛ" />}>
          <table className="tbl"><thead><tr><th>Байраар солих</th><th className="r">Өрх</th><th className="r">Сууц, м²</th><th className="r">Зардал, ₮</th></tr></thead>
            <tbody>{Array.from(new Set([0,cost.inKindShare,100])).map(share=>{
              const alt=relocCost(q,{...cost,inKindShare:share});
              return <tr key={share} className={share===cost.inKindShare?"on":""}>
                <td><button className="link" aria-pressed={share===cost.inKindShare} onClick={()=>setCost({...cost,inKindShare:share})}>{share}%</button></td>
                <td className="r num">{nf(alt.inKindHh)}</td><td className="r num">{nf(alt.inKindM2)}</td><td className="r num">{mnt(alt.total*cost.rate)}</td>
              </tr>})}</tbody>
          </table>
        </Section>
        <Section title="Нөхцөл">
          <Num label="Газраа орон сууцаар солих өрх" unit="%" step={5} value={cost.inKindShare} set={(v) => setCost({ ...cost, inKindShare: Math.min(100, v) })} flag="ТААМАГЛАЛ" />
          <Num label="Солих байрны хэмжээ" unit="м²/өрх" value={cost.inKindM2} set={v=>setCost({...cost,inKindM2:v})} />
          <Num label="Түр суурьшуулах хугацаа" unit="сар" value={cost.rentMonths} set={(v) => setCost({ ...cost, rentMonths: v })} flag="ТААМАГЛАЛ" />
        </Section>
        <Section title="Задаргаа" right={<Flag f="ТААМАГЛАЛ" />}>
          <table className="tbl"><thead><tr><th>Зүйл</th><th className="r">Тоо хэмжээ</th><th className="r">Нэгж үнэ, $</th><th className="r">Сая ₮</th></tr></thead>
            <tbody>{rc.lines.map((l) => (
              <tr key={l.k}><td>{ITEM[l.k].label}</td><td className="r num">{nf(l.qty)} <span className="dim">{ITEM[l.k].unit}</span></td>
                <td className="r"><input className="cell" type="number" min={0} aria-label={ITEM[l.k].label} value={cost.usd[l.k]} onChange={(e) => setCost({ ...cost, usd: { ...cost.usd, [l.k]: Math.max(0,+e.target.value || 0) } })} /></td>
                <td className="r num">{nf((l.usd * cost.rate) / 1e6)}</td></tr>))}
              <tr><td colSpan={3}>Зохион байгуулалт {cost.admin}%</td><td className="r num">{nf((rc.admin * cost.rate) / 1e6)}</td></tr>
              <tr className="tot"><td colSpan={3}>Нийт</td><td className="r num">{nf((rc.total * cost.rate) / 1e6)}</td></tr></tbody></table>
        </Section>
        <SelbeReference q={sq} rc={rc} />
      </>)}
      {tab === "site" && (<>
        <ClearanceOptions />
        {!site && !siteErr && <p className="muted">{candidates.length ? "Талбайг тооцож байна…" : "Шүүлтэд тохирох газар алга."}</p>}
        {budget && <LandSummary budget={budget} filter={suitFilter?null:choice} pick={n=>{setSuitFilter(null);setSelected(null);choose(n)}} />}
        {site && <Exposure assets={inventory} grid={site.final} slope={site.slope} depth={site.depth} areas={areas} onPick={()=>choose(null)} title="Гэр хороолол ба нөөц газар" />}
        {site && <div className="kpis three">
          <Kpi label="Нийт газар" value={nf(candHa, 2)} unit="га" />
          <Kpi label="Дундаж оноо" value={nf(candMean, 0)} unit="/ 100" sub={scoreLabel(candMean)} />
          <Kpi label="Сонгосон хэсэг" value={nf(cand.length)} sub={`гэр хороолол ${nf(cand.filter((r) => r.redev).length)} · сул ${nf(cand.filter((r) => !r.redev).length)}`} />
        </div>}
        <Section title="Тохиромжтой байршил" right={<button className="xlink"
          title={[...MODELS.filter(m=>W[m.id]>0).map(m=>`${m.label} ${W[m.id]}`),site?.rain].filter(Boolean).join(" · ")}
          onClick={() => {setSuit({tab:"model"});go("suit")}}>Шалгуур, жин →</button>}>
          <div className="rank site">{cand.map((r, i) => { const c = site?.crit.get(r.blk); return (
            <button key={r.blk} className={selected === r.blk ? "on" : ""} onClick={() => setSelected(selected === r.blk ? null : r.blk)}
              {...tip(<><b>{r.name}</b> · {r.utype === "vacant" ? "сул талбай" : `${nf(r.hh_low)} өрх`}<br />Тохиромжтой {nf(r.site_ha, 1)} га ({nf(r.site_ok, 0)}%)
                {c && <><br />{MODELS.filter((m) => c[m.id] != null).map((m) => `${m.label} ${nf(c[m.id], 0)}`).join(" · ")}</>}</>)}>
              <span className="num dim">{i + 1}</span><span>{r.name}</span><span className="dim">{nf(r.site_ha, 1)} га</span>
              <span className="mini"><i style={{ width: `${r.site}%`, background: scoreColor(r.site) }} /></span><span className="num">{nf(r.site, 0)}</span>
            </button>); })}</div>
        </Section>
      </>)}
      {tab === "benefit" && <Benefits />}
    </>
  );
}
