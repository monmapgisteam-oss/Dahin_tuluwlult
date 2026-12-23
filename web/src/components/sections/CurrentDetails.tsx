"use client";

import { useMemo } from "react";
import traffic from "@/config/planTraffic.json";
import { vacantSummary, type baseline, type Reach } from "@/lib/baseline";
import { HH, IND, P, UTYPE } from "@/lib/config";
import { nf, pct } from "@/lib/format";
import { type Row, useApp } from "@/lib/store";
import { setTraffic, useTraffic } from "@/lib/trafficStore";
import { Flag, Kpi, Section, tip } from "../ui";
import styles from "./CurrentReport.module.css";

// Хэсгийн бүх 6 төрөл (units.utype) — нийлбэр нь бүх төсөл
const presets = [
  { id: "all", label: "Бүх төсөл" },
  { id: "ger", label: UTYPE.ger.label },
  { id: "apt", label: UTYPE.apt.label },
  { id: "mixed", label: "Үйлчилгээ" },
  { id: "public", label: "Нийгэм" },
  { id: "industrial", label: "Үйлдвэр" },
  { id: "vacant", label: UTYPE.vacant.label },
] as const;

export function BaselineScope({ scope }: { scope: Row[] }) {
  const { data, section, filters, toggleFilter, clearFilters, rows, selected, setSelected, setMetric, households } = useApp();
  const { types, homes, levels } = filters;
  const floodView = section === "suit";
  const area = data && scope.length === rows.length ? data.meta.areaHa : scope.reduce((sum, r) => sum + r.area_ha, 0);
  const pop = scope.reduce((sum, r) => sum + r.pop, 0);
  const sampleHh = homes.reduce((n, key) => n + scope.reduce((sum, r) => sum + (households.get(r.blk)?.[key] ?? 0), 0), 0);
  const active = selected != null || levels.length || homes.length || types.length > 1
    ? null : types[0] ?? "all";
  function choose(id: typeof presets[number]["id"]) {
    clearFilters();
    if (id === "vacant" && !floodView) setMetric("score");
    if (id !== "all") toggleFilter("types", id);
  }
  return <>
    <div className="segTabs scopeTabs" role="group" aria-label="Үнэлгээний хамрах хүрээ">
      {presets.map(p => { const rs = p.id === "all" ? rows : rows.filter(r => r.utype === p.id);
        return <button key={p.id} type="button" className={active === p.id ? "on" : ""} disabled={!rs.length}
          aria-pressed={active === p.id} onClick={() => choose(p.id)}
          {...tip(`${p.id === "all" ? "Бүх төсөл" : UTYPE[p.id].label} · ${rs.length} хэсэг · ${nf(rs.reduce((s, r) => s + r.area_ha, 0), 1)} га`)}>{p.label}</button>; })}
    </div>
    {(floodView ? selected == null : active !== "vacant") && <ul className="notes" role="status">
      <li>{selected == null ? nf(scope.length) + " хэсэг" : <button className="link" type="button" onClick={() => setSelected(null)}
        aria-label="Хэсгийн сонголтыг цуцлах">{rows.find(r => r.blk === selected)?.name} ×</button>} · {nf(area, 1)} га · {nf(pop / P.pop.hhSize)} өрх · ≈ {nf(pop)} хүн</li>
      {!!homes.length && <li>{homes.map(k => HH[k][0]).join(", ")} · {nf(sampleHh)} өрх</li>}
    </ul>}
  </>;
}

export function UrbanBasis({ base, full, unit }: { base: ReturnType<typeof baseline>; full: boolean; unit: Row | null }) {
  const { data, inds } = useApp();
  if (!data) return null;
  const { area, fp, gfa } = base;
  const densityArea = full ? data.meta.areaHa : area;
  const green = full ? data.meta.greenM2 : base.greenM2;
  const pop = full ? data.meta.pop : base.pop;
  const target = inds.find(i => i.id === "green")?.target;
  const short = target != null && pop > 0 ? Math.max(0, pop * target - green) : null;
  return <details>
    <summary>Талбай, нягтшил, ногоон байгууламж</summary>
    <table className="tbl">
      <thead><tr><th>Үзүүлэлт</th><th className="r">Тооцсон хэмжээ</th><th className="r">Хуваасан хэмжээ</th></tr></thead>
      <tbody>
        <tr><td>FAR · давхрууд</td><td className="r num">{nf(gfa)} м²</td><td className="r num">{nf(area * 1e4)} м²</td></tr>
        <tr><td>BCR · суурь</td><td className="r num">{nf(fp)} м²</td><td className="r num">{nf(area * 1e4)} м²</td></tr>
        <tr><td>Нягтшил</td><td className="r num">{nf(pop)} хүн</td><td className="r num">{nf(densityArea, 2)} га</td></tr>
        <tr><td>Хил доторх ногоон</td><td className="r num">{nf(green)} м²</td><td className="r num">{pop ? nf(pop) + " хүн" : "—"}</td></tr>
      </tbody>
    </table>
    {!unit && short != null && short > 0 && <div className="muted">Ногоон талбайн дутагдал · {nf(short / 1e4, 2)} га</div>}
  </details>;
}

