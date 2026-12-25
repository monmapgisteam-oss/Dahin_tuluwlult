"use client";
import { nf } from "@/lib/format";
import { AGENT_COLOR, AGENT_NAME, EDIT, STAGE_NAME, keysOf, openPlan, ready, setDistricts, toggleBase, toggleKey, toggleNet, useDistricts, type Base } from "@/lib/districtStore";
import { NET_GROUPS, PIPES, styleOf, type NetGroup } from "@/lib/agentLayers";
import { PlanPicker } from "./ScenarioControls";
import { useApp } from "@/lib/store";
import { DISTRICT_BLD, DISTRICT_GREEN, DISTRICT_STREET, STREET_TYPE } from "@/lib/planSymbols";
import { USE, sentenceOf, shortOf, useOf } from "@/lib/districtUse";
import { Kpi, Section } from "../ui";
import s from "./DistrictPanel.module.css";

const STATE = { zoned: "хүлээж байна", drawing: "зурж байна", done: "зурсан", stopped: "зогссон" } as const;

const BASES: [Base, string, string][] = [["bld", "Барилга", DISTRICT_BLD.res.color], ["street", "Шинэ гудамж", DISTRICT_STREET.color], ["green", "Ногоон, талбай", DISTRICT_GREEN.park.color], ["zone", "Бүсийн шийдэл", USE.work.color]];

/** Зургийн давхарга: төлөвлөгөө, инженерийн чиглэл тус бүр тусдаа товчтой. Асаалттай чиглэлийн дэд давхаргыг доор нь сонгоно. */
function Layers() {
  const { board, nets, hidden, base, present } = useDistricts();
  const chip = (id: string, label: string, color: string, on: boolean, click: () => void, off = false) =>
    <button key={id} type="button" role="switch" aria-checked={on} disabled={off} onClick={click}><i style={{ background: color }} aria-hidden="true" /><span>{label}</span><b aria-hidden="true" /></button>;
  const pipe = (g: NetGroup) => PIPES.includes(g.id);
  const group = (title: string, all: string, gs: NetGroup[]) => {
    const ids = gs.filter((g) => ready(board, g.domain)).map((g) => g.id), on = nets.filter((n) => ids.includes(n));
    return <>
      <div className={s.head}><strong>{title}</strong><span>
        {all && <button type="button" disabled={on.length === ids.length} onClick={() => setDistricts({ nets: [...new Set([...nets, ...ids])] })}>{all}</button>}
        <button type="button" disabled={!on.length} aria-label={`${title}: унтраах`} onClick={() => setDistricts({ nets: nets.filter((n) => !ids.includes(n)) })}>Унтраах</button></span></div>
      <div className={s.chips}>{gs.map((g) => chip(g.id, g.label, g.color, on.includes(g.id), () => toggleNet(g.id), !ids.includes(g.id)))}</div>
    </>;
  };
  const active = NET_GROUPS.filter((g) => nets.includes(g.id) && ready(board, g.domain));
  return <Section title="Зургийн давхарга">
    <div className={s.head}><strong>Төлөвлөгөө</strong></div>
    <div className={s.chips}>{BASES.map(([k, label, color]) => chip(k, label, color, base[k], () => toggleBase(k)))}</div>
    {group("Шугам сүлжээ", "Бүгдийг асаах", NET_GROUPS.filter(pipe))}
    {group("Бусад чиглэл", "", NET_GROUPS.filter((g) => !pipe(g)))}
    {active.map((g) => keysOf(g, present).length > 1 && <fieldset key={g.id} className={s.subs}><legend>{g.label}</legend>{keysOf(g, present).map((k) =>
      <label key={k}><input type="checkbox" checked={!hidden.includes(k)} onChange={() => toggleKey(k)} /><i style={{ background: styleOf(k).color }} aria-hidden="true" />{styleOf(k).label}</label>)}</fieldset>)}
  </Section>;
}

