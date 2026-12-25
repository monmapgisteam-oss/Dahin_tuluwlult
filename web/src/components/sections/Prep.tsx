"use client";
import { useEffect, useMemo } from "react";
import { useApp } from "@/lib/store";
import { HH, P } from "@/lib/config";
import { useSuitState } from "@/lib/suitStore";
import SitePanel from "./SitePanel";
import { useSiteSuit } from "@/lib/siteSuit";
import { clearanceQty } from "@/lib/clearance";
import { clearOf, lotMatch } from "@/lib/screening";
import { Screening } from "./SiteObjects";
import CostPanel from "./CostPanel";
import { nf } from "@/lib/format";
import { Kpi, Section, Stack, Tabs } from "../ui";
import Benefits from "./Benefits";

export default function Prep() {
  const { data, rows, visibleRows, scen, selected, setSelected, prepView: tab, setPrepView: setTab, screen, setScreen, setSuitFilter, setFocus } = useApp();
  const [{ W, T }] = useSuitState();
  const candidates = useMemo(() => visibleRows.filter(r=>r.site != null && (r.redev ? r.phase<=scen.maxPhase : true)), [visibleRows,scen.maxPhase]);
  const { site, err: siteErr } = useSiteSuit(useMemo(() => tab==="site" ? candidates.map(r=>r.blk) : tab==="reloc" ? visibleRows.map(r=>r.blk) : [], [candidates,visibleRows,tab]), tab==="site");
  useEffect(() => { setSuitFilter(null); setFocus(null); }, [tab, visibleRows, T, W, scen.maxPhase, setSuitFilter, setFocus]);
  const inventory = useMemo(()=>{
    const blocks = new Set((tab==="site" ? candidates : visibleRows.filter(r=>r.phase<=scen.maxPhase && (tab==="reloc"&&!screen.planOnly || r.redev))).map(r=>r.blk));
    return data?.inventory.assets.filter(a=>blocks.has(a.blk)) ?? [];
  }, [data,visibleRows,candidates,screen.planOnly,tab,scen.maxPhase]);
  const q = useMemo(() => {
    // Apply the map's parcel filter to the parcel and its associated buildings and gers.
    const lot = tab === "cost" ? screen.lot : null;
    const parcels = lot && data ? new Set(data.inventory.assets.filter(a => a.k === "p" && lotMatch(a, lot)).map(a => a.id)) : null;
    const filtered = inventory.filter(a => (screen.status == null || clearOf(a) === screen.status)
      && (selected == null || a.blk === selected)
      && (!parcels || (a.k === "p" ? parcels.has(a.id) : a.pid != null && parcels.has(a.pid))));
    return clearanceQty(visibleRows, filtered, scen.maxPhase);
  },[inventory,screen,visibleRows,selected,scen.maxPhase,tab,data]);
  if (!data) return null;
  const selectedName = selected == null ? null : rows.find(r=>r.blk===selected)?.name;
  // газрын эрх / талбарын төлөвөөр газрын зургийг шүүх (дахин дарвал цуцална)
  const lotPicked = screen.lot ? [screen.lot] : [];
  const pickLot = (k: string) => setScreen({ ...screen, lot: screen.lot === k ? null : k });
  // газрын бүтэц: олговортой талбар / бусад талбар / талбаргүй (өнгөний шүүлтээс үл хамаарна)
  // нүүлгэх таб: сонгосон өнгөний (анхдагч — чөлөөлөх боломжтой) нэгж талбарын талбай ба түүн дээрх байшин, гэр
  const clrSel = (() => {
    const cls = screen.status ?? 0, inSel = (x: { blk: number }) => selected == null || x.blk === selected;
    const lots = inventory.filter((x) => x.k === "p" && clearOf(x) === cls && inSel(x));
    const houses = inventory.filter((x) => x.k === "b" && x.kind === "house" && clearOf(x) === cls && inSel(x));
    return { name: ["Чөлөөлөх боломжтой талбай", "Нягтлах талбай", "Чөлөөлөх боломжгүй талбай"][cls], ha: lots.reduce((s, x) => s + (x.area ?? 0), 0) / 1e4, lots: lots.length,
      houses: houses.length, houses2: houses.filter((x) => (x.floors ?? 1) >= 2).length, gers: inventory.filter((x) => x.k === "g" && clearOf(x) === cls && inSel(x)).length };
  })();
  const land = (() => {
    const vis = new Set(visibleRows.map((r) => r.blk));
    const lots = data.inventory.assets.filter(x => x.k === "p" && (selected != null ? x.blk === selected : vis.has(x.blk)));
    const comp = lots.reduce((s, x) => s + (x.charge ?? 0), 0) / 1e4, all = lots.reduce((s, x) => s + (x.area ?? 0), 0) / 1e4;
    const nLots = lots.filter((x) => (x.charge ?? 0) > 0).length;
    const total = selected != null ? (rows.find(r => r.blk === selected)?.area_ha ?? all) : visibleRows.length === rows.length ? data.meta.areaHa : visibleRows.reduce((s, r) => s + r.area_ha, 0);
    return { total, comp, lots: nLots, other: Math.max(0, all - comp), free: Math.max(0, total - all) };
  })();
  return (
    <>
      {tab!=="benefit" && <Tabs value={tab} set={(v)=>{setSelected(null);setTab(v)}} items={[{ k: "reloc", label: "Нүүлгэн шилжүүлэлт" }, { k: "cost", label: "Зардал" }, { k: "site", label: "Талбай сонгох" }]} />}
      {siteErr && <p className="statusErr" role="alert">{siteErr}</p>}
      {tab === "reloc" && <Screening assets={inventory} grid={site?.final} />}
      {tab === "reloc" && screen.status!==2 && (<>
        <Section title={`${selectedName ?? "Төсөл"} · ${clrSel.name}`}>
          <div className="kpis">
            <Kpi label={clrSel.name} icon="parcel" value={nf(clrSel.ha, 2)} unit="га" sub={`нийт ${nf(land.total, 1)} га-гийн ${nf(clrSel.ha / land.total * 100, 0)}%`} />
            <Kpi label="Нэгж талбар" value={nf(clrSel.lots)} sub="энэ газар дээрх" />
            <Kpi label="Байшин" value={nf(clrSel.houses)} sub={`үүнээс 2 давхар ${nf(clrSel.houses2)}`} />
            <Kpi label="Гэр" value={nf(clrSel.gers)} />
          </div>
        </Section>
        <Section title="Сууцны төрөл"><Stack segs={[{ key: "g", label: "Гэр", value: q.gers, color: HH.ger[1] }, { key: "h", label: "Байшин", value: q.houses, color: HH.house[1] }]} /></Section>
        <Section title="Газрын эрх (га)"><Stack fmt={(v) => `${nf(v / 1e4, 1)} га`} picked={lotPicked} onPick={(k) => pickLot(k)} pickHint="Газрын зурагт шүүх" segs={[{ key: "right:o", label: "Өмчлөх", value: q.landOwn, color: "#e09a5e" }, { key: "right:p", label: "Эзэмших / ашиглах", value: q.landPoss, color: "#958ad6" }]} /></Section>
        <Section title="Нэгж талбарын төлөв"><Stack picked={lotPicked} onPick={(k) => pickLot(k)} pickHint="Газрын зурагт шүүх" segs={[{ key: "status:v", label: "Хүчинтэй", value: q.valid, color: "#3aa588" }, { key: "status:c", label: "Цуцлагдсан / хугацаа дууссан", value: q.cancel, color: "#d07070" }, { key: "status:o", label: "Бусад (шинэчлэх, төсөл)", value: Math.max(0, q.parcels - q.valid - q.cancel), color: "#7d8886" }]} /></Section>
        <Section title="Буулгалтын урьдчилсан тоо"><table className="tbl"><tbody>
          <tr><td>Сууцны байшин</td><td className="r num">{nf(q.houses)} ш</td><td className="r num">{nf(q.houseM2)} м²</td></tr>
          <tr><td className="dim">· үүнээс 2 давхар</td><td className="r num">{nf(q.houses2)} ш</td><td className="r num dim">—</td></tr>
          <tr><td>Туслах барилга</td><td className="r num">—</td><td className="r num">{nf(q.auxM2)} м²</td></tr>
          <tr><td>Гэр</td><td className="r num">{nf(q.gers)} ш</td><td className="r num">{nf(q.gers * P.pop.gerFootM2)} м²</td></tr>
        </tbody></table></Section>
      </>)}
      {screen.status===2 && tab==="reloc" && <div className="suitSrc">Чөлөөлөх боломжгүй объект · Нүүлгэн шилжүүлэлтгүй</div>}
      {tab === "cost" && <CostPanel q={q} selectedName={selectedName} land={land} />}
      {tab === "site" && <SitePanel site={site} candidates={candidates} assets={inventory} error={siteErr} />}
      {tab === "benefit" && <Benefits />}
    </>
  );
}
