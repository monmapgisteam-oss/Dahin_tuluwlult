"use client";

import { useState } from "react";
import { P } from "@/lib/config";
import { useApp } from "@/lib/store";
import {
  SELBE_EMISSION, SERVICES, coverage, environmentalLoad, greenPerPerson, setRates, signed, useRates, walkMinutes,
  type Benefit, type BenefitId, type Impact, type Service,
} from "@/lib/benefit";
import { nf } from "@/lib/format";
import type { ScenQty } from "@/lib/model";
import s from "./CitizenOverview.module.css";

const icons = {
  stove: "M4 21h16M7 21V10h10v11M10 10V7h4v3M12 4c-2-2 2-2 0-4M10 17h4",
  latrine: "M4 9l8-6 8 6M6 8v13h12V8M10 21v-9h4v9M12 8h.01",
  kinder: "M5 9a7 7 0 0 1 14 0 3 3 0 0 1 0 6 7.5 7.5 0 0 1-14 0 3 3 0 0 1 0-6Zm4 1v1m6-1v1m-6 3q3 4 6 0M12 2v3l2-1",
  school: "M2 9l10-5 10 5-10 5zM6 11v6q6 5 12 0v-6m4-2v7",
  health: "M9 3h6v6h6v6h-6v6H9v-6H3V9h6z",
  bus: "M5 19V6q0-3 3-3h8q3 0 3 3v13zM5 12h14M8 16h.1m7.9 0h.1M7 19v2m10-2v2",
};
function Icon({ name }: { name: keyof typeof icons }) {
  return <svg className={s.icon} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]} /></svg>;
}

function Skyline() {
  return <svg className={s.skyline} viewBox="0 0 182 72" fill="none" stroke="currentColor" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 60h174M18 55h16V37l12-8 12 8v18h16M34 37h24M42 55V43h8v12M67 43h15m-5-5 5 5-5 5" />
    <path d="M90 58V26l23-7v39m0-29 14 4v24m2-27V10l19-4v52m0-38 16 4v33" fill="currentColor" fillOpacity=".14" />
    <path d="M96 31h11m-11 6h11m-11 6h11m-11 6h11m28-33h8m-8 6h8m-8 6h8m-8 6h8m-8 6h8m-8 6h8m10-16h6m-6 6h6m-6 6h6m-6 6h6" strokeWidth="2.3" />
    <path d="M7 54v-9l12-5 12 5v9zm0-9h24m-15 9v-6h6v6m-7-12v-4h7v4" />
    <path d="M2 65h138m6 0h24M69 18h22m-32 5h16m25-12h13" opacity=".5" />
    <path d="M174 60V45m-6 8 6-18 6 18Zm-98 7v-9m-5 5 5-12 5 12Z" />
  </svg>;
}

type Props = { summary: Impact; ben: Benefit; q: ScenQty; open: (metric: BenefitId) => void };
const serviceNames: Record<Service, string> = { kinder: "Цэцэрлэг", school: "Сургууль", health: "Эмнэлэг", bus: "Буудал" };
const tonnes = (kg: number | null) => kg == null ? null : kg / 1000;
type Step = [string, number | null, number | null, number?];

function Chain({ rows, metric, open }: Pick<Props, "open"> & { rows: Step[]; metric: "stove" | "latrine" }) {
  const { benefit } = useApp();
  return <button className={s.chain} onClick={() => open(metric)} aria-pressed={benefit === metric}>
    <span><Icon name={metric} /><small>Одоо</small><b>Дараа</b></span>
    {rows.map(([name, before, after, digits]) => <span key={name}>
      <small>{name}</small><span>{nf(before, digits)}</span><b>{nf(after, digits)}</b>
    </span>)}
  </button>;
}

function Environment({ summary: u, open }: Pick<Props, "summary" | "open">) {
  const { cost } = useApp();
  const rates = useRates();
  const { before: b, after: a } = environmentalLoad(u.lowHh, cost.coalT, rates, u.removedHh);
  if (!u.lowHh) return null;
  return <section className={s.card}>
    <header><h3>Агаар ба хөрс</h3><small>Жилийн тооцоо</small></header>
    <Chain metric="stove" open={open} rows={[
      ["Яндан", b.flues, a.flues], ["Түлш · т", b.coal, a.coal, 1], ["PM2.5 · т", tonnes(b.pmKg), tonnes(a.pmKg), 2],
    ]} />
    {rates.emission == null && rates.replacement == null ?
      <button className={s.action} onClick={() => setRates({ emission: SELBE_EMISSION, replacement: 0 })}>
        PM2.5-ыг Сэлбийн жишгээр тооцох <span>↗</span>
      </button> : <button className={s.action} onClick={() => open("stove")}>
        {rates.emission === SELBE_EMISSION ? "Сэлбийн жишиг · " : ""}{nf(rates.emission, 1)} кг/т · Халаалтын тохиргоо ›
      </button>}
    {rates.pitShare == null ? <div className={s.pit}>
      <button onClick={() => open("latrine")}><Icon name="latrine" /><span>Нүхэн жорлон<small>Өрхийн хувь оруулах ›</small></span></button>
      <button onClick={() => setRates({ pitShare: 100, homesPerPit: 1 })}>1 нүх / өрх гэж үзэх</button>
    </div> : <>
      <Chain metric="latrine" open={open} rows={[
        [rates.homesPerPit == null ? "Ашиглах өрх" : "Нүхэн жорлон",
          rates.homesPerPit == null ? b.pitHomes : b.pits, rates.homesPerPit == null ? a.pitHomes : a.pits],
        ["Лаг · м³", b.sludge, a.sludge, 1], ["Азот · т", b.nitrogen, a.nitrogen, 2],
      ]} />
      <button className={s.action} onClick={() => open("latrine")}>Таамаглал · Өрхийн {nf(rates.pitShare)}% · Тохиргоо ›</button>
    </>}
  </section>;
}