export function VacantSites({ scope, onlyVacant }: { scope: Row[]; onlyVacant: boolean }) {
  const { clearFilters, toggleFilter, setMetric, selected, setSelected, go } = useApp();
  const v = useMemo(() => vacantSummary(scope), [scope]);
  if (!v.rows.length) return null;
  function showSites(live: boolean) {
    clearFilters();
    if (live) go("prep", "site");
    else setMetric("score");
    toggleFilter("types", "vacant");
    if (selected != null) setSelected(selected);
  }
  return <Section title={selected == null ? "Сул талбайн тохиромж" : v.rows[0].name + " · газрын тохиромж"}
    right={<span className="muted">{v.rows.length} хэсэг · {nf(v.area, 2)} га</span>}>
    <div className="kpis two">
      <Kpi label="Дундаж оноо" value={nf(v.site, 1)} unit="/ 100" icon="score" sub="Анхдагч жин, бороо" />
      <Kpi label="Тохиромжтой газар" value={nf(v.site_ha, 2)} unit="га" icon="area"
        sub={v.site_ok == null ? "Өгөгдөл дутуу" : pct(v.site_ok, 1) + " · ≥ " + P.suit.okMin + " оноо"} />
    </div>
    {onlyVacant && selected == null && <table className="tbl pick">
      <thead><tr><th>Хэсэг</th><th className="r">Оноо</th><th className="r">Тохиромжтой, га</th><th className="r">Эзлэх хувь</th></tr></thead>
      <tbody>{v.rows.map(r => <tr key={r.blk} onClick={() => setSelected(r.blk)} tabIndex={0}
        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelected(r.blk); } }}>
        <td>{r.name}</td><td className="r num">{nf(r.site, 1)}</td>
        <td className="r num">{nf(r.site_ha, 2)}</td><td className="r num">{pct(r.site_ok, 0)}</td>
      </tr>)}</tbody>
    </table>}
    <ul className="notes">
      {v.coverage < v.area && <li>Үнэлсэн талбай · {nf(v.coverage, 2)} га</li>}
      {!onlyVacant && <li><button className="link" type="button" onClick={() => showSites(false)}>Сул талбайг ялгах →</button></li>}
      {selected != null && <li><button className="link" type="button" onClick={() => setSelected(null)}>Сонголт цуцлах</button></li>}
      <li><button className="link" type="button" onClick={() => showSites(true)}>Сонгосон жингээр харах →</button></li>
    </ul>
  </Section>;
}

