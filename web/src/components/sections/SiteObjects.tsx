"use client";
import { useMemo, type CSSProperties } from "react";
import { BLD_USE, SCORE_LEVELS } from "@/lib/config";
import { mnt, nf } from "@/lib/format";
import { assess, clearOf, STATES, type Asset } from "@/lib/screening";
import { relocCost } from "@/lib/model";
import { clearanceQty } from "@/lib/clearance";
import { useApp } from "@/lib/store";
import { Flag, Kpi, Section, tip } from "../ui";

const buildingNames: Record<string, string> = {
  house: "Амины байшин", aux: "Туслах барилга", other: "Зориулалт тодорхойгүй барилга",
};

const structureLabels: Record<string, string> = {
  ger: "гэр", house: "байшин", aux: "туслах барилга", apt: "орон сууцны барилга",
  mixedres: "үйлчилгээтэй орон сууц", commercial: "үйлчилгээний барилга", industrial: "үйлдвэр, агуулах",
  public: "нийтийн барилга", edu: "боловсролын барилга", health: "эрүүл мэндийн барилга",
};

const registryNotes: Record<string, string> = {
  "Хилийн давхцал": "Газрын хил давхцсан.",
  "Зориулалт, давхрыг нягтлах": "Барилгын зориулалт, давхрын тоог шалгана.",
  "Бусад зориулалт": "Газрын зориулалтыг шалгана.",
  "Эрхийн төлөв": "Газрын эрхийн төлвийг шалгана.",
  "Холбогдсон объектгүй": "Талбарт бүртгэлтэй гэр, барилга алга.",
  "Давхардсан бүртгэл": "Давхардсан бүртгэлтэй.",
  "Чөлөөлөх боломжгүй барилгатай": "Талбарт үлдээх барилга бий.",
};

function clearanceReason(a: Asset, cls: number) {
  if (cls === 0 || a.k === "g") return "";
  if (a.k === "p") return cls === 2 ? "Талбарт үлдээх барилга бий." : "";
  if (cls === 2 && a.c2 !== 2) return "Үлдээх барилгатай залгаа хэсэг.";
  if (cls === 1 && (a.kind === "house" || a.kind === "aux")) return "Залгаа барилгатай нь хамт шалгана.";
  if (cls === 1) return "";
  if ((a.floors ?? 0) >= 3) return "Гурав ба түүнээс олон давхар барилгыг үлдээнэ.";
  if (a.kind === "commercial") return "600 м² ба түүнээс том үйлчилгээний барилгыг үлдээнэ.";
  return "Энэ зориулалтын барилгыг төлөвлөлтөд хэвээр үлдээнэ.";
}

