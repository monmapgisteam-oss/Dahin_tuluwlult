"use client";

import { useMemo, useState } from "react";
import { useApp } from "@/lib/store";
import { P } from "@/lib/config";
import {
  BENEFITS, DEFAULT_RATES, SELBE_EMISSION, benefitBreaks, benefitClass, benefitText, benefitValue, coverage, environmentalLoad,
  greenPerPerson, isService, meanDistance, setRates, signed, sumImpacts, useBenefit, useRates,
  type Benefit, type BenefitId, type Impact, type Rates, type Service,
} from "@/lib/benefit";
import { relocCost, relocQty, scenFin, scenQty, type ScenQty } from "@/lib/model";
import { PLAN_OPTIONS } from "@/lib/plans";
import { mnt, nf, usdM } from "@/lib/format";
import { Flag, HBars, Kpi, Num, Section } from "../ui";
import Traffic from "./Traffic";

type Comparison = [string, number | null, number | null, number?];
function Compare({ rows }: { rows: Comparison[] }) {
  return <table className="tbl">
    <thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Дараа</th><th className="r">Зөрүү</th></tr></thead>
    <tbody>{rows.map(([label, b, a, digits = 0]) => <tr key={label}>
      <td>{label}</td>
      <td className="r num">{nf(b, digits)}</td>
      <td className="r num">{nf(a, digits)}</td>
      <td className="r num">{signed(a == null || b == null ? null : a - b, digits)}</td>
    </tr>)}</tbody>
  </table>;
}

const chipValue = (u: Impact, id: BenefitId) => {
  if (id === "traffic") return "Симуляци";
  if (id === "latrine") return u.latrine == null ? "Хувь оруулах" : signed(-u.latrine) + " өрх";
  if (id === "stove") return signed(-u.stove) + " өрх";
  if (id === "homes") return signed(u.homes) + " өрх";
  if (id === "green") return u.green == null ? "—" : signed(u.green / 1e4, 1) + " га";
  const change = benefitValue(u, id);
  return change == null ? "—" : benefitText(change, id);
};

