"use client";
// 08 Агентууд: чиглэл бүрийн төлөвлөлт, нормын шалгалт, олон улсын жишиг, хүний шийдэх асуулт. Тооцоог planning/*.py хийдэг, энд зөвхөн харуулна.
import { Fragment, useState, type ReactNode } from "react";
import { useApp } from "@/lib/store";
import { PLAN_IDS, PLAN_NAMES, type PlanId } from "@/lib/plans";
import { nf } from "@/lib/format";
import { OFF, agentKey, setAgents, useAgentFile, useAgents, type AgentBrief, type AgentCheck, type AgentIndex, type AgentRefs, type AgentResult, type Cell, type Verdict } from "@/lib/agentStore";
import { layerCounts, type Feature } from "@/lib/netGraphics";
import { cell, styleOf } from "@/lib/agentLayers";
import { Kpi } from "../ui";
import { PlanSelection } from "./ScenarioControls";
import s from "./Agents.module.css";

const DOMAIN: Record<string, { short: string; d: string }> = {
  zoning: { short: "Бүсчлэл, нягтрал", d: "M3 3h6v6H3zm8 0h6v6h-6zM3 11h6v6H3zm8 0h6v6h-6z" },
  transport: { short: "Зам, явган зам", d: "M6 2 3 18M14 2l3 16M10 2v3m0 4v2m0 4v3" },
  prep: { short: "Инженерийн бэлтгэл", d: "M2 17c3-3 5 1 8-2s5-1 8-3M10 2c2 3 3 4 3 6a3 3 0 0 1-6 0c0-2 1-3 3-6Z" },
  water: { short: "Ус, ариутгах татуурга", d: "M10 2c3 4 5 6 5 9a5 5 0 0 1-10 0c0-3 2-5 5-9Z" },
  heat: { short: "Дулаан", d: "M10 18a5 5 0 0 0 5-5c0-3-2-4-3-8-1 2-2 3-2 5-1-1-1-2-1-3-2 2-4 3-4 6a5 5 0 0 0 5 5Z" },
  power: { short: "Цахилгаан, гэрэлтүүлэг", d: "M11 2 4 11h5l-1 7 7-9h-5z" },
  corridor: { short: "Шугамын коридор", d: "M2 6h16M2 10h16M2 14h16M6 3v14M14 3v14" },
  social: { short: "Нийгмийн дэд бүтэц", d: "M1 8l9-4 9 4-9 4zM5 10v4c0 1 2 2 5 2s5-1 5-2v-4" },
  green: { short: "Ногоон, нар, хог", d: "M10 18v-6m0 0c-4 0-6-3-6-6 3 0 6 2 6 6Zm0 0c4 0 6-3 6-6-3 0-6 2-6 6Z" },
  clearance: { short: "Газар чөлөөлөлт", d: "M3 9 10 3l7 6v8H3zM7 11l6 4m0-4-6 4" },
  cost: { short: "Өртөг", d: "M2 6h16v9H2zM10 12.5a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" },
  check: { short: "Бие даасан шалгалт", d: "M4 10.5l4 4 8-9" },
};
const ORDER: Verdict[] = ["Зөрсөн", "Өгөгдөл дутуу", "Норм уншаагүй", "Нийцсэн"];
const TONE: Record<Verdict, "ok" | "no" | "na"> = { "Нийцсэн": "ok", "Зөрсөн": "no", "Өгөгдөл дутуу": "na", "Норм уншаагүй": "na" };
const COLUMN: Record<PlanId, string> = { soft: "Зөөлөн хот", super: "Супер блок", local20: "20 мин", terrain: "Налуу", hybrid: "Холимог" };
const Pill = ({ v }: { v: Verdict }) => <span className={`pass ${TONE[v]}`}>{v}</span>;
const Icon = ({ d }: { d: string }) => <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const limit = (c: AgentCheck) => (c.op === "between" ? cell(c.limit) : `${c.op === "<=" ? "≤" : "≥"} ${cell(c.limit)}`);
const day = (t: string) => t.slice(0, 10).replaceAll("-", ".");
const numeric = (v: unknown) => typeof v === "number";