export function WalkingAccess({ access, pop, social }: { access: Reach[]; pop: number; social: ReturnType<typeof baseline>["social"] }) {
  const { metric, setMetric, filters, rows, visibleRows, selected, setSelected, pubOnly, setPubOnly, inds, setInds } = useApp();
  const setRadius = (id: string, radius: number) => setInds(inds.map(i => i.id === id ? { ...i, radius } : i));
  const label = (id: string) => pubOnly && id === "school" ? "Төрийн сургууль"
    : pubOnly && id === "health" ? "Өрхийн ЭМТ" : IND[id].short;
  const hh = (people: number) => nf(people / P.pop.hhSize);
  const distance = (m: number | null) => m == null ? "—" : nf(m) + " м";
  const targets = selected == null && visibleRows.length > 1 ? access.filter(a => a.gaps.length > 0) : [];
  return <Section title="Явган хүртээмж" right={<span className="muted">{hh(pop)} өрх</span>}>
    {!pop ? <span className="muted">Сонгосон хүрээнд сууцны бүртгэл алга.</span> : <>
      <table className={`tbl pick ${styles.access}`}>
        <thead><tr><th>Үйлчилгээ</th><th className="r">Дундаж</th><th className="r">Хамралт</th><th className="r" title="Хамрах зайнаас хол байгаа өрх">Хол байгаа өрх</th></tr></thead>
        <tbody>{access.map(a => {
          const toggle = () => setMetric(metric === a.id ? (a.id === "bus" ? "cat:logistic" : "cat:social") : a.id);
          return <tr key={a.id} className={metric === a.id ? "on" : ""} onClick={toggle} tabIndex={0}
            onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } }}
            {...tip(<><b>{label(a.id)} · {a.radius} м</b><br />Хүрэх зайд {hh(a.near)} өрх · {nf(a.near)} хүн<br />Үүнээс хол {hh(a.outside)} өрх · {nf(a.outside)} хүн<br />Зайг ойролцоолсон {hh(a.estimated)} өрх<br />Зай тодорхойгүй {hh(a.missing)} өрх</>)}>
            <td>{label(a.id)} <small>{a.radius} м</small></td>
            <td className="r num">{distance(a.mean)}</td>
            <td className="r num"><b>{pct(a.coverage, 1)}</b>
              {a.coverage != null && <div className={styles.coverage}><span style={{ width: `${a.coverage}%` }} /></div>}</td>
            <td className="r num">{a.known ? hh(a.outside) : "—"}</td>
          </tr>;
        })}</tbody>
      </table>
      {social && social.known > 0 && <div className={styles.social}>
        <span>Цэцэрлэг, сургууль, {pubOnly ? "өрхийн ЭМТ" : "эмнэлэг"}</span>
        <div>Гурвууланд ойр <b>{hh(social.all)} өрх</b></div>
        <div>Гурвуулангаас хол <b>{hh(social.none)} өрх</b></div>
      </div>}
      <div className={styles.folds}>
        <details><summary>Явган зайны тохиргоо</summary>
          <div className={styles.settings}>
            {access.map(a => <label key={a.id}>{IND[a.id].short}
              <select value={a.radius} onChange={e => setRadius(a.id, +e.target.value)}>
                {P.radii.map(r => <option key={r} value={r}>{r} м</option>)}
              </select>
            </label>)}
            {social && <label className="chk">Зөвхөн төрийн сургууль, өрхийн ЭМТ
              <input type="checkbox" checked={pubOnly} onChange={e => setPubOnly(e.target.checked)} />
            </label>}
          </div>
        </details>
        {targets.length > 0 && <details><summary>Хамрагдаагүй өрх хамгийн олонтой хэсэг</summary>
          <table className="tbl">
            <thead><tr><th>Үйлчилгээ</th><th className="r">Хэсэг</th><th className="r" title="Хамрах зайнаас хол байгаа өрх">Хол байгаа өрх</th></tr></thead>
            <tbody>{targets.map(a => {
              const gap = a.gaps[0], name = rows.find(r => r.blk === gap.blk)?.name;
              return <tr key={a.id}><td>{label(a.id)}</td><td className="r"><button type="button" className="link"
                onClick={() => { if (!filters.levels.length) setMetric(a.id); setSelected(gap.blk); }}
                aria-label={label(a.id) + " · " + name + " хэсгийг сонгох"}>{name} →</button></td>
                <td className="r num">{hh(gap.outside)}</td></tr>;
            })}</tbody>
          </table>
        </details>}
        <details><summary>Явган зай · 50% ба 90%</summary>
          <table className="tbl">
            <thead><tr><th>Үйлчилгээ</th><th className="r">50%</th><th className="r">90%</th><th className="r">Тоймлосон, өрх</th></tr></thead>
            <tbody>{access.map(a => <tr key={a.id}><td>{label(a.id)}</td>
              <td className="r num">{distance(a.median)}</td><td className="r num">{distance(a.p90)}</td>
              <td className="r num">{hh(a.estimated)}</td></tr>)}</tbody>
          </table>
        </details>
        {access.some(a => a.id === "school") && <details>
          <summary>Суудал, орны тооцоот хэрэгцээ</summary>
          <table className="tbl">
            <thead><tr><th>Үйлчилгээ</th><th className="r">1,000 хүнд</th><th className="r">Нийт хэрэгцээ</th></tr></thead>
            <tbody>{[
              { name: "Сургууль", unit: "суудал", n: P.service.schoolPer1000 },
              { name: "Цэцэрлэг", unit: "суудал", n: P.service.kinderPer1000 },
              { name: "Эмнэлэг", unit: "ор", n: P.service.bedsPer1000 },
            ].map(r => <tr key={r.name}><td>{r.name}</td><td className="r num">{nf(r.n)}</td>
              <td className="r num">{nf(Math.ceil(pop * r.n / 1000))} {r.unit}</td></tr>)}</tbody>
          </table>
        </details>}
      </div>
    </>}
  </Section>;
}

export function BaselineTraffic({ households }: { households: number }) {
  const { go } = useApp();
  const { results, busy, prog } = useTraffic();
  const { carsPerHh, peakShare } = P.traffic;
  const now = results.now ?? traffic.now.sim;
  return <Section title="Өглөөний оргил цаг" right={<Flag f="ТААМАГЛАЛ" />}>
    <div className="row"><span className="kpiLabel">Сонгосон өрхүүдээс гарах</span>
      <span className="num">{nf(households * carsPerHh * peakShare)} машин/ц</span></div>
    <div className="notes">Одоогийн сүлжээ · {nf(now.hh)} өрх</div>
    <div className="kpis two">
      <Kpi label="Дундаж хурд" value={nf(now.kmh, 1)} unit="км/ц"
        sub={<span {...tip(`${nf(now.runs)} давталт · ${nf(now.kmhRange[0], 1)}–${nf(now.kmhRange[1], 1)} км/ц`)}>{pct(now.stopped, 1)} зогсолт</span>} />
      <Kpi label="Гарц хүртэл" value={nf(now.tripMin, 1)} unit="мин" sub={nf(now.tripsH) + " машин/ц гарсан"} />
    </div>
    <ul className="notes">
      <li>Нийт {nf(now.genH)} аялал/ц · Гарцад хүрсэн {pct(now.served, 1)}</li>
      <li><button type="button" className="link" onClick={() => {
        setTraffic({ view: "now", playing: false, live: null });
        go("prep", "benefit", "traffic");
      }}>{busy === "now" ? "Тооцож байна · " + pct(prog * 100) : "Замын ачаалал харьцуулах"} →</button></li>
    </ul>
  </Section>;
}