/** Агент бүрийн хийсэн өөрчлөлт, шалтгаан; дарахад газар руу нь ойртоно */
function Work() {
  const { board, step, follow, base } = useDistricts(), steps = board?.work?.steps ?? [], now = board?.work?.now ?? [];
  if (!board || (!steps.length && !now.length)) return null;
  const what = (x: typeof steps[number]) => { const n = new Map<string, number>(); x.marks.forEach((m) => { const l = EDIT[m.do]?.label ?? m.do; n.set(l, (n.get(l) ?? 0) + 1); }); const z = board.zones.find((d) => d.id === x.zone);
    return [z && `${z.no}. ${z.name}`, ...[...n].map(([l, k]) => k > 1 ? `${l} ${k}` : l), ...x.shapes.map((q) => q.role === "school" ? "Сургууль байрлуулсан" : q.role === "kinder" ? "Цэцэрлэг байрлуулсан" : "Цэцэрлэгт хүрээлэн")].filter(Boolean).join(" · "); };
  const flag = (label: string, on: boolean, click: () => void) => <button type="button" role="switch" aria-checked={on} onClick={click}><i style={{ background: "var(--ui)" }} aria-hidden="true" /><span>{label}</span><b aria-hidden="true" /></button>;
  return <Section title="Агентуудын өөрчлөлт" right={<span className="muted">{nf(steps.length)}</span>}>
    <div className={s.chips}>{flag("Зурагт тэмдэглэх", base.work, () => toggleBase("work"))}{flag("Агентыг дагах", follow, () => setDistricts({ follow: !follow, step: null }))}</div>
    {now.map((x) => <p key={x.by + x.text} className={s.now}><i style={{ background: AGENT_COLOR[x.by] }} aria-hidden="true" /><strong>{AGENT_NAME[x.by] ?? x.by}</strong> {x.text}</p>)}
    <ul className={s.steps}>{[...steps].reverse().map((x) => <li key={x.id}><button type="button" aria-pressed={step === x.id} onClick={() => setDistricts({ step: step === x.id ? null : x.id, follow: false })}>
      <i style={x.trial ? { border: `2px solid ${AGENT_COLOR[x.by]}` } : { background: AGENT_COLOR[x.by] }} aria-hidden="true" /><span><strong>{AGENT_NAME[x.by] ?? x.by}{x.trial && " · туршиж байна"}</strong><small>{what(x)}</small>{x.why}</span><time>{x.time}</time>
    </button></li>)}</ul>
  </Section>;
}