function Environmental({ impact, air }: { impact: Impact; air: boolean }) {
  const { cost, setCost } = useApp();
  const input = useRates();
  const [movers, setMovers] = useState(false);
  const cohort = movers ? impact.removedHh : impact.lowHh;
  const gers = movers ? impact.movingGers : impact.gerHh;
  const { before: b, after: a, retired, cleaned, pending } = environmentalLoad(cohort, cost.coalT, input, impact.removedHh);
  const change = (old: number | null, next: number | null) =>
    old == null || next == null || old === 0 ? "—" : signed(100 * (next - old) / old, 1) + "%";
  const tonnes = (kg: number | null) => kg == null ? null : kg / 1000;
  const rateKey = air ? "heatShare" : "sewerShare";
  const defaultModel = air ? {
    stoveShare: DEFAULT_RATES.stoveShare, heatShare: DEFAULT_RATES.heatShare, homesPerFlue: DEFAULT_RATES.homesPerFlue,
    emission: null, replacement: null,
  } : {
    pitShare: null, homesPerPit: null, sewerShare: DEFAULT_RATES.sewerShare, cleanupShare: null,
    sludge: DEFAULT_RATES.sludge, nitrogen: DEFAULT_RATES.nitrogen,
  };
  const field = (key: keyof Rates, title: string, unit: string, step = 1) => {
    const limit = unit === "%" ? 100 : undefined;
    const min = key === "homesPerPit" || key === "homesPerFlue" ? 1 : 0;
    return <label key={key} className="numRow">
      <span>{title}</span>
      <span className="numIn">
        <input type="number" step={step} min={min} max={limit} placeholder="—" value={input[key] ?? ""} onChange={e => {
          const x = e.target.valueAsNumber;
          if (Number.isFinite(x)) setRates({ [key]: Math.max(min, Math.min(limit ?? Infinity, x)) });
          else if (DEFAULT_RATES[key] == null) setRates({ [key]: null });
        }} />
        <em>{unit}</em>
      </span>
    </label>;
  };
  if (!impact.lowHh) return <p className="muted">Гэр, байшинд суудаг өрх бүртгэгдээгүй.</p>;
  return <div className="ctl">
    <div className="row">
      <div className="seg" role="group" aria-label="Харьцуулах өрхүүд">
        <button className={!movers ? "on" : ""} aria-pressed={!movers} onClick={() => setMovers(false)}>Гэр, байшин</button>
        <button className={movers ? "on" : ""} aria-pressed={movers} onClick={() => setMovers(true)}>Нүүх өрх</button>
      </div>
      <Flag f="ТААМАГЛАЛ" />
    </div>
    <span className="muted">{nf(cohort)} өрх · {nf(gers)} гэр, {nf(cohort - gers)} байшин
      {!movers && <> · {nf(impact.lowHh - impact.removedHh)} өрх үлдэнэ</>}</span>
    {impact.removedHh > 0 ? <div className="row">
      <span className="kpiLabel">{air ? "Дулаанд" : "Бохирын шугамд"} холбогдох хувь</span>
      <div className="seg" role="group" aria-label="Холболтын хувийг турших">
        {[50, 75, 100].map(v => <button key={v} aria-pressed={input[rateKey] === v} className={input[rateKey] === v ? "on" : ""}
          onClick={() => setRates({ [rateKey]: v })}>{v}%</button>)}
      </div>
    </div> : <span className="muted">Нүүх өрх байхгүй.</span>}
    {!air && input.pitShare == null && <span className="muted" role="status">Нүхэн жорлонгийн бүртгэл дутуу</span>}
    {!air && field("pitShare", "Нүхэн жорлон ашигладаг өрх", "%")}
    <div className="row">
      {air ? <button className="xlink" onClick={() => setRates({ emission: SELBE_EMISSION, replacement: 0 })}>
        Сэлбийн жишиг · Төвлөрсөн дулаан
      </button> : <button className="xlink" onClick={() => setRates({ pitShare: 100, homesPerPit: 1 })}>
        1 жорлон / өрх
      </button>}
      <button className="xlink" onClick={() => setRates(defaultModel)}>Анхны утга</button>
    </div>
    {air ? <>
      <div className="kpis two" aria-live="polite">
        <Kpi label="Ашиглах яндан" value={change(b.flues, a.flues)} sub={signed(a.flues - b.flues) + " яндан"} />
        <Kpi label="PM2.5 ялгарал" value={change(b.pmKg, a.pmKg)}
          sub={a.pmKg == null || b.pmKg == null ? "Коэффициент оруулна" : signed((a.pmKg - b.pmKg) / 1000, 2) + " т/жил"} />
      </div>
      <Compare rows={[
        ["Зуухтай өрх", b.stoves, a.stoves], ["Ашиглах яндан", b.flues, a.flues],
        ["Түлш, т/жил", b.coal, a.coal, 1], ["PM2.5, т/жил", tonnes(b.pmKg), tonnes(a.pmKg), 2],
      ]} />
      {input.emission === SELBE_EMISSION && <span className="muted">Сэлбийн жишиг · {SELBE_EMISSION} кг/т</span>}
      <details>
        <summary>Зуух, түлш, PM2.5-ын тохиргоо</summary>
        <div>
          {field("stoveShare", "Зуух хэрэглэдэг өрх", "%")}
          {field("homesPerFlue", "Нэг яндан ашиглах өрх", "өрх/яндан", 0.1)}
          {field("heatShare", "Дулаанд холбогдох хувь", "%")}
          <Num label="Түлшний хэрэглээ" value={cost.coalT} step={0.1} unit="т/өрх·жил" set={coalT => setCost({ ...cost, coalT })} />
          {field("emission", "Зуухны PM2.5", "кг/т түлш", 0.01)}
          {field("replacement", "Сууцны шинэ халаалтын PM2.5", "кг/өрх·жил", 0.01)}
        </div>
      </details>
    </> : <>
      <Compare rows={[
        ["Ашиглах өрх", b.pitHomes, a.pitHomes], ["Ашиглах жорлон", b.pits, a.pits], ["Хэрэглэгч", b.users, a.users],
        ["Лаг, м³/жил", b.sludge, a.sludge, 1], ["Азот, т/жил", b.nitrogen, a.nitrogen, 2],
      ]} />
      {field("homesPerPit", "Нэг жорлон ашиглах өрх", "өрх/жорлон", 0.1)}
      {retired != null && retired > 0 && <>
        {field("cleanupShare", "Нөхөн сэргээх нүхний хувь", "%")}
        <div className="kpis two" aria-live="polite">
          <Kpi label="Ашиглахаа болих" value={nf(retired)} unit="нүх" sub={cleaned == null ? "Нөхөн сэргээлт тодорхойгүй" : nf(cleaned) + " нүхийг сэргээнэ"} />
          <Kpi label="Цэвэрлэхээр үлдэх" value={nf(pending)} unit="нүх" tone={pending ? "warn" : undefined} />
        </div>
      </>}
      <details>
        <summary>Холболт, Сэлбийн жишиг коэффициент</summary>
        <div>
          {field("sewerShare", "Шугамд холбогдох хувь", "%")}
          {field("sludge", "Нэг хүний лаг", "м³/жил", 0.01)}
          {field("nitrogen", "Нэг хүний азот", "кг/жил", 0.1)}
        </div>
      </details>
    </>}
  </div>;
}

