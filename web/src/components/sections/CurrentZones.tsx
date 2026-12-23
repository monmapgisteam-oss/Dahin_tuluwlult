"use client";
// Одоогийн байдал · 2040 ерөнхий төлөвлөгөөний бүсээр (analysis/22_zones2040.py)
import { useEffect, useMemo, useRef, useState } from "react";
import { useZones, useZoneSel, type Zone } from "@/lib/zoneStore";
import { scoreColor, levelOf } from "@/lib/score";
import { SCORE_LEVELS, CATS, IND, INDICATORS } from "@/lib/config";
import params from "@/config/params.json";
const DENS = params.densityNorm;
import { nf } from "@/lib/format";
import { Section, tip } from "../ui";
import ScoreGauge from "../ScoreGauge";

const NORM: Record<string, string> = { density: "300–450", green: "≥ 6 м²", bus: "100%", kinder: "100%", school: "100%", health: "100%", arterial: "≤ 300 м", slope: "≤ 8%", flood: "0%" };
const NTYPE: Record<string, string> = { ger: "гэр хороолол", apt: "орон сууц", mixed: "холимог", industrial: "үйлдвэр", public: "нийтийн" };
const wavg = (zs: Zone[], f: (z: Zone) => number | null) => { const v = zs.filter((z) => f(z) != null); const a = v.reduce((s, z) => s + z.area_ha, 0); return a ? v.reduce((s, z) => s + f(z)! * z.area_ha, 0) / a : null; };
const wmean = (zs: Zone[]) => wavg(zs, (z) => z.score);
const short = (code: string) => code.split("-").pop() ?? code;
const ink = (s: number) => SCORE_LEVELS[Math.max(0, levelOf(s))].ink;

export default function CurrentZones() {
  const zones = useZones();
  const [zsel, setZsel] = useZoneSel();
  const open = zsel?.zid ?? null;
  const setOpen = (zid: number | null) => setZsel(zid == null ? null : { zid, from: "panel" });
  const detail = useRef<HTMLDivElement>(null);
  const [type, setType] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  // газрын зураг дээр сонгосон бүсийн дэлгэрэнгүй рүү самбарыг гүйлгэнэ
  useEffect(() => { if (zsel?.from === "map") detail.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }); }, [zsel]);
  const groups = useMemo(() => {
    const m = new Map<string, Zone[]>();
    for (const z of zones ?? []) m.set(z.name, [...(m.get(z.name) ?? []), z]);
    return [...m.entries()].map(([name, zs]) => ({ name, code: short(zs[0].code), zs, ha: zs.reduce((s, z) => s + z.area_ha, 0), score: wmean(zs)! }))
      .sort((a, b) => b.ha - a.ha);
  }, [zones]);
  if (!zones) return <p className="muted">2040 бүсийн өгөгдлийг ачаалж байна…</p>;
  const ha = zones.reduce((s, z) => s + z.area_ha, 0);
  const sel = zones.find((z) => z.zid === open);
  const list = (type ? zones.filter((z) => z.name === type) : zones).slice().sort((a, b) => (a.score ?? 999) - (b.score ?? 999));
  const shown = type || all ? list : list.slice(0, 5);
  return (
    <>
      <Section title="2040 бүсийн нийцэл">
        <ScoreGauge score={wmean(zones)} groups={CATS.map((c) => ({ key: c.key, label: c.short, value: wavg(zones, (z) => z[`s_${c.key}` as "s_urban"]) }))} />
        <p className="muted sm">{zones.length} бүс · {nf(ha, 1)} га</p>
      </Section>
      {sel ? <div ref={detail} style={{ scrollMarginTop: 64 }}>
        <Section title={`${short(sel.code)} · ${sel.name}`} right={<button className="xlink" onClick={() => setOpen(null)}>← Бүх бүс</button>}>
          <div className="zoneSum">{sc(sel.score)}<span>{nf(sel.area_ha, 1)} га · барилга {nf(sel.nb)} · гэр {nf(sel.gers)}</span></div>
          <table className="tbl zoneTbl"><thead><tr><th>Үзүүлэлт</th><th className="r">Одоо</th><th className="r">Норм</th><th className="r">Оноо</th></tr></thead>
            {CATS.map((c) => <tbody key={c.key}>
              <tr className="grp"><th colSpan={3}>{c.short}</th><th className="r">{sc(sel[`s_${c.key}` as "s_urban"])}</th></tr>
              {INDICATORS.filter((i) => i.cat === c.key && !i.ref).map((i) => {
                const v = sel[`i_${i.id}`];
                return <Row key={i.id} label={IND[i.id]?.short ?? i.id} now={v == null ? "—" : `${nf(v, i.decimals)}${IND[i.id]?.unit ? " " + IND[i.id].unit : ""}`}
                  goal={i.byType ? (sel.ntype ? `≤ ${nf((DENS as Record<string, Record<string, number>>)[sel.ntype][i.byType], i.id === "far" ? 1 : 0)}${i.id === "bcr" ? "%" : ""}` : "—") : (NORM[i.id] ?? "")} s={sel[`sc_${i.id}`]} />;
              })}
            </tbody>)}
          </table>
        </Section></div> : <>
        <Section title="Бүсийн төрөл" right={type ? <button className="xlink" onClick={() => setType(null)}>Бүгд</button> : null}>
          <div className="zoneTypes">{groups.map((g) => (
            <button key={g.name} type="button" aria-pressed={type === g.name} onClick={() => setType(type === g.name ? null : g.name)}
              {...tip(<><b>{g.code} · {g.name}</b><br />{g.zs.length} бүс · {nf(g.ha, 1)} га</>)}>
              <b>{g.code}</b><span>{nf(g.ha, 1)} га</span>{sc(g.score)}
            </button>))}</div>
        </Section>
        <Section title={type ? `${groups.find((g) => g.name === type)?.code} бүсүүд` : "Хамгийн муу бүсүүд"} right={!type && <button className="xlink" onClick={() => setAll(!all)}>{all ? "Цөөн" : `Бүгд (${zones.length})`}</button>}>
          <div className="rank">{shown.map((z, i) => (
            <button key={z.zid} onClick={() => setOpen(z.zid)}>
              <span className="num dim">{i + 1}</span><span>{short(z.code)}</span><span className="dim">{z.name}</span><span className="num dim">{nf(z.area_ha, 1)} га</span>
              {sc(z.score)}
            </button>))}</div>
        </Section>
      </>}
    </>
  );
}

function sc(s: number | null) {
  return s == null ? <span className="dim">—</span> : <span className="scoreTag" style={{ background: scoreColor(s), color: ink(s) }}>{nf(s, 0)}</span>;
}

function Row({ label, now, goal, s }: { label: string; now: string; goal: string; s: number | null }) {
  return <tr><td>{label}</td><td className="r num">{now}</td><td className="r num dim">{goal}</td>
    <td className="r">{s == null ? <span className="dim">—</span> : <span className="scoreTag" style={{ background: scoreColor(s), color: ink(s) }}>{nf(s, 0)}</span>}</td></tr>;
}
