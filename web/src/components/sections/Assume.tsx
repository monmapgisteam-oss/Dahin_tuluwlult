"use client";
import { useApp } from "@/lib/store";
import { CATS, IND, UTYPE, type Indicator } from "@/lib/config";
import { COST_FIELDS, GROUP, ITEMS, type Group } from "@/lib/cost";
import { Flag, Num, Section } from "../ui";

const NORM_KEYS: Record<string, (keyof Indicator)[]> = { band: ["optMin", "optMax"], higher: ["target"], lower: ["best", "hardMax"] };
const KEY_LABEL: Record<string, string> = { optMin: "доод", optMax: "дээд", target: "зорилт", best: "норм", hardMax: "хязгаар" };
export default function Assume() {
  const { inds, setInds, dn, setDn, cost, setCost, reset } = useApp();
  const patch = (id: string, k: keyof Indicator, v: number) => setInds(inds.map((i) => (i.id === id ? { ...i, [k]: v } : i)));
  const wsum = inds.reduce((s, i) => s + (i.ref ? 0 : i.weight), 0);
  return (
    <>
      <div className="row"><span className="kpiLabel">Жингийн нийлбэр <b className="num">{wsum}</b></span><button className="btn" onClick={reset}>Анхны утга</button></div>
      {CATS.map((c) => (
        <Section key={c.key} title={c.label}>
          <table className="tbl edit"><thead><tr><th>Үзүүлэлт</th><th className="r">Жин</th><th className="r">Норм</th></tr></thead><tbody>
            {inds.filter((i) => i.cat === c.key && !i.ref).map((i) => (
              <tr key={i.id}><td>{IND[i.id].short} <span className="dim sm">{IND[i.id].unit}</span> <Flag f={IND[i.id].flag} /></td>
                <td className="r"><input className="cell" type="number" min={0} value={i.weight} onChange={(e) => patch(i.id, "weight", Math.max(0, +e.target.value || 0))} /></td>
                <td className="r">{i.byType ? <span className="dim sm">төрлөөр ↓</span> : NORM_KEYS[i.mode].map((k) => (
                  <label key={k} className="inl"><span className="dim sm">{KEY_LABEL[k]}</span><input className="cell" type="number" value={(i[k] as number) ?? 0} onChange={(e) => patch(i.id, k, +e.target.value || 0)} /></label>))}</td></tr>))}
          </tbody></table>
        </Section>))}
      <Section title="FAR / BCR-ийн дээд хязгаар" right={<Flag f="ШАЛГАХ" />}>
        <table className="tbl edit"><thead><tr><th>Кварталын төрөл</th><th className="r">FAR</th><th className="r">BCR, %</th></tr></thead><tbody>
          {Object.keys(dn).map((k) => <tr key={k}><td>{UTYPE[k].label}</td>
            {(["far", "bcr"] as const).map((f) => <td key={f} className="r"><input className="cell" type="number" step={f === "far" ? 0.1 : 5} value={dn[k][f]} onChange={(e) => setDn({ ...dn, [k]: { ...dn[k], [f]: +e.target.value || 0 } })} /></td>)}</tr>)}
        </tbody></table>
      </Section>
      <Section title="Санхүүгийн нөхцөл" right={<Flag f="ТААМАГЛАЛ" />}>
        {COST_FIELDS.map((f) => <Num key={f.k} label={f.label} unit={f.unit} step={f.step} value={cost[f.k]} min={f.k==="rate"?1:0} set={(v) => setCost({ ...cost, [f.k]: ["inKindShare","underSoft","underSuper"].includes(f.k)?Math.min(100,v):v })} />)}
      </Section>
      {(Object.keys(GROUP) as Group[]).map((g) => (
        <Section key={g} title={`Нэгж өртөг — ${GROUP[g].label}`} right={<Flag f="ТААМАГЛАЛ" />}>
          {ITEMS.filter((i) => i.group === g).map((i) => <Num key={i.k} label={i.label} unit={`$/${i.unit}`} step={i.usd >= 1e5 ? 50000 : i.usd >= 1000 ? 500 : 5} value={cost.usd[i.k]} set={(v) => setCost({ ...cost, usd: { ...cost.usd, [i.k]: v } })} />)}
        </Section>))}
    </>
  );
}