function Access({ metric, summary, ben, q }: { metric: Service; summary: Impact; ben: Benefit; q: ScenQty }) {
  const { pubOnly, setPubOnly } = useApp();
  const b = summary.before, a = summary.after;
  const prior = b.access[metric], known = a.access[metric], pair = summary.sameHome[metric];
  const school = metric === "school";
  const education = school || metric === "kinder";
  const seats = school ? q.schoolSeats : q.kinderSeats;
  const n = school ? q.schoolN : q.kinderN;
  return <>
    <div className="row">
      <span className="kpiLabel">{nf(ben.radius[metric])} м дотор</span>
      {(school || metric === "health") && <button className="xlink" aria-pressed={pubOnly} onClick={() => setPubOnly(!pubOnly)}>
        {pubOnly ? (school ? "Төрийн сургууль" : "Өрхийн эмнэлэг") : "Бүх байгууллага"} ⇄
      </button>}
    </div>
    <Compare rows={[
      ["Хамрагдах хувь, %", coverage(b, metric), coverage(a, metric), 1],
      ["Хамрагдах хүн", prior.people ? prior.reached : null, known.people ? known.reached : null],
      ["Зай хэтэрсэн хүн", prior.people ? prior.people - prior.reached : null, known.people ? known.people - known.reached : null],
      ["Дундаж зай, м", meanDistance(b, metric), meanDistance(a, metric)],
    ]} />
    {pair.hh > 0 && <div className="ctl">
      <span className="kpiLabel">Байршил хэвээр · {nf(pair.hh)} өрх</span>
      <div className="kpis two">
        <Kpi label="Шинээр хамрагдах" value={nf(pair.gained)} unit="өрх" tone={pair.gained ? "good" : undefined}
          sub={pair.gainedEst ? nf(pair.gainedEst) + " нь ойролцоолол" : undefined} />
        <Kpi label="Хүрээнээс гарах" value={nf(pair.lost)} unit="өрх" tone={pair.lost ? "warn" : undefined}
          sub={pair.lostEst ? nf(pair.lostEst) + " нь ойролцоолол" : undefined} />
      </div>
      {pair.estimated > 0 && <span className="muted">Ойролцоолсон зай · {nf(pair.estimated)} өрх</span>}
    </div>}
    {education && <div className="muted">Нийт төсөл · {nf(n)} шинэ {school ? "сургууль" : "цэцэрлэг"} · {nf(seats)} суудал</div>}
    {(prior.estimated > 0 || known.estimated > 0) && <div className="muted">Ойролцоолсон зай · {nf(prior.estimated)} → {nf(known.estimated)} хүн</div>}
    {(prior.people + 0.01 < b.pop || known.people + 0.01 < a.pop) && <div className="muted">Зайн өгөгдөл дутуу · {nf(Math.max(0, b.pop - prior.people))} → {nf(Math.max(0, a.pop - known.people))} хүн</div>}
  </>;
}

function Detail({ metric, summary: u, ben, q }: { metric: BenefitId; summary: Impact; ben: Benefit; q: ScenQty }) {
  const b = u.before, a = u.after;
  if (metric === "homes") return <>
    <div className="kpis two">
      <Kpi label="Нүүх өрх" value={nf(u.removedHh)} unit="өрх" sub={`${nf(u.movingGers)} гэр · ${nf(u.removedHh - u.movingGers)} байшин`} />
      <Kpi label="Шинэ орон сууц" value={nf(u.newHh)} unit="айл" sub={"Цэвэр " + signed(u.homes)} tone={u.homes >= 0 ? "good" : "warn"} />
    </div>
    <Compare rows={[
      ["Өрх", b.pop / P.pop.hhSize, a.pop / P.pop.hhSize],
      ["Хүн ам", b.pop, a.pop],
    ]} />
  </>;
  if (metric === "green") return <Compare rows={[
    ["Ногоон, га", b.green == null ? null : b.green / 10000, a.green == null ? null : a.green / 10000, 2],
    ["Нэг хүнд, м²", greenPerPerson(b), greenPerPerson(a), 2],
  ]} />;
  if (metric === "stove" || metric === "latrine") return <Environmental impact={u} air={metric === "stove"} />;
  if (isService(metric)) return <Access metric={metric} summary={u} ben={ben} q={q} />;
  return null;
}

function ranks(ben: Benefit, selectedRows: ReturnType<typeof useApp>["visibleRows"], metric: BenefitId) {
  const breaks = benefitBreaks(ben, metric);
  const ramp = BENEFITS.find(b => b.id === metric)!.ramp;
  const rows = selectedRows.flatMap(r => {
    const unit = ben.units.get(r.blk);
    const value = unit ? benefitValue(unit, metric) : null;
    return value == null ? [] : [{ r, value, color: ramp[benefitClass(value, breaks)] }];
  });
  const max = Math.max(1, ...rows.map(r => Math.abs(r.value)));
  rows.sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  return { rows, max };
}

