"use client";
import { useMemo, type CSSProperties } from "react";
import { BLD_USE, SCORE_LEVELS } from "@/lib/config";
import { mnt, nf } from "@/lib/format";
import { assess, clearOf, STATES, type Asset } from "@/lib/screening";
import { relocCost } from "@/lib/model";
import { clearanceQty } from "@/lib/clearance";
import { useApp } from "@/lib/store";
import { Flag, Kpi, Section, tip } from "../ui";

function Reason({ a, assets }: { a: Asset; assets: Asset[] }) {
  const { screen, setSelected, cost, rows, prepView, scen } = useApp();
  const lot = a.k === "p" ? a : assets.find(x => x.k === "p" && x.id === a.pid);
  const related = lot ? assets.filter(x=>x===lot || x.pid===lot.id) : [a];
  const plan = prepView === "cost" || screen.planOnly;
  const scope = rows.filter(r=>(!plan || r.redev) && r.phase<=scen.maxPhase);
  const q = clearanceQty(scope,related,scen.maxPhase);
  const rc = relocCost(q,cost);
  const kept = related.filter(x=>x.k==="b" && x.c1===2).length;
  const title = a.k === "g" ? "Гэр" : a.k === "p" ? "Талбар" : BLD_USE[a.kind]?.label ?? "Барилга";
  const cls = clearOf(a), state = STATES[cls];
  const reason = a.k === "g" ? "Гэр — зөөвөрлөх боломжтой" : a.k === "b" ? (cls === 2 ? "Хадгалах барилга" : `${a.floors} давхар`)
    : cls === 2 ? "Зөвхөн хадгалах барилгатай" : cls === 1 ? "2 давхар эсвэл хадгалах барилгатай" : "Гэр, 1 давхар барилгатай эсвэл хоосон";
  return <Section title={title + " №" + a.id} right={<button className="link" onClick={() => setSelected(null)}>Хаах</button>}>
    <ul className="notes"><li><i className="sw" style={{background:state.c}} />{state.l} · {reason}</li>
      {lot?.why && <li>Бүртгэлийн анхааруулга · {lot.why}</li>}
      {a.k === "b" && <li>{a.floors} давхар · {a.src} · нийт {nf(a.area, 1)} м²</li>}
      {lot && <li>Талбар №{lot.id} · {nf(lot.area, 1)} м² · {lot.right} · {lot.status}</li>}
    </ul>
    <table className="tbl"><tbody>
      <tr><td>{lot?"Талбар дахь":"Сонгосон"} гэр / байшин / туслах</td><td className="r num">{nf(q.gers)} / {nf(q.houses)} / {nf(related.filter(x=>x.kind==="aux" && x.c1!==2).length)}</td></tr>
      <tr><td>Хадгалах барилга</td><td className="r num">{nf(kept)}</td></tr>
      <tr><td>Өртөг тооцсон газар</td><td className="r num">{nf(q.landOwn+q.landPoss,1)} м²</td></tr>
      <tr className="tot"><td>{lot?"Талбарын":"Объектын"} тооцоо · {nf(q.hh)} өрх</td><td className="r num">{rc.total>0 ? mnt(rc.total*cost.rate) : "Хамаарахгүй"}</td></tr>
    </tbody></table>
  </Section>;
}

const chartLabels = ["Боломжтой", "Нягтлах", "Хадгалах"];
const chartTypes = {
  parcel: { title: "Нэгж талбар", unit: "талбар", icon: "M3 5 13 3l8 4v12l-10 2-8-4zM3 12l9-2 9 4M13 3l-1 7-1 11" },
  building: { title: "Барилга", unit: "барилга", icon: "M2 21h20M4 21V5l9-3v19M13 9l7 3v9M8 8v1m0 3v1m0 3v1m8-2v2" },
};

function ClearPie({ kind, counts, picked, pick }: { kind: keyof typeof chartTypes; counts: number[]; picked: number | null; pick: (i: number) => void }) {
  const { title, unit, icon } = chartTypes[kind];
  const total = counts.reduce((s, v) => s + v, 0);
  const multiple = counts.filter(Boolean).length > 1;
  const segments = counts.map((value, i) => {
    const share = total ? value / total * 100 : 0;
    const start = total ? counts.slice(0, i).reduce((sum, v) => sum + v, 0) / total * 100 : 0;
    const gap = multiple ? Math.min(1, share / 2) : 0;
    return { ...STATES[i], value, share, gap, start };
  });
  return <figure className="clrPie">
    <figcaption>
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={icon} /></svg>
      {title}
    </figcaption>
    <div className="clrRing">
      <svg viewBox="0 0 100 100" fill="none" aria-hidden="true">
        <circle cx="50" cy="50" r="41" stroke="var(--track)" strokeWidth="10" />
        {segments.map(({ value, share, gap, start, c, l }, i) => value > 0 && (
          <circle key={i} cx="50" cy="50" r="41" pathLength="100" strokeWidth={picked === i ? 13 : 10} stroke={c}
            opacity={picked == null || picked === i ? 1 : .3} transform="rotate(-90 50 50)"
            strokeDasharray={`${share - gap} 100`} strokeDashoffset={-start - gap / 2} onClick={() => pick(i)}
            {...tip(<><b>{l}</b><br />{nf(value)} {unit} · {nf(share, 1)}%</>)} />
        ))}
      </svg>
      <div><span>Нийт</span><b>{nf(total)}</b></div>
    </div>
    <div className="clrRows" role="group" aria-label={title}>
      {segments.map(({ value, share, c, l }, i) => (
        <button key={i} type="button" aria-pressed={picked === i} style={{ "--state": c } as CSSProperties}
          onClick={() => pick(i)} aria-label={`${title} · ${l} · ${nf(value)} · ${nf(share, 1)}%`}>
          <i aria-hidden="true" /><span>{chartLabels[i]}</span><b>{nf(value)}</b><em>{nf(share)}%</em>
        </button>
      ))}
    </div>
  </figure>;
}

