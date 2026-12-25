"use client";

import { useState } from "react";
import { DEFAULT_COST, ITEM } from "@/lib/cost";
import { mnt, nf, usdM } from "@/lib/format";
import { exchangeHousingMnt, relocCost, scenQty, type Reloc } from "@/lib/model";
import { STATES } from "@/lib/screening";
import { useApp } from "@/lib/store";
import { Num, Section, Stack } from "../ui";
import SelbeReference from "./SelbeReference";
import css from "./CostPanel.module.css";

type Estimate = ReturnType<typeof relocCost>;
type Land = { total: number; comp: number; other: number; free: number };
const lotLabels: Record<string, string> = {
  "right:o": "Өмчлөх", "right:p": "Эзэмших / ашиглах", "status:v": "Хүчинтэй",
  "status:c": "Цуцлагдсан / дууссан", "status:o": "Бусад төлөв",
};
const groups = [
  { label: "Газрын олговор", keys: ["landOwn", "landPoss", "land2F"], color: "#639cf0" },
  { label: "Байшин, туслах барилга", keys: ["house", "aux"], color: "#46bca7" },
  { label: "Түрээс", keys: ["rent"], color: "#a498df" },
  { label: "Нүүлгэн шилжүүлэлт, хашаа, буулгалт", keys: ["ger", "yard", "demo"], color: "#d7ab65" },
  { label: "Зохион байгуулалт", keys: [], color: "#8d9eb6" },
];

function money(value: number) {
  if (value === 0) return "0 ₮";
  if (value < 1e6) return nf(value) + " ₮";
  return mnt(value);
}

function Compensation({ q, rc }: { q: Reloc; rc: Estimate }) {
  const { cost, setCost } = useApp();
  const [compare, setCompare] = useState(false);
  const share = Math.max(0, Math.min(100, cost.inKindShare));
  const [mixed, setMixed] = useState(share > 0 && share < 100 ? share : DEFAULT_COST.inKindShare);
  function change(value: number) {
    const next = Math.max(0, Math.min(100, value));
    if (next > 0 && next < 100) setMixed(next);
    setCost({ ...cost, inKindShare: next });
  }
  const homes = Math.round(rc.inKindHh);
  const build = exchangeHousingMnt(rc.inKindM2, cost);
  return <Section title="Олговрын хэлбэр" right={
    <button type="button" className={css.compareToggle} aria-expanded={compare} onClick={() => setCompare(!compare)}>
      <svg aria-hidden="true" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" viewBox="0 0 24 24">
        <path d="M3 4h7v16H3zm11 5h7v11h-7z" />
      </svg>Харьцуулах
    </button>}>
    <div className={css.split}>
      <label>Орон сууцаар <span><input type="number" min={0} max={100} aria-label="Орон сууцаар солих өрхийн хувь"
        value={share} onChange={e => change(+e.target.value)} />%</span></label>
      <span>Мөнгөөр <b>{nf(100 - share, 1).replace(/\.0$/, "")}%</b></span>
    </div>
    <input className={css.slider} type="range" aria-label="Байраар солих хувь" min={0} max={100} value={share}
      onChange={e => change(+e.target.value)} style={{ background: `linear-gradient(to right, var(--homes) ${share}%, var(--cash) ${share}%)` }} />
    <div className={css.counts}><span>{nf(homes)} өрх</span><span>{nf(q.hh - homes)} өрх</span></div>
    <div className={css.settings}>
      <Num label="Нэг байр" unit="м²" value={cost.inKindM2} set={v => setCost({ ...cost, inKindM2: v })} />
      <Num label="Түрээс" unit="сар" value={cost.rentMonths} set={v => setCost({ ...cost, rentMonths: v })} />
    </div>
    <div className={css.extra}>
      <span>Солих байр · {nf(rc.inKindM2)} м²</span><b>{money(build)}</b>
      <small>Байр барих өртөг чөлөөлөх зардалд ороогүй.</small>
    </div>
    {compare && <div className={css.compare}>
      <div><span>Байраар солих</span><span>Чөлөөлөх</span><span>Байр барих</span></div>
      {[0, mixed, 100].map(p => {
        const alt = relocCost(q, { ...cost, inKindShare: p });
        return <button type="button" key={p} aria-pressed={share === p} onClick={() => change(p)}>
          <span>{p}%<small>{nf(alt.inKindHh)} өрх</small></span>
          <b>{money(alt.total * cost.rate)}</b>
          <span>{money(exchangeHousingMnt(alt.inKindM2, cost))}<small>{nf(alt.inKindM2)} м²</small></span>
        </button>;
      })}
    </div>}
  </Section>;
}

