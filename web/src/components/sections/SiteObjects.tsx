"use client";
import { useMemo, type CSSProperties } from "react";
import { BLD_GROUP, BLD_USE, SCORE_LEVELS, type StructureGroup } from "@/lib/config";
import { mnt, nf } from "@/lib/format";
import { assess, clearOf, STATES, type Asset } from "@/lib/screening";
import { relocCost } from "@/lib/model";
import { clearanceQty } from "@/lib/clearance";
import { useApp } from "@/lib/store";
import { Flag, Kpi, Section, tip } from "../ui";
import styles from "./BuildingTypes.module.css";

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
      <div><dt>{lot ? "Талбараас нүүлгэн шилжүүлэх өрх" : "Нүүлгэн шилжүүлэх өрх"}</dt><dd>{!inScope ? "Тооцоонд ороогүй" : q.hh ? `${nf(q.hh)} өрх` : "Байхгүй"}</dd></div>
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
  const { screen, setScreen, setSelected } = useApp();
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
    <BuildingTypes assets={assets} status={screen.status} pick={pick} />
  </>;
}

const structureIcons: Record<StructureGroup, string> = {
  house: "M3 11 12 3l9 8M5 10v11h5v-7h4v7h5V10",
  apt: "M3 21h18M5 21V3h10v18m0-13h4v13M8 7h.5m3 0h.5M8 11h.5m3 0h.5M8 15h.5m3 0h.5M9 21v-2h2v2",
  service: "M4 11v10h16V11M2 9l2-6h16l2 6a2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0 2.5 2.5 0 0 1-5 0ZM8 21v-6h4v6",
  industrial: "M3 21V11l6-4v5l6-4v4h2l1-9h2l1 18ZM6 16h1m4 0h1m4 0h1",
  aux: "M3 21V8l9-5 9 5v13H3Zm4 0V11h10v10M7 14h10M7 17h10",
  ger: "M2 12l7-5h6l7 5v7H2Zm0 0h20M9 19v-5h6v5M9 7V5h6v2M5 12l5-5m9 5-5-5",
};
const statusIcons = [
  "M5 12l4 4L19 6", "M10 17a7 7 0 1 1 0-14 7 7 0 0 1 0 14Zm5-2 6 6", "M6 6l12 12M6 18 18 6",
];
const stateStyle = (i: number) => ({ "--state": STATES[i].c } as CSSProperties);
function StateIcon({ i }: { i: number }) {
  return <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor"
    strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={statusIcons[i]} /></svg>;
}