/** Агентын тэмдэглэлийн энгийн markdown: гарчиг, жагсаалт, хүснэгт, тод бичвэр */
function Memo({ text }: { text: string }) {
  const bold = (t: string): ReactNode => t.replace(/`/g, "").split(/\*\*(.+?)\*\*/g).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x));
  const out: ReactNode[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || /^[-|: ]+$/.test(l)) continue;
    if (l.startsWith("|")) {
      const rows: string[][] = [];
      for (; i < lines.length && lines[i].trim().startsWith("|"); i++) if (!/^[-|: ]+$/.test(lines[i].trim())) rows.push(lines[i].trim().slice(1, -1).split("|").map((x) => x.trim()));
      i--;
      out.push(<table key={i} className="tbl"><thead><tr>{rows[0].map((x, j) => <th key={j}>{bold(x)}</th>)}</tr></thead>
        <tbody>{rows.slice(1).map((r, j) => <tr key={j}>{r.map((x, k) => <td key={k}>{bold(x)}</td>)}</tr>)}</tbody></table>);
    } else if (l.startsWith("#")) out.push(<h4 key={i}>{bold(l.replace(/^#+\s*/, ""))}</h4>);
    else if (/^([-*·]|\d+[.)])\s/.test(l)) out.push(<p key={i} className={s.item}>{bold(l.replace(/^[-*·]\s*/, ""))}</p>);
    else out.push(<p key={i}>{bold(l)}</p>);
  }
  return <div className={s.memo}>{out}</div>;
}

function Checks({ checks, refs, tone }: { checks: AgentCheck[]; tone: string; refs: AgentRefs | null | undefined }) {
  const sorted = ORDER.flatMap((v) => checks.filter((c) => c.verdict === v && (!tone || TONE[v] === tone)));
  return <div className={s.checks}>{sorted.map((c, i) => {
    const ref = c.clause ? refs?.clauses[c.clause] : undefined;
    return <details key={`${c.verdict}-${i}`}>
      <summary><span>{c.title}<small>{cell(c.value)} {c.unit}{c.limit != null && <> · норм {limit(c)}</>}</small></span><Pill v={c.verdict} /></summary>
      <div className={s.clause}>
        {c.note && <p>{c.note}</p>}
        {c.n_bad > 0 && <p>Зөрчилтэй {nf(c.n_bad)}{c.total ? ` / ${nf(c.total)}` : ""}: {c.where.slice(0, 24).join(", ")}{c.n_bad > 24 ? " …" : ""}</p>}
        {ref && <><p className="muted">{ref.code}, {ref.clause}{ref.page ? `, ${ref.page}-р хуудас` : ""}{c.mandatory ? "" : " · зөвлөмж"}</p>
          <p>{ref.meaning}</p>{ref.quote && <blockquote>{ref.quote}</blockquote>}</>}
      </div>
    </details>;
  })}</div>;
}

function Compare({ index, domain, site }: { index: AgentIndex; domain: string; site: string }) {
  const { scen, setScen } = useApp();
  const briefs = PLAN_IDS.map((id) => index.plans[`${id}.${site}`]?.[domain]);
  const first = briefs.find(Boolean);
  if (!first) return null;
  const at = (b: AgentBrief | undefined, k: string): Cell => b?.kpi.find((x) => x.key === k)?.value ?? null;
  return <details>
    <summary>Таван загварын харьцуулалт</summary>
    <div className={s.wide}><table className="tbl">
      <thead><tr><th />{PLAN_IDS.map((id) => <th key={id} className="r"><button type="button" className="link" aria-pressed={scen.id === id} onClick={() => setScen({ ...scen, id })}>{COLUMN[id]}</button></th>)}</tr></thead>
      <tbody>{first.kpi.map((k) => <tr key={k.key}><td>{k.label}{k.unit && <span className="dim">, {k.unit}</span>}</td>{briefs.map((b, i) => <td key={i} className="r num">{cell(at(b, k.key))}</td>)}</tr>)}
        <tr className="tot"><td>Зөрсөн шалгуур</td>{briefs.map((b, i) => <td key={i} className="r num">{b ? b.count["Зөрсөн"] : "—"}</td>)}</tr></tbody>
    </table></div>
  </details>;
}

function Detail({ r, index, site }: { r: AgentResult; index: AgentIndex; site: string }) {
  const refs = useAgentFile<AgentRefs>("refs.json"), { hidden } = useAgents(), { scen } = useApp();
  const overlay = useAgentFile<{ features: Feature[] }>(Object.keys(r.layers ?? {}).length ? `${agentKey(scen)}/${r.domain}.geojson` : null);
  const layers = Object.entries(overlay ? layerCounts(overlay.features) : r.layers ?? {});
  const [page, setPage] = useState<"summary" | "checks" | "layers" | "decision">("summary");
  const [tone, setTone] = useState("");
  const counts = { no: 0, ok: 0, na: 0 };
  r.checks.forEach(c => counts[TONE[c.verdict]]++);
  const statuses = [
    { id: "no", label: "Зөрсөн", count: counts.no },
    { id: "ok", label: "Нийцсэн", count: counts.ok },
    { id: "na", label: "Мэдээлэл дутуу", count: counts.na },
  ];
  const toggle = (k: string) => setAgents({ hidden: hidden.includes(k) ? hidden.filter((x) => x !== k) : [...hidden, k] });
  return <>
    <section className={s.result} aria-label="Сонгосон чиглэлийн дүн">
      <div className={s.meta}><span>{PLAN_NAMES[scen.id]} · {site}</span><span>{r.version}-р тооцоо · {day(r.created)}</span></div>
      <h3>{r.title}</h3>
      {r.checks.length ? <>
        <div className={s.bar} aria-hidden="true">{statuses.map(x => <i key={x.id} data-tone={x.id} style={{ flex: x.count }} />)}</div>
        <div className={s.statuses} role="group" aria-label="Шалгуурыг төлөвөөр шүүх">
          {statuses.map(x => <button type="button" key={x.id} data-tone={x.id} disabled={!x.count}
            aria-pressed={page === "checks" && tone === x.id} onClick={() => {
              setTone(page === "checks" && tone === x.id ? "" : x.id);
              setPage("checks");
            }}><b>{x.count}</b>{x.label}</button>)}
        </div>
      </> : <p className="muted">Энэ чиглэлд нормын шалгалт байхгүй.</p>}
      <div className={s.pages} role="group" aria-label="Чиглэлийн дэлгэрэнгүй">
        <button type="button" aria-pressed={page === "summary"} onClick={() => setPage("summary")}>Үзүүлэлт</button>
        {r.checks.length > 0 && <button type="button" aria-pressed={page === "checks"} onClick={() => { setTone(""); setPage("checks"); }}>Шалгалт</button>}
        {layers.length > 0 && <button type="button" aria-pressed={page === "layers"} onClick={() => setPage("layers")}>Давхарга</button>}
        <button type="button" aria-pressed={page === "decision"} onClick={() => setPage("decision")}>Үндэслэл</button>
      </div>
      {page === "summary" && <>
        <div className={`kpis two ${s.kpis}`}>{r.kpi.slice(0, 6).map((k) => <Kpi key={k.key} label={k.label} value={cell(k.value)} unit={k.unit} sub={k.note} />)}</div>
        {r.kpi.length > 6 && <details><summary>Бусад үзүүлэлт · {r.kpi.length - 6}</summary>
          <table className="tbl"><tbody>{r.kpi.slice(6).map((k) => <tr key={k.key}><td>{k.label}{k.note && <div className="dim sm">{k.note}</div>}</td><td className="r num">{cell(k.value)} <span className="dim">{k.unit}</span></td></tr>)}</tbody></table></details>}
        <details><summary>Дүгнэлт</summary><div className={s.memo}>{r.summary.map((t) => <p key={t} className={s.item}>{t}</p>)}</div></details>
        {r.memo && <details><summary>Агентын тэмдэглэл</summary><Memo text={r.memo} /></details>}
        <Compare index={index} domain={r.domain} site={site} />
      </>}
      {page === "checks" && <>
        <div className={s.filter}><span>{tone ? statuses.find(x => x.id === tone)?.label : "Бүх шалгуур"} · {tone ? statuses.find(x => x.id === tone)?.count : r.checks.length}</span>
          {tone && <button type="button" className="link" onClick={() => setTone("")}>Бүгдийг харах</button>}
        </div>
        <Checks key={tone} checks={r.checks} refs={refs} tone={tone} />
      </>}
      {page === "layers" && <>
        <div className={s.filter}><span>Зургийн давхарга</span>{layers.some(([k]) => hidden.includes(k)) && <button type="button" className="xlink" onClick={() => setAgents({ hidden: [] })}>Бүгдийг харуулах</button>}</div>
        <div className={s.layers}>{layers.map(([k, n]) => {
          const st = styleOf(k);
          return <Fragment key={k}>
            <button type="button" aria-pressed={!hidden.includes(k)} onClick={() => toggle(k)}><i style={{ background: st.color }} data-shape={st.shape} /><span>{st.label}</span><b className="num">{nf(n)}</b><span className={s.toggle} aria-hidden="true" /></button>
            {st.classes && !hidden.includes(k) && <ul>{st.classes.map((c) => <li key={c.v}><i style={{ background: c.color }} />{c.label}</li>)}</ul>}
          </Fragment>;
        })}</div>
      </>}
      {page === "decision" && <>
        {r.accepted ? <table className="tbl"><tbody><tr><td>Баталсан</td><td>{r.accepted.who} · {day(r.accepted.date)}</td></tr><tr><td>Үндэслэл</td><td>{r.accepted.why}</td></tr></tbody></table>
          : <div className="muted">Агентын санал баталгаажаагүй байна.</div>}
        {r.questions.length > 0 && <details><summary>Хариу хүлээж буй асуулт · {r.questions.length}</summary>
          <table className="tbl"><thead><tr><th>Асуулт</th><th>Хэнээс</th><th>Шийдвэр</th></tr></thead>
            <tbody>{r.questions.map((q) => <tr key={q.q}><td>{q.q}{q.why && <div className="dim sm">{q.why}</div>}</td><td>{q.who}</td><td>{q.decision || "—"}</td></tr>)}</tbody></table></details>}
        {r.assumptions.length > 0 && <details><summary>Баталгаажаагүй таамаг · {r.assumptions.length}</summary>
          <table className="tbl"><tbody>{r.assumptions.map((a) => <tr key={a.key}><td>{a.label}<div className="dim sm">{a.why}</div></td><td className="r num">{cell(a.value)} <span className="dim">{a.unit}</span></td></tr>)}</tbody></table></details>}
        {r.world.length > 0 && <details><summary>Олон улсын жишиг · {r.world.length}</summary>
          <table className="tbl"><thead><tr><th>Үзүүлэлт</th><th className="r">Энд</th><th className="r">Жишиг</th></tr></thead>
            <tbody>{r.world.map((w, i) => <tr key={i}><td>{w.title}<div className="dim sm">{w.place} · <a href={w.url} target="_blank" rel="noreferrer">{w.source}</a></div>{(w.note || refs?.benches[w.bench]) && <div className="dim sm">{w.note || refs!.benches[w.bench].lesson}</div>}</td>
              <td className="r num">{cell(w.value)} <span className="dim">{w.unit}</span></td><td className="r num">{cell(w.ref)}</td></tr>)}</tbody></table></details>}
        {Object.entries(r.tables).map(([k, t]) => <details key={k}><summary>{t.title} · {t.rows.length}</summary>
          <div className={s.wide}><table className="tbl"><thead><tr>{t.columns.map((c, i) => <th key={i} className={numeric(t.rows[0]?.[i]) ? "r" : ""}>{c}</th>)}</tr></thead>
            <tbody>{t.rows.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={j} className={numeric(v) ? "r num" : ""}>{cell(v)}</td>)}</tr>)}</tbody></table></div></details>)}
      </>}
    </section>
  </>;
}

export default function Agents() {
  const { scen } = useApp(), { domain } = useAgents();
  const index = useAgentFile<AgentIndex>("index.json"), key = agentKey(scen);
  const r = useAgentFile<AgentResult>(`${key}/${domain}.json`);
  const plan = index?.plans[key];
  return <>
    <PlanSelection />
    {scen.floorDelta !== 0 && <p className={s.notice}>Агентын тооцоонд давхрын өөрчлөлт ороогүй. Үндсэн загварын дүнг харуулж байна.</p>}
    {index === undefined ? <div className="ovSkeleton" role="status" aria-label="Ачаалж байна"><i /><i /><i /></div>
      : !index || !plan ? <p className="statusErr">Энэ хувилбарт агентын тооцоо хийгдээгүй байна.</p>
      : <>
        <section className={s.picker}>
          <header><h3>Чиглэл сонгох</h3><span>Шалгуурын тоо</span></header>
          <div className={s.key}><span data-tone="no">Зөрсөн</span><span data-tone="ok">Нийцсэн</span><span data-tone="na">Өгөгдөл, норм дутуу</span></div>
          <div className={s.domains} role="group" aria-label="Чиглэл">
            {index.order.filter((d) => plan[d]).map((d) => {
              const c = plan[d].count, na = c["Өгөгдөл дутуу"] + c["Норм уншаагүй"], label = DOMAIN[d]?.short ?? index.titles[d];
              return <button key={d} type="button" aria-pressed={domain === d} onClick={() => setAgents({ domain: d, hidden: OFF })}
                aria-label={`${label}: зөрсөн ${c["Зөрсөн"]}, нийцсэн ${c["Нийцсэн"]}, дутуу ${na}`}>
                <Icon d={DOMAIN[d]?.d ?? DOMAIN.check.d} /><span>{label}</span>
                <small className="num"><em data-tone="no">{c["Зөрсөн"] || "–"}</em><em data-tone="ok">{c["Нийцсэн"] || "–"}</em><em data-tone="na">{na || "–"}</em></small>
              </button>;
            })}
          </div>
        </section>
        {r === undefined ? <div className="ovSkeleton" role="status" aria-label="Ачаалж байна"><i /><i /></div>
          : r ? <Detail key={`${key}/${domain}`} r={r} index={index} site={scen.site} /> : <p className="statusErr">Энэ чиглэлийн тооцоо хийгдээгүй байна.</p>}
      </>}
  </>;
}