function Reach({ summary, ben, open, q }: Props) {
  const { benefit, pubOnly, data } = useApp();
  const [percent, setPercent] = useState(false);
  const read = percent ? coverage : walkMinutes;
  const rows = SERVICES.map(id => ({
    id, name: pubOnly && id === "school" ? "Төрийн сургууль" : pubOnly && id === "health" ? "Өрхийн эмнэлэг" : serviceNames[id],
    now: read(summary.before, id), next: read(summary.after, id),
  }));
  const max = percent ? 100 : Math.max(15, ...rows.flatMap(r => [r.now ?? 0, r.next ?? 0]));
  return <section className={s.card}>
    <header>
      <h3>Явган хүртээмж</h3>
      <div className={s.switch}>
        <button aria-pressed={!percent} onClick={() => setPercent(false)}>Минут</button>
        <button aria-pressed={percent} onClick={() => setPercent(true)}>Хувь</button>
      </div>
    </header>
    {ben.status !== "ready" && <small role="status">{ben.status === "loading" ? "Замын тооцоог уншиж байна…" : "Төлөвлөсөн замын өгөгдөл дутуу."}</small>}
    <div className={s.guide}><small>{percent ? "Хамрагдах хүн ам, %" : "Дундаж · " + P.scenario.local15.walkMPerMin + " м/мин"}</small><small>Одоо</small><small>Дараа</small></div>
    {rows.map(({ id, name, now, next }) => <button key={id} className={s.service} onClick={() => open(id)}
      aria-pressed={benefit === id}>
      <span><Icon name={id} />{name}{percent && <small>{ben.radius[id]} м</small>}</span>
      <span className={s.bars} aria-hidden="true">
        <i>{now != null && <span style={{ width: now / max * 100 + "%" }} />}</i>
        <i>{next != null && <span style={{ width: next / max * 100 + "%" }} />}</i>
      </span>
      <span>{nf(now, 1)}</span><b>{nf(next, 1)}</b>
    </button>)}
    <div className={s.capacity}>
      <small>Нийт төсөл · Одоо + шинээр</small>
      <small>Нэмэх суудал</small>
      {(["kinder", "school"] as const).map(key => {
        const count = data?.meta.facInside[key];
        const add = key === "school" ? q.schoolN : q.kinderN;
        const seats = key === "school" ? q.schoolSeats : q.kinderSeats;
        return <button key={key} onClick={() => open(key)}>
          <span>{serviceNames[key]}</span><span>{nf(count)} <b>+ {nf(add)}</b></span><strong>{nf(seats)}</strong>
        </button>;
      })}
    </div>
  </section>;
}

export default function CitizenOverview(props: Props) {
  const { summary: u, open } = props;
  const { benefit } = useApp();
  const metrics = [
    { id: "homes", label: "Өрх", before: u.before.pop / P.pop.hhSize, after: u.after.pop / P.pop.hhSize },
    { id: "homes", label: "Хүн ам", before: u.before.pop, after: u.after.pop },
    { id: "green", label: "Ногоон · м²/хүн", before: greenPerPerson(u.before), after: greenPerPerson(u.after), digits: 1 },
  ] as const;
  return <div className={s.dashboard}>
    <section className={s.housing}>
      <button className={s.lead} onClick={() => open("homes")}>
        <Skyline />
        <span>Шинэ орон сууц</span>
        <strong>{nf(u.newHh)} <small>айл · Цэвэр {signed(u.homes)}</small></strong>
        <span>Нүүх {nf(u.removedHh)} өрх · {nf(u.movingGers)} гэр, {nf(u.removedHh - u.movingGers)} байшин</span>
      </button>
      <div className={s.homeGrid}>
        {metrics.map(({ label, before, after, id, ...rest }) => {
          const digits = "digits" in rest ? rest.digits : 0;
          return <button key={label} aria-pressed={benefit === id} onClick={() => open(id)}>
            <small>{label}</small>
            <span>{nf(before, digits)}<i>→</i><b>{nf(after, digits)}</b></span>
          </button>;
        })}
      </div>
    </section>
    <Environment {...props} />
    <Reach {...props} />
  </div>;
}