/** Нэг бүртгэлийг төрөл, зориулалт тус бүрд нэг удаа тоолно. */
function BuildingTypes({ assets, status, pick }: { assets: Asset[]; status: number | null; pick: (i: number) => void }) {
  const { groups, uses } = useMemo(() => {
    const groupLabels = { ...BLD_GROUP, ger: "Гэр" };
    const groups = (Object.keys(groupLabels) as StructureGroup[]).map(key => ({
      key, label: groupLabels[key], counts: STATES.map(() => 0),
    }));
    const uses = [...Object.keys(BLD_USE), "ger"].map(key => ({
      key, label: key === "ger" ? "Гэр" : BLD_USE[key].label, counts: STATES.map(() => 0),
    }));
    const byGroup = new Map(groups.map(r => [r.key, r.counts]));
    const byUse = new Map(uses.map(r => [r.key, r.counts]));
    for (const a of assets) {
      if (a.k === "p") continue;
      const key = a.k === "g" ? "ger" : BLD_USE[a.kind] ? a.kind : "other";
      const i = clearOf(a);
      byGroup.get(key === "ger" ? key : BLD_USE[key].group)![i]++;
      byUse.get(key)![i]++;
    }
    return { groups, uses };
  }, [assets]);
  const visible = <T extends { counts: number[] },>(rows: T[]) => rows.map(row => {
    const total = row.counts.reduce((sum, value) => sum + value, 0);
    return { ...row, total, count: status === null ? total : row.counts[status] };
  }).filter(row => row.count > 0);
  const types = visible(groups);
  const details = visible(uses).sort((a, b) => b.count - a.count);
  const total = types.reduce((sum, row) => sum + row.count, 0);
  const gers = types.find(row => row.key === "ger")?.count ?? 0;
  const max = Math.max(1, ...types.map(row => row.count));
  const empty = <p className={styles.empty}>Шүүлтэд тохирох барилга, гэр алга.</p>;
  return <>
    <Section title="Барилгын төрөл" right={<span className={styles.summary}>{nf(total - gers)} барилга · {nf(gers)} гэр</span>}>
      <div className={styles.filters} role="group" aria-label="Чөлөөлөх боломжоор шүүх">
        {STATES.map(({ l }, i) => <button key={l} type="button" aria-pressed={status === i}
          style={stateStyle(i)} onClick={() => pick(i)}><StateIcon i={i} />{chartLabels[i]}</button>)}
      </div>
      {total === 0 ? empty : <ul className={styles.types}>
        {types.map(({ key, label, count, counts }) => <li key={key} tabIndex={0}
          {...tip(<><b>{label}</b><br />{chartLabels.map((name, i) => <span key={name}>{name} · {nf(counts[i])}<br /></span>)}</>)}>
          <svg className={styles.icon} width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={structureIcons[key]} /></svg>
          <span>{label}</span>
          <b>{nf(count)}</b><small aria-label={`Нийт ${nf(total)} объектын ${nf(count / total * 100, 1)}%`}>{nf(count / total * 100, 1)}%</small>
          <div className={styles.track} aria-hidden="true">
            {counts.map((n, i) => n > 0 && (status === null || status === i) &&
              <i key={i} style={{ width: n / max * 100 + "%", backgroundColor: STATES[i].c }} />)}
          </div>
        </li>)}
      </ul>}
    </Section>
    <Section title="Барилгын зориулалт" right={status === null ?
      <span className={styles.summary}>{nf(details.length)} ангилал</span> :
      <button className={styles.clear} type="button" style={stateStyle(status)} onClick={() => pick(status)}
        aria-label="Өнгөний шүүлт цэвэрлэх">{chartLabels[status]} ×</button>}>
      {!details.length ? empty : <table className={styles.table}>
        <thead><tr>
          <th scope="col">Зориулалт</th>
          {status === null ? STATES.map(({ l }, i) => <th scope="col" key={l}>
            <button type="button" style={stateStyle(i)} aria-label={l} title={l} onClick={() => pick(i)}><StateIcon i={i} /></button>
          </th>) : <><th scope="col">Нийт</th><th scope="col">Хувь</th></>}
          <th scope="col">{status === null ? "Нийт" : chartLabels[status]}</th>
        </tr></thead>
        <tbody>{details.map(({ key, label, counts, count, total: rowTotal }) => <tr key={key}>
          <th scope="row">{label}</th>
          {status === null ? counts.map((n, i) => <td key={i} style={stateStyle(i)}>
            {n ? <span>{nf(n)}</span> : "–"}
          </td>) : <><td>{nf(rowTotal)}</td><td style={stateStyle(status)}><span>{nf(count / rowTotal * 100)}%</span></td></>}
          <td><b>{nf(count)}</b></td>
        </tr>)}</tbody>
      </table>}
    </Section>
  </>;
}

export function Exposure({ grid, slope, depth, areas, assets, title, block }: {
  title: string; block?: number;
  grid: Float32Array; slope?: Float32Array; depth?: Float32Array; areas: number[]; assets: Asset[];
}) {
  const { suitFilter, setSuitFilter, setSelected } = useApp();
  const result = useMemo(() => assess(assets,grid,slope,depth), [assets,grid,slope,depth]);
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
    <ExposureTable result={result} areas={areas} block={block} />
  </Section>;
}

export function ExposureTable({ result, areas, block, onPick }: {
  result: ReturnType<typeof assess>; areas: number[]; block?: number; onPick?: () => void;
}) {
  const { suitFilter, setSuitFilter, focus, setSelected } = useApp();
  const picked = focus && result.items.get(focus.k + focus.id);
  return <>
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
  </>;
}