function Breakdown({ rc }: { rc: Estimate }) {
  const { cost, setCost } = useApp();
  const rows = groups.map(group => {
    const lines = rc.lines.filter(l => group.keys.includes(l.k));
    const usd = group.keys.length ? lines.reduce((sum, l) => sum + l.usd, 0) : rc.admin;
    return { ...group, lines, usd, pct: rc.total ? usd / rc.total * 100 : 0 };
  });
  return <Section title="Зардлын задаргаа" right={<span className="muted">1 $ = {nf(cost.rate)} ₮</span>}>
    <div className={css.bar} aria-hidden="true">
      {rows.map(r => r.usd > 0 && <i key={r.label} style={{ flex: r.usd, background: r.color }} />)}
    </div>
    <div className={css.items}>
      {rows.map(r => <details key={r.label}>
        <summary title="Тоо хэмжээ, нэгж үнийг харах">
          <i style={{ background: r.color }} /><span>{r.label}</span><small>{nf(r.pct, 1)}%</small><b>{money(r.usd * cost.rate)}</b>
        </summary>
        <div className={css.prices}>
          {r.lines.map(({ k, qty, usd }) => <div key={k}>
            <label htmlFor={`price-${k}`}>{ITEM[k].label}</label>
            <div>
              <span>{nf(qty, Number.isInteger(qty) ? 0 : 1)} {ITEM[k].unit}</span> ×
              <span><input id={`price-${k}`} type="number" step="any" min={0} value={cost.usd[k]}
                aria-label={`${ITEM[k].label} · нэгж үнэ, $`}
                onChange={e => setCost({ ...cost, usd: { ...cost.usd, [k]: Math.max(0, +e.target.value) } })} /> $</span>
              <b>{usd * cost.rate >= 1e6 ? nf(usd * cost.rate / 1e6) + " сая ₮" : money(usd * cost.rate)}</b>
            </div>
          </div>)}
          {!r.keys.length && <Num label={`Суурь зардал ${money(rc.base * cost.rate)} ×`} value={cost.admin}
            set={admin => setCost({ ...cost, admin })} unit="%" />}
        </div>
      </details>)}
    </div>
  </Section>;
}

function BudgetReference({ rc }: { rc: Estimate }) {
  const { data, rows, scen, cost } = useApp();
  if (!data) return null;
  return <SelbeReference q={scenQty(data.feats, data.streets, rows, scen, cost)} rc={rc} />;
}

export default function CostPanel({ q, selectedName, land }: { q: Reloc; selectedName?: string | null; land: Land }) {
  const { cost, screen, setScreen, setSelected, clearFilters, visibleRows, rows } = useApp();
  const [reference, setReference] = useState(false);
  const rc = relocCost(q, cost);
  const total = rc.total * cost.rate;
  const filtered = selectedName || screen.status != null || screen.lot || visibleRows.length !== rows.length;
  if (screen.status === 2 || !rc.lines.some(l => l.qty > 0)) return <Section title="Газар чөлөөлөх зардал">
    <p>{screen.status === 2 ? "Чөлөөлөх боломжгүй барилга, талбарт нүүлгэн шилжүүлэлтийн зардал тооцохгүй." :
      "Сонгосон кварталд чөлөөлөх талбар, барилга, гэр алга."}</p>
    {filtered && <button className="btn" type="button" onClick={clearFilters}>Шүүлт цэвэрлэх</button>}
  </Section>;
  return <div className={css.panel}>
    {filtered && <div className={css.scope}>
      {selectedName && <button type="button" onClick={() => setSelected(null)}>{selectedName} ×</button>}
      {screen.status != null && <button type="button" onClick={() => setScreen({ ...screen, status: null })}>{STATES[screen.status].l} ×</button>}
      {screen.lot && <button type="button" onClick={() => setScreen({ ...screen, lot: null })}>{lotLabels[screen.lot]} ×</button>}
      {visibleRows.length !== rows.length && <button type="button" onClick={clearFilters}>Бүх шүүлт цэвэрлэх</button>}
    </div>}
    <section className={css.hero}>
      <header><h3>Газар чөлөөлөх зардал</h3><span>Урьдчилсан</span></header>
      <div className={css.totals}>
        <strong title={`${nf(total)} ₮ · ${usdM(rc.total)}`}>{money(total)}</strong>
        <span>Нэг өрхөд дунджаар <b>{q.hh ? money(total / q.hh) : "—"}</b></span>
      </div>
      <div className={css.stats}>
        <span>Нүүлгэн шилжүүлэх өрх<b>{nf(q.hh)}</b></span><span>Нэгж талбар<b>{nf(q.parcels)}</b></span>
        <span>Олговортой газар<b>{nf((q.landOwn + q.landPoss) / 1e4, 2)} га</b></span>
      </div>
    </section>
    {q.hh > 0 && <Compensation q={q} rc={rc} />}
    <Breakdown rc={rc} />
    <div className={css.more}>
      <details>
        <summary>{selectedName ?? (visibleRows.length === rows.length ? "Төслийн газар" : "Шүүсэн кварталын газар")} · нийт талбай<span>{nf(land.total, 1)} га</span></summary>
        <div><Stack fmt={v => `${nf(v, 1)} га`} segs={[
          { key: "comp", label: "Олговортой газар", value: land.comp, color: "#36b38a" },
          { key: "other", label: "Бусад нэгж талбар", value: land.other, color: "#8a939c" },
          { key: "free", label: "Талбаргүй газар", value: land.free, color: "#c9d0d6" }]} /></div>
      </details>
      <details onToggle={e => setReference(e.currentTarget.open)}>
        <summary>Жишиг төсөвтэй харьцуулах<span>6-р багц</span></summary>
        {reference && <BudgetReference rc={rc} />}
      </details>
    </div>
  </div>;
}
