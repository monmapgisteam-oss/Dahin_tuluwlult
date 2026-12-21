"use client";
import { useApp } from "@/lib/store";
import { CATS, IND, UTYPE, P } from "@/lib/config";
import { normFor, normText, passes, scoreColor, scoreLabel } from "@/lib/score";
import { nf } from "@/lib/format";
import { HBars, Hero, Kpi, Pass, ScoreChip, Section, Stack, Links } from "../ui";

const HH = { ger: ["Гэр", "#c97d55"], house: ["Байшин", "#bf9440"], apt: ["Орон сууц", "#5f93d6"], mixedres: ["Үйлчилгээтэй орон сууц", "#958ad6"] } as const;
export default function Overview() {
  const { data, rows, overall, inds, dn, setSection, setMetric, go } = useApp();
  if (!data) return null;
  const m = data.meta;
  const byType = Object.keys(UTYPE).map((k) => ({ key: k, label: UTYPE[k].label, color: UTYPE[k].color, value: rows.filter((r) => r.utype === k).reduce((s, r) => s + r.area_ha, 0) }));
  const head = ["far", "bcr", "density", "green", "bus", "kinder", "school", "health"];
  return (
    <>
      <Hero eyebrow="Төлөвлөлтийн нийт талбай" value={nf(m.areaHa, 1)} unit="га" chip={<ScoreChip score={nf(overall.score, 0)} label={scoreLabel(overall.score)} color={scoreColor(overall.score)} />}>
        <Stack segs={byType} fmt={(v) => nf(v, 1)} />
      </Hero>
      <div className="kpis">
        <Kpi label="Хүн ам" value={nf(m.pop)} sub="тооцоолсон" />
        <Kpi label="Өрх" value={nf(m.hh)} />
        <Kpi label="Талбар" icon="parcel" value={nf(m.counts.parcels)} sub={`хүчинтэй ${nf(m.parcelStatus["Хүчинтэй"])}`} />
        <Kpi label="Барилга" value={nf(m.counts.buildings)} sub={`гэр ${nf(m.counts.gers)}`} />
      </div>
      <Section title="Өрхийн бүрдэл"><Stack segs={Object.entries(HH).map(([k, [label, color]]) => ({ key: k, label, color, value: m.hhByKind[k] ?? 0 }))} /></Section>
      <Section title="Стандартын нийцэл — 4 бүлэг" right={<button className="link" onClick={() => setSection("current")}>Дэлгэрэнгүй →</button>}>
        <HBars max={100} onPick={(k) => { setMetric("cat:" + k); setSection("current"); }}
          rows={CATS.map((c) => ({ key: c.key, label: c.short, value: overall.cats[c.key], color: scoreColor(overall.cats[c.key]), display: nf(overall.cats[c.key], 0) }))} />
      </Section>
      <Section title="Гол үзүүлэлт ба норм">
        <table className="tbl">
          <thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Норм</th><th /></tr></thead>
          <tbody>{head.map((id) => {
            const ind = inds.find((i) => i.id === id)!; const eff = normFor(ind, "apt", dn); const v = overall.raw[id];
            return <tr key={id}><td>{IND[id].short}</td><td className="r num">{nf(v, ind.decimals)} {IND[id].unit}</td><td className="r num">{normText(eff, IND[id].unit)}{ind.radius ? ` · ${ind.radius} м` : ""}</td><td className="r"><Pass ok={passes(v, eff)} /></td></tr>;
          })}</tbody>
        </table>
      </Section>
      <Section title="Өгөгдөл">
        <ul className="notes">
          <li><b>Өндөр:</b> {m.terrain.source}</li>
          <li><b>Хүн ам:</b> гэр, байшин = 1 өрх; орон сууц = ашигтай талбай ÷ {P.pop.aptUnitM2} м²; өрх × {P.pop.hhSize}</li>
          <li><b>Нийгмийн дэд бүтэц, буудал, зам:</b> OpenStreetMap + барилгын бүртгэл</li>
          <li><b>Давхар мэдэгдэх барилга:</b> {m.floorsKnown}%</li>
          {m.heightDsm > 0 && <li><b>Барилгын өндөр (DSM):</b> {nf(m.heightDsm)} барилга · давхрыг өндрөөс нөхсөн {nf(m.floorsDsm)}</li>}
          {m.buildingsGone > 0 && <li><b>DSM-д байхгүй суурь:</b> {nf(m.buildingsGone)} — тооцооноос хассан</li>}
        </ul>
      </Section>
      <Links items={[{ label: "Одоогийн байдал", go: () => go("current") }, { label: "Тохиромжийн үнэлгээ", go: () => go("suit") }, { label: "Талбай сонгох", go: () => go("prep", "site") }, { label: "Хувилбар", go: () => go("scenario") }]} />
    </>
  );
}