function AssetDetails({ a, assets }: { a: Asset; assets: Asset[] }) {
  const { screen, setFocus, cost, rows, prepView, scen } = useApp();
  const lot = a.k === "p" ? a : assets.find(x => x.k === "p" && x.id === a.pid);
  const related = lot ? assets.filter(x=>x===lot || x.pid===lot.id) : [a];
  const plan = prepView === "cost" || screen.planOnly;
  const scope = rows.filter(r=>(!plan || r.redev) && r.phase<=scen.maxPhase);
  const q = clearanceQty(scope,related,scen.maxPhase);
  const rc = relocCost(q,cost);
  // Count physical structures on the lot independently of the relocation estimate.
  const structures = related.filter(x => x.k !== "p");
  const kept = structures.filter(x => x.k === "b" && clearOf(x) === 2).length;
  const counts = new Map<string, number>();
  for (const x of structures) {
    const label = structureLabels[x.kind] ?? "бусад барилга";
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const title = a.k === "g" ? "Гэр" : a.k === "p" ? "Нэгж талбар" : buildingNames[a.kind] ?? BLD_USE[a.kind]?.label ?? "Барилга";
  const cls = clearOf(a);
  const reason = clearanceReason(a, cls);
  const notes = (lot?.why?.split(" · ") ?? []).map(key => registryNotes[key] ?? key).filter(note => note && note !== reason);
  const review = cls === 1 && !reason;
  const message = review ? notes.join(" ") || "Барилгын зориулалт, давхрын тоог шалгана." : reason;
  const inScope = related.some(x => scope.some(r => r.blk === x.blk));
  const showContents = a.k === "p" || structures.length > 1;
  return <section className="mapAssetCard" aria-label={`${title} №${a.id}`}>
    <header>
      <h3>{title} <span>№{a.id}</span></h3>
      <button type="button" aria-label="Хаах" title="Хаах" onClick={() => setFocus(null)}>
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" /></svg>
      </button>
    </header>
    <div className="assetStatus" style={{ "--state": STATES[cls].c } as CSSProperties}>
      <strong>{cls === 1 ? "Чөлөөлөх эсэхийг нягтална" : STATES[cls].l}</strong>
      {message && <p>{message}</p>}
    </div>
    {a.k === "b" && <dl className="assetMetrics">
      <div><dt>Барилгын нийт талбай</dt><dd>{nf(a.area, 1)} м²</dd></div>
      <div><dt>Давхрын тоо</dt><dd>{nf(a.floors)} {a.src && <small>({a.src})</small>}</dd></div>
    </dl>}
    {lot ? <dl className="assetRows">
      <div><dt>{a.k === "p" ? "Газрын талбай" : `Нэгж талбар №${lot.id}`}</dt><dd>{nf(lot.area, 1)} м²</dd></div>
      <div><dt>{lot.right ? lot.right[0].toUpperCase() + lot.right.slice(1) + " эрх" : "Газрын эрх"}</dt><dd>{lot.status || "Тодорхойгүй"}</dd></div>
      {showContents && counts.size > 0 && <div><dt>Талбар дээр</dt><dd className="assetCounts">
        {Array.from(counts, ([label, n]) => <span key={label}>{nf(n)} {label}</span>)}
      </dd></div>}
      {showContents && kept > 0 && <div><dt>Үүнээс үлдээх барилга</dt><dd>{nf(kept)}</dd></div>}
    </dl> : <p className="assetUnlinked">Нэгж талбартай холбогдоогүй</p>}
    {!review && notes.length > 0 && <details className="assetChecks">
      <summary>Талбарын бүртгэлээс шалгах ({notes.length})</summary>
      <ul>{notes.map(note => <li key={note}>{note}</li>)}</ul>
    </details>}
    <dl className="assetRows assetTotals">
      <div><dt>{lot ? "Талбараас нүүх өрх" : "Нүүх өрх"}</dt><dd>{!inScope ? "Тооцоонд ороогүй" : q.hh ? `${nf(q.hh)} өрх` : "Байхгүй"}</dd></div>
      {prepView === "cost" && <>
        {q.landOwn + q.landPoss > 0 && <div><dt>Олговор тооцсон газар</dt><dd>{nf(q.landOwn + q.landPoss, 1)} м²</dd></div>}
        <div><dt>{lot ? "Талбарын нийт зардал" : "Нийт зардал"}</dt><dd>{rc.total > 0 ? mnt(rc.total * cost.rate) : "Тооцоогүй"}</dd></div>
      </>}
    </dl>
  </section>;
}

/** Газрын зураг дээр дарсан барилга, талбар, гэрийн карт (нүүлгэлтийн горимд) */
export function MapAssetCard() {
  const { data, focus } = useApp();
  const assets = data?.inventory.assets;
  const a = assets && focus ? assets.find((x) => x.k === focus.k && x.id === focus.id) : undefined;
  if (!a || !assets) return null;
  return <AssetDetails key={a.k + a.id} a={a} assets={assets} />;
}

const chartLabels = ["Боломжтой", "Нягтлах", "Боломжгүй"];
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
  const update = (p: Partial<typeof screen>) => { setSelected(null); setScreen({...screen, ...p}); };
  const pick = (i: number) => update({ status: screen.status === i ? null : i });
  return <>
    <Section title="Чөлөөлөх боломж" right={<Flag f="ТААМАГЛАЛ" />}>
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