export default function Benefits() {
  const { data, rows, visibleRows, cost, scen, setScen, selected, setSelected, benefit, setBenefit, go } = useApp();
  const ben = useBenefit();
  const model = useMemo(() => {
    if (!data) return null;
    const q = scenQty(data.feats, data.streets, rows, scen, cost);
    const relocation = relocCost(relocQty(rows, scen.maxPhase), cost);
    return { q, fin: scenFin(q, relocation, scen, cost) };
  }, [data, rows, cost, scen]);
  if (!ben || !model) return null;
  const { q, fin } = model;
  const active = visibleRows.find(r => r.blk === selected);
  const filtered = visibleRows !== rows;
  const scope = filtered ? "Шүүсэн " + nf(visibleRows.length) + " хэсэг" : "Нийт төсөл";
  const summary = active ? ben.units.get(active.blk)! : filtered ? sumImpacts(visibleRows.map(r => ben.units.get(r.blk)!)) : ben.total;
  const def = BENEFITS.find(b => b.id === benefit)!;
  const title = benefit === "stove" ? "Яндан ба PM2.5 ялгарал" : benefit === "latrine" ? "Нүхэн жорлон ба хөрс" : def.title;
  const rank = ranks(ben, visibleRows, benefit);
  const needsSurvey = isService(benefit) || benefit === "green";
  const status = needsSurvey && ben.status !== "ready";
  return <>
    <label className="row">
      <span className="kpiLabel">Хувилбар</span>
      <select value={scen.id} onChange={e => setScen({ ...scen, id: e.target.value as typeof scen.id })}>
        {PLAN_OPTIONS.map(s => <option key={s.k} value={s.k}>{s.label}</option>)}
      </select>
    </label>
    <div className="benChips" role="group" aria-label="Газрын зурагт харуулах үр өгөөж">
      {BENEFITS.map(b => <button key={b.id} className={benefit === b.id ? "on" : ""} aria-pressed={benefit === b.id}
        onClick={() => setBenefit(b.id)} style={{ "--c": b.ramp[3] } as React.CSSProperties}>
        <span>{b.label}</span><b className="num">{visibleRows.length || b.id === "traffic" ? chipValue(summary, b.id) : "—"}</b>
      </button>)}
    </div>
    {active && <div className="row">
      <span className="kpiLabel">Сонгосон хэсэг · {active.name}</span>
      <button className="xlink" onClick={() => setSelected(null)}>{scope} ×</button>
    </div>}
    {benefit === "traffic" ? <Traffic /> : <Section title={title} right={<span className="muted">{active?.name ?? scope}</span>}>
      {!visibleRows.length ? <span className="muted">Шүүлтэд тохирох хэсэг олдсонгүй.</span> :
        status ? <div className="muted" role="status">{ben.status === "loading" ? "Тооцоог ачаалж байна…" : "Энэ хувилбарын зам, ногоон талбайн тооцоо дутуу байна."}</div> :
        <Detail metric={benefit} summary={summary} ben={ben} q={q} />}
      {!status && rank.rows.length > 0 && <details key={benefit}>
        <summary>Хэсгүүдийн өөрчлөлт · {rank.rows.length}</summary>
        <div className="rank ben">
          {rank.rows.map(({ r, value, color }, i) => (
            <button key={r.blk} className={selected === r.blk ? "on" : ""}
              aria-pressed={selected === r.blk} onClick={() => setSelected(selected === r.blk ? null : r.blk)}>
              <span className="num dim">{i + 1}</span><span>{r.name}</span>
              <span className="dim">{r.redev ? "дахин төлөвлөх" : r.utype === "vacant" && scen.useVacant ? "сул" : "үлдэх"}</span>
              <span className="mini"><i style={{ width: (Math.abs(value) / rank.max * 100) + "%", background: color }} /></span>
              <span className="num">{benefitText(value, benefit)}</span>
            </button>
          ))}
        </div>
      </details>}
    </Section>}
    <Section title="Төслийн орлого ба зардал" right={<Flag f="ТААМАГЛАЛ" />}>
      <HBars rows={[
        { key: "c", label: "Нийт зардал", value: fin.total, color: "var(--viz-5)", display: usdM(fin.total) },
        { key: "r", label: "Борлуулалтын орлого", value: fin.revenue, color: "var(--viz-3)", display: usdM(fin.revenue) },
      ]} />
      <div className="kpis two">
        <Kpi label="Зөрүү" value={mnt(fin.net * cost.rate)} tone={fin.net >= 0 ? "good" : "bad"} sub={usdM(fin.net)} />
        <Kpi label="Орлого / зардал" value={nf(fin.total > 0 ? fin.revenue / fin.total : null, 2)} />
      </div>
      <button className="xlink" onClick={() => go("scenario")}>Хувилбарын зураглал, зардлын задаргаа →</button>
    </Section>
  </>;
}