/** Бүсчилсэн төлөвлөлт: бүс бүрийн зориулалт, ажиллаж буй агент, үр дүн. */
export default function DistrictPanel() {
  const { plan, board, focus } = useDistricts(), { scen, setScen } = useApp();
  if (!board) return null;
  const zs = board.zones, sum = (f: (r: NonNullable<typeof zs[number]["result"]>) => number) => zs.reduce((m, z) => m + (z.result ? f(z.result) : 0), 0);
  const drawn = zs.filter(z => z.rev > 0).length;
  const hasResults = zs.some(z => z.result);
  return <>
    <PlanPicker value={plan} onChange={id => { setScen({ ...scen, id }); void openPlan(id); }} />
    <div className={s.progress}>
      {drawn < zs.length && <><div><strong>Зурсан бүс</strong><span>{drawn} / {zs.length}</span></div>
      <progress value={drawn} max={zs.length || 1} aria-label="Зурсан бүс" /></>}
      {hasResults ? <dl>
        <div><dt>Шинэ сууц</dt><dd>{nf(sum(r => r.hh))}</dd></div>
        <div><dt>Шинэ барилга</dt><dd>{nf(sum(r => r.bld))}</dd></div>
        <div><dt>Үйлчилгээ, ажлын байр</dt><dd>{nf(sum(r => r.work))}</dd></div>
        <div><dt>Сургууль, цэцэрлэг</dt><dd>{nf(sum(r => r.school + r.kinder))}</dd></div>
      </dl> : <span>Бүсүүдийн тооцоо хараахан гараагүй байна.</span>}
    </div>
    <Work />
    <Layers />
    {board.norms && <Section title="Нормын шалгалт">
      <div className="kpis two"><Kpi label="Нийцсэн шаардлага" value={nf(board.norms.ok)} /><Kpi label="Үлдсэн зөрчил" value={nf(board.norms.left.length)} sub={`зөвлөмжийн ${nf(board.norms.tips)}`} /></div>
      {board.norms.left.length > 0 && <table className="tbl"><tbody>{board.norms.left.map((x) => <tr key={x.domain + x.title}><td>{x.title}<br /><small className="muted">{x.ref}</small></td><td className="r num">{x.n ? `${nf(x.n)}${x.total ? `/${nf(x.total)}` : ""}` : ""}</td></tr>)}</tbody></table>}
    </Section>}
    <Section title="Зам, гудамж"><ul className={s.key}>
      <li><i style={{ background: STREET_TYPE.existing.color }} aria-hidden="true" />{STREET_TYPE.existing.label}</li>
      <li className={s.total}><span><i style={{ background: DISTRICT_STREET.color }} aria-hidden="true" />Шинэ гудамж</span><strong>{hasResults ? `${nf(sum(r => r.street_m ?? 0) / 1000, 2)} км` : "—"}</strong></li>
    </ul></Section>
    <Section title="Бүсүүд" right={<span className="muted">Сонгосон бүс рүү ойртоно</span>}>
      <ul className={s.list}>{zs.map((z) => <li key={z.id}>
        <button type="button" aria-pressed={focus === z.id} data-state={z.state} onClick={() => setDistricts({ focus: focus === z.id ? null : z.id })}>
          <span className={s.number} style={{ borderColor: USE[useOf(z) ?? "keep"].color }}>{z.no}</span>
          <span className={s.name}><strong>{z.name}</strong><small>{board.types[z.type].label}</small></span>
          <span className={s.end}><strong>{shortOf(z)}</strong><small>{z.state === "drawing" ? `${AGENT_NAME[z.by] ?? "Төлөвлөгч"} ${STATE.drawing}` : STATE[z.state]}</small></span>
        </button>
        {focus === z.id && <div className={s.detail}>
          {z.result && <p>{sentenceOf(z)}{["core", "green"].includes(z.type) && ` ${z.why}`}</p>}
          <table className="tbl"><tbody>
            <tr><td>Үлдэх барилга</td><td className="r">{Object.entries(z.kept).map(([k, n]) => `${k} ${n}`).join(", ") || "—"}</td></tr>
            {z.result && <>
              <tr><td>Давхар</td><td className="r num">{z.result.floors ? z.result.floors.join("–") : "—"}</td></tr>
              <tr><td>Шинэ гудамж, м</td><td className="r num">{nf(z.result.street_m ?? 0)}</td></tr>
              <tr><td>Барилгажилтын коэффициент (FAR)</td><td className="r num">{z.result.far ?? "—"}</td></tr>
              <tr><td>Нягтрал, хүн/га</td><td className="r num">{z.result.dens ?? "—"}</td></tr>
              <tr><td>Ногоон, м²/хүн</td><td className="r num">{z.result.green_pp ?? "—"}</td></tr>
              <tr><td>Үлдэх барилгатай галын зай дутуу</td><td className="r num">{z.result.fire_kept ?? 0}</td></tr>
              <tr><td>Үлдэх сууцтай цонхны зай дутуу</td><td className="r num">{z.result.window_kept ?? 0}</td></tr></>}
          </tbody></table>
        </div>}
      </li>)}</ul>
    </Section>
    {board.stage.some((x) => x.state !== "done") && <Section title="Тооцооны явц">
      <ul className={s.list}>{board.stage.map((x) => <li key={x.domain}>
        <button type="button" data-state={x.state} disabled>
          <i aria-hidden="true" /><span className={s.name}><strong>{STAGE_NAME[x.domain]}</strong><small>{AGENT_NAME[x.by] ?? ""}</small></span>
          <span className={s.end}><small>{x.state === "drawing" ? "тооцоолж байна" : x.state === "done" ? "бэлэн" : STATE[x.state]}</small></span>
        </button></li>)}</ul>
    </Section>}
  </>;
}