export function Screening({ assets }: { assets: Asset[]; grid?: Float32Array }) {
  const { data, screen, setScreen, setSelected, focus, prepView } = useApp();
  const count = (k: Asset["k"]) => STATES.map((_, i) => assets.filter(a => a.k === k && clearOf(a) === i).length);
  const parcels = count("p"), buildings = count("b");
  const selected = assets.find(a => a.k === focus?.k && a.id === focus.id);
  const update = (p: Partial<typeof screen>) => { setSelected(null); setScreen({...screen, ...p}); };
  const pick = (i: number) => update({ status: screen.status === i ? null : i });
  return <>
    {selected && data && <Reason a={selected} assets={data.inventory.assets} />}
    <Section title="Чөлөөлөх боломж" right={<Flag f="ТААМАГЛАЛ" />}>
      {prepView === "reloc" && <div className="row"><span className="kpiLabel">Хамрах хүрээ</span><div className="seg">
        <button className={!screen.planOnly ? "on" : ""} onClick={()=>update({planOnly:false})}>Бүх хэсэг</button>
        <button className={screen.planOnly ? "on" : ""} onClick={()=>update({planOnly:true})}>Хувилбар</button>
      </div></div>}
      <div className="clrPies">
        <ClearPie kind="parcel" counts={parcels} picked={screen.status} pick={pick} />
        <ClearPie kind="building" counts={buildings} picked={screen.status} pick={pick} />
      </div>
      {screen.status!==null && <button className="xlink" onClick={()=>update({status:null})}>Өнгөний шүүлт цэвэрлэх</button>}
    </Section>
  </>;
}

export function Exposure({ grid, slope, depth, areas, assets, title, block, onPick }: {
  title: string; block?: number; onPick?: () => void;
  grid: Float32Array; slope?: Float32Array; depth?: Float32Array; areas: number[]; assets: Asset[];
}) {
  const { suitFilter, setSuitFilter, focus, setSelected } = useApp();
  const result = useMemo(() => assess(assets,grid,slope,depth), [assets,grid,slope,depth]);
  const picked = focus && result.items.get(focus.k + focus.id);
  const band = (start: number, end: number) => {
    const levels = result.levels.slice(start,end);
    return {area:areas.slice(start,end).reduce((s,x)=>s+x,0),
      homes:levels.reduce((s,l)=>s+l.g.length+l.house.length,0)};
  };
  const top=band(0,2), mid=band(2,3), bottom=band(3,5);
  return <Section title={title} right={suitFilter && <button className="link" onClick={()=>{setSuitFilter(null);setSelected(block??null)}}>Бүгд</button>}>
    <div className="kpis three">
      <Kpi label="Тохиромжтой" unit="га" value={nf(top.area,2)} sub={`≥65 · ${nf(top.homes)} сууц`} tone="good" />
      <Kpi label="Нөхцөлтэй" unit="га" value={nf(mid.area,2)} sub={`45–64 · ${nf(mid.homes)} сууц`} tone="warn" />
      <Kpi label="Тохиромжгүй" unit="га" value={nf(bottom.area,2)} sub={`<45 · ${nf(bottom.homes)} сууц`} tone="bad" />
    </div>
    <table className="tbl"><thead><tr><th>Түвшин</th><th className="r">га</th><th className="r">Гэр</th><th className="r">Байшин</th><th className="r">Бүх барилга</th></tr></thead>
      <tbody>{result.levels.map((r,i)=><tr key={i}><td><i className="sw" style={{background:SCORE_LEVELS[i].color}} />{SCORE_LEVELS[i].label}</td>
        {(["land","g","house","b"] as const).map((kind,j)=>{
          const on=suitFilter?.kind===kind && suitFilter.level===i;
          const ids=kind==="land"?[]:r[kind];
          return <td className="r num" key={kind}><button className="link" aria-pressed={on} style={{textDecoration:on?"underline":undefined,fontWeight:on?800:undefined}}
            aria-label={SCORE_LEVELS[i].label+" · "+["Талбай","Гэр","Байшин","Бүх барилга"][j]+" · "+(kind==="land"?nf(areas[i],2)+" га":nf(ids.length))}
            onClick={()=>{onPick?.();setSelected(block??null);setSuitFilter(on?null:{block,level:i,kind,ids})}}>
            {kind==="land"?nf(areas[i],2):nf(ids.length)}</button></td>;
        })}</tr>)}
      <tr className="tot"><td>Нийт</td><td className="r num">{nf(areas.reduce((s,v)=>s+v,0),2)}</td>
        {(["g","house","b"] as const).map(k=><td key={k} className="r num">{nf(result.levels.reduce((s,l)=>s+l[k].length,0))}</td>)}</tr>
    </tbody></table>
    {suitFilter && <div className="row"><span className="muted">{SCORE_LEVELS[suitFilter.level].label} · {({land:"Талбай",g:"Гэр",house:"Байшин",b:"Бүх барилга"})[suitFilter.kind]}</span>
      </div>}
    {picked && focus && <ul className="notes"><li>{focus.k==="g"?"Гэр":"Барилга"} №{focus.id} · {nf(picked.score,1)} оноо · Усны дээд гүн {nf(picked.depth,2)} м · Хязгаарласан {nf(picked.excluded,1)}%</li></ul>}
    <div className="suitSrc">≥65 оноо · Хязгаарлалттай давхцсан {nf(result.conflict)} барилга</div>
  </Section>;
}
