"use client";
// Бүрхүүл — Бөөрөлжүүтийн загвар: зүүн цэс (хураагддаг dock) · толгой мөр · бөөрөнхий шилэн газрын зураг · өргөн нь чирэгддэг баруун самбар.
import { useCurrentBy } from "@/lib/zoneStore";
import dynamic from "next/dynamic";
import { FAC_ICON, GER_ICON } from "@/lib/symbols";
import { BENEFIT_PERIODS, DEFAULT_RATES, benefitScope, isService, mapPair, setBenefitPeriod, setRates, useBenefit, useBenefitMap, useRates, type BenefitPeriod } from "@/lib/benefit";
import { PLAN_NAMES, PLAN_OPTIONS, type PlanId } from "@/lib/plans";
import { deltaPct, fmtDelta, trend } from "@/lib/compare";
import periodStyle from "./BenefitPeriod.module.css";
import { CAR_LEG, SPEED_LEG } from "./sections/Traffic";
import { useTraffic } from "@/lib/trafficStore";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Provider, useApp, type Section } from "@/lib/store";
import { BLD_GROUP, BUILDING_COLORS, CATS, IND, SCORE_LEVELS, CURRENT_LEVELS, CURRENT_UNSCORED, UTYPE, type BuildingGroup, type BuildingStyle } from "@/lib/config";
import type { Mode } from "./MapTools";
import { TipHost } from "./ui";
import { PanelFilter, PanelFilterToggle } from "./PanelFilter";
import { COMPARISON, DEFAULT_LAYERS, GREEN_COLORS, PLAN_MUTED, ROAD_COLORS, isSansarView, osmDisplay } from "./MapCanvas";
import { DISTRICT_HOME, FLOOR_BREAKS, GREEN_ROLE, RETAINED, SCEN_ROLE, STREET_ROLE, STREET_TYPE } from "@/lib/planSymbols";
import Overview from "./sections/Overview";
import Current from "./sections/Current";
import Suit from "./sections/Suit";
import { STATES } from "@/lib/screening";
import { CLEARANCE } from "@/lib/clearance";
import { nf } from "@/lib/format";
import { useFloodMap } from "@/lib/flood/map";
import { useFloodView, useSuitImage } from "@/lib/suitStore";
import Prep from "./sections/Prep";
import Scenario from "./sections/Scenario";
import Assume from "./sections/Assume";
import Agents from "./sections/Agents";
import AgentLayers from "./AgentLayers";
import DistrictLayers from "./DistrictLayers";
import { agentKey, setAgents, useAgentFile, useAgents, type AgentResult } from "@/lib/agentStore";
import { keysOf, ready, setDistricts, useDistricts } from "@/lib/districtStore";
import { NET_GROUPS, styleOf } from "@/lib/agentLayers";
import { HOUSE_STOVE, useAir } from "@/lib/air/airStore";
import { AirScale } from "./AirSim";
import { BASE_YEAR, FIRST_YEAR, setSoil, useSoil } from "@/lib/soil/soilStore";
import { SoilCompareValue, SoilScale } from "./SoilSim";

const MapCanvas = dynamic(() => import("./MapCanvas"), { ssr: false });

const ICONS = {
  overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  current: "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5",
  suit: "M3 20h18M5 20v-6h3v6M10.5 20V9h3v11M16 20V4h3v16",
  prep: "M9 7V3H3v6h6V7Zm6 10v4h6v-6h-6v2ZM9 6h9v9M6 9v9h9",
  benefit: "M3 20h18M5 16v-3m6 3V9m6 7V5M3 9l6-5 4 2 7-4m-4 0h4v4",
  scenario: "M3 21V9l6-5v17M9 12l7-5v14M16 12h5v9M1 21h22M5 10h1M5 14h1M12 13h1M12 17h1",
  assume: "M14 3H5a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9l-6-6Zm0 0v6h6M8 13h8M8 17h5",
  agents: "M12 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM5 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM10.5 8.6 6.6 15.4M13.5 8.6l3.9 6.8M8 18h8",
  menu: "M4 6h16M4 12h16M4 18h16",
  moon: "M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10Z",
  sun: "M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  reset: "M3 12a9 9 0 1 0 3-6.7M3 4v5h5",
  panel: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm10 0v16M8 9l3 3-3 3",
};
const Ico = ({ name, size = 20 }: { name: keyof typeof ICONS; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
);
type NavKey = Section | "benefit" | "agents";
const NAV: { k: NavKey; n: string; title: string; short: string; group?: string }[] = [
  { k: "overview", n: "01", title: "Төслийн тойм", short: "Ерөнхий" },
  { k: "current", n: "02", title: "Одоогийн байдал · стандартын нийцэл", short: "Одоогийн байдал", group: "Шинжилгээ" },
  { k: "prep", n: "03", title: "Бэлтгэл арга хэмжээ", short: "Бэлтгэл" },
  { k: "suit", n: "04", title: "Дүн шинжилгээ", short: "Тохиромж" },
  { k: "scenario", n: "05", title: "Төлөвлөлтийн хувилбар", short: "Хувилбар", group: "Төлөвлөлт" },
  { k: "benefit", n: "06", title: "Иргэдэд хүрэх үр өгөөж", short: "Үр өгөөж" },
  { k: "assume", n: "07", title: "Норм, нэгж өртөг", short: "Норм, өртөг" },
  { k: "agents", n: "08", title: "Төлөвлөлтийн агентууд", short: "Агентууд" },
];
const groupOf = (k: NavKey) => { let g = "Ерөнхий"; for (const n of NAV) { if (n.group) g = n.group; if (n.k === k) return g; } return g; };

/** Цэгэн тэмдгийн тайлбар — газрын зураг дээрхтэй ижил дүрс */
const FACILITY_KEYS = ["school", "kinder", "health", "bus"] as const;

type BuildingControl = { mode: Mode; style: BuildingStyle; setStyle: (style: BuildingStyle) => void };
const buildingGroups = Object.keys(BLD_GROUP) as BuildingGroup[];

function BuildingLegend({ mode, style, setStyle }: BuildingControl) {
  const selected = mode === "3d" && style === "outline" ? "all" : style;
  const colors = BUILDING_COLORS[mode];
  const toggle = (key: BuildingStyle) => setStyle(key === selected ? "all" : key);
  return <div className="bldLegend" role="group" aria-label="Барилгын зориулалт">
    <div className="bldHead"><b>Барилга</b>
      <button type="button" aria-pressed={selected === "all"} onClick={() => setStyle("all")}>Бүгд</button>
    </div>
    {buildingGroups.map((key) => {
      const active = selected === key;
      const color = active ? colors.active : selected === "all" || selected === "outline" ? colors.base : colors.dim;
      return <button type="button" key={key} aria-pressed={active} onClick={() => toggle(key)}>
        <i style={{ background: color }} />{BLD_GROUP[key]}
      </button>;
    })}
    {mode === "2d" && <button type="button" aria-pressed={selected === "outline"} onClick={() => toggle("outline")}>
      <i className="outline" />Зөвхөн хүрээ
    </button>}
  </div>;
}

const LegIco = ({ open }: { open: boolean }) => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  {open ? <path d="M6 9l6 6 6-6" /> : <><path d="M4 6h2M4 12h2M4 18h2" /><path d="M9 6h11M9 12h11M9 18h11" /></>}</svg>;

function AgentLegend() {
  const { scen } = useApp();
  const { domain, hidden } = useAgents();
  const r = useAgentFile<AgentResult>(`${agentKey(scen)}/${domain}.json`);
  const keys = Object.keys(r?.layers ?? {}).filter(k => !hidden.includes(k));
  return r && keys.length ? <NetLegend title={r.title} keys={keys} /> : null;
}

function NetLegend({ title, keys }: { title: string; keys: string[] }) {
  const agents = useAgents(), districts = useDistricts();
  const active = agents.open ? agents.emphasis : districts.emphasis;
  const toggle = (key: string) => (agents.open ? setAgents : setDistricts)({ emphasis: active === key ? null : key });
  return <div className="agentLegend">
    <b>{title}</b>
    <ul>{keys.map(k => {
      const st = styleOf(k);
      const colors = st.classes ?? [{ color: st.color, label: st.label }];
      return <li key={k}><button type="button" className="netFocus" aria-pressed={active === k}
        title={active === k ? "Тодруулгыг арилгах" : "Зурагт тодруулах"} onClick={() => toggle(k)}>
        {st.classes && <span>{st.label}</span>}
        {colors.map(c => <span key={c.label}><i className={!st.shape && !st.fill ? "streetKey" : undefined}
          data-shape={st.shape} style={{ background: c.color }} />{c.label}</span>)}
      </button></li>;
    })}</ul>
    <small>Дарж тодруулна · Дахин дарж буцаана</small>
  </div>;
}

function Legend({ layers, bld, textured, open, setOpen, compareSide, ...control }: { textured: boolean; layers: Record<string, boolean>; bld: boolean; open: boolean; setOpen: (open: boolean) => void; compareSide?: "before" | "after" } & BuildingControl) {
  const app = useApp();
  const { section, metric, prepView, benefit, setBenefitCompare } = app;
  const air = useAir(), airOn = air.on, soil = useSoil(), soilOn = soil.on;
  const agents = useAgents();
  const districts = useDistricts();
  const overviewPair = !!compareSide && app.benefitPage === "overview";
  const planned = compareSide === "after";
  const traffic = useTraffic(), trafficView = traffic.view;
  const suitImg = useSuitImage(), ben = useBenefit(), flood = useFloodMap();
  const benefitLayer = useBenefitMap(ben, benefit, compareSide);
  const rates = useRates();
  const { green, roads, facOnly } = osmDisplay(layers.osm, app, benefitLayer?.period === "before");
  const icons = layers.osm ? FACILITY_KEYS.filter(key => overviewPair ? key === "school" || key === "kinder" : !facOnly || key === facOnly) : [];
  const floodView = useFloodView(section);
  const [currentBy] = useCurrentBy();
  const scoreKey = section === "current" && !floodView && (layers.parcels || layers.units);
  let title = "", items: { c: string; l: string; ring?: boolean }[] = [];
  // Зэрэгцүүлэхэд хоёр зураг нэг тайлбартай: баруун талын төлөвлөлтийн өнгийг энд нэмнэ.
  const planKeys = layers.buildings ? [{ c: PLAN_MUTED.building, l: "Төлөвлөсөн барилга" }, { c: PLAN_MUTED.green, l: "Төлөвлөсөн ногоон" }] : [];
  if (section === "overview") {
    if (layers.units) { title = "Хэсгийн төрөл"; items = Object.values(UTYPE).map((v) => ({ c: v.color, l: v.label })); }
  }
  else if (floodView) {
    title = flood?.title ?? "Үерийн шинжилгээ";
    items = flood?.bands.map(b => ({ c: b.color, l: b.label })) ?? [];
  }
  else if (section === "current" && currentBy === "zone") {
    title = "2040 бүсийн нийцэл";
    items = SCORE_LEVELS.map((L) => ({ c: L.color, l: `${L.label} ${L.min}–${Math.min(100, L.max - 1)}` }));
  }
  else if (section === "current" || section === "assume") {
    title = app.vacantMap ? "Сул газрын тохиромж" : metric === "score" ? "Нийт оноо" : metric.startsWith("cat:") ? CATS.find((c) => c.key === metric.slice(4))!.short : IND[metric].short;
    if (section === "assume") items = [...SCORE_LEVELS.map((L) => ({ c: L.color, l: `${L.label} ${L.min}–${L.max - 1}` })), { c: "#64748b", l: "Оноо тооцоогүй" }];
    else if (!scoreKey) title = "";
    if (metric === "cat:hazard" || metric === "slope" || metric === "flood") items.push({ c: "#38bdf8", l: "Үерийн зам" }, { c: "#ef4444", l: "Эгц налуу" });
  } else if (section === "suit") { title = suitImg?.label ?? "Тохиромж"; items = SCORE_LEVELS.map((L) => ({ c: L.color, l: `${L.label} ${L.min}–${Math.min(100, L.max)}` }));
  } else if (section === "prep") {
    if (prepView === "site" && app.cleared) {
      const area = CLEARANCE[app.cleared];
      title = `Сонгосон талбай · ${nf(area, 1)} га`;
      items = [{ c: CLEARANCE.baseColor, l: `Сул болон чөлөөлж болох · ${nf(CLEARANCE.A, 1)} га` }];
      if (app.cleared === "B") items.push({ c: CLEARANCE.reviewColor, l: `Нягтлах газар · +${nf(CLEARANCE.added, 1)} га` });
      items.push({ c: "#ffffff", l: `Хассан талбай · ${nf(CLEARANCE.total - area, 1)} га` });
    }
    else if (prepView === "site") { title = suitImg?.label ?? "Тохиромжтой байршил"; items = [...SCORE_LEVELS.map((L) => ({ c: L.color, l: `${L.label} ${L.min}–${L.max > 100 ? 100 : L.max - 1}` })), { c: "#f8fafc", l: "Нэр дэвшигч хэсэг (хүрээ)", ring: true }]; }
    else if (overviewPair) {
      title = planned ? "Төлөвлөлт" : "Одоогийн байдал";
      if (layers.buildings) items.push({ c: COMPARISON.building, l: planned ? "Үлдэх барилга" : "Барилга" });
      if (planned) {
        if (layers.buildings) items.push({ c: COMPARISON.home, l: "Шинэ орон сууц" });
        if (layers.scenGreen) items.push({ c: COMPARISON.green, l: "Төлөвлөсөн ногоон талбай" });
        if (layers.osm) items.push({ c: COMPARISON.street, l: "Төлөвлөсөн зам" });
      }
    }
    else if (prepView === "benefit" && benefit === "stove" && airOn) {
      title = air.display === "calm" ? "Утаа · Салхигүй" : air.display === "pm" ? "PM2.5, мкг/м³" : "Утааны тархалт";
      items = compareSide ? planKeys : [];
    }
    else if (prepView === "benefit" && benefit === "latrine" && soilOn) {
      title = soil.display === "soil" ? "Азотын хуримтлал" : "Азот, кг N/га";
      items = compareSide && soil.period !== "history" ? planKeys : [];
    }
    else if (prepView === "benefit" && benefit === "traffic") {
      const carSpeed = compareSide || trafficView === "now";
      title = carSpeed ? "Машины хурд" : "Гудамжны дундаж хурд · оргил цаг";
      items = carSpeed ? CAR_LEG : SPEED_LEG;
    }
    else if (prepView === "benefit" && benefitLayer) {
      title = benefitLayer.title;
      items = [...benefitLayer.legend];
      if (benefitLayer.period !== "before" && (benefit === "kinder" || benefit === "school") && ben?.fac.some(f => f.type === benefit)) {
        items.push({ c: benefitLayer.ramp[4], l: `Шинэ ${benefit === "kinder" ? "цэцэрлэг" : "сургууль"} · тойм хүрээ`, ring: true });
      }
    }
    else { title = "Нүүлгэлт · давхраар"; items = STATES; }
  } else if (app.scenView === "floors") {
    title = "Барилгын давхар";
    items = FLOOR_BREAKS.map(([, , c, l]) => ({ c, l }));
  } else if (app.scenView === "plan") {
    title = "Барилга";
    const buildings = Object.values(SCEN_ROLE);
    if (layers.buildings && !textured) buildings.push(RETAINED);
    items = buildings.map(v => ({ c: v.color, l: v.label }));
  }
  if (section !== "scenario" && !title && !bld && !layers.osm && !layers.gers) return null;
  let sideValue = "";
  let sideDelta: number | null = null, lowerBetter = true;
  const live = traffic.live;
  if (compareSide && benefit === "traffic" && live) {
    const now = live.sides.now?.kmh, plan = live.sides.plan?.kmh, v = compareSide === "before" ? now : plan;
    if (v != null) sideValue = "Дундаж хурд · " + nf(v) + " км/ц";
    if (planned) { sideDelta = deltaPct(now, plan); lowerBetter = false; }
  }
  if (compareSide && ben && benefit !== "traffic" && !soilOn && app.visibleRows.length) {
    const { active, summary } = benefitScope(ben, app.rows, app.visibleRows, app.selected);
    const pair = mapPair(summary, benefit, rates), v = pair[compareSide === "before" ? 0 : 1];
    if (planned) { sideDelta = deltaPct(pair[0], pair[1]); lowerBetter = !(isService(benefit) || benefit === "green"); }
    if (v != null) sideValue = isService(benefit) ? IND[benefit].short + " · " + nf(v, 1) + "%" :
      benefit === "green" ? "Ногоон · " + nf(v / 1e4, 2) + " га" :
      (benefit === "stove" ? "Зуухтай · " : benefit === "latrine" ? "Нүхэн жорлонтой · " : "") + nf(v) + " өрх";
    if (overviewPair && active && sideValue) sideValue = active.name + " · " + sideValue;
  }
  const beforeLabel = overviewPair ? "Одоогийн байдал" : soilOn ? "Одоогийн хэвээр" : benefit === "traffic" ? "Одоо · UBHub" : "Одоо";
  const history = soilOn && soil.period === "history";
  const calendar = FIRST_YEAR + soil.year;
  // Баруун зургаас 5 загвар, A/B талбайг шууд сольж харьцуулна.
  const pick = <span className="sidePick">
    {overviewPair && "Дараа · "}
    <select aria-label="Харьцуулах төлөвлөлт" value={`${app.scen.id}.${app.scen.site}`} onChange={e => {
      const [id, site] = e.target.value.split(".") as [PlanId, "A" | "B"];
      app.setScen({ ...app.scen, id, site });
      if (site !== app.scen.site) app.setCleared(site);
    }}>
      {(["A", "B"] as const).map(site => <optgroup key={site} label={`${site} талбай`}>
        {PLAN_OPTIONS.map(o => <option key={o.k + site} value={`${o.k}.${site}`}>{o.label} · {site}</option>)}
      </optgroup>)}
    </select>
  </span>;
  const periods = compareSide ? <div className="sideLabel" data-side={compareSide}>
    {history ? `${planned ? BASE_YEAR : calendar} он` : planned ? pick : beforeLabel}
    {soilOn ? <SoilCompareValue side={compareSide} /> : sideValue && <b>{sideValue}</b>}
    {planned && !soilOn && sideDelta != null && <em className="sideDelta" data-trend={trend(sideDelta, lowerBetter)}>{fmtDelta(sideDelta)}</em>}
  </div> : section === "prep" && prepView === "benefit" &&
    <div className={periodStyle.bar} role="group" aria-label="Үр өгөөжийн зураг">
      {benefitLayer && !airOn && !soilOn && (Object.keys(BENEFIT_PERIODS) as BenefitPeriod[]).map(key =>
        <button type="button" key={key} aria-pressed={benefitLayer.period === key} onClick={() => setBenefitPeriod(key)}>{BENEFIT_PERIODS[key]}</button>)}
      {history && <span className={periodStyle.year}>{calendar} он</span>}
      <button type="button" onClick={() => {
        if (history && calendar === BASE_YEAR) setSoil({ year: 0, playing: false });
        setBenefitCompare(true);
      }}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
          <rect x="2" y="4" width="20" height="16" rx="3" /><path d="M12 2v20M9 12H5m10 0h4" />
        </svg>
        {history ? `${calendar === BASE_YEAR ? FIRST_YEAR : BASE_YEAR} онтой харьцуулах` : "Харьцуулах"}
      </button>
    </div>;
  const singlePair = !!compareSide && !overviewPair && section === "prep" && prepView === "benefit"
    && (app.benefitPage === "air" || app.benefitPage === "soil" || app.benefitPage === "traffic");
  if (singlePair && planned) return <>{periods}</>;
  if (!open && overviewPair && (layers.buildings || layers.osm)) return <>
    {periods}
    <button type="button" className={`mapLegendToggle ${periodStyle.keyStrip}`} aria-expanded={false}
      aria-label="Дэлгэрэнгүй тайлбар харуулах" onClick={() => setOpen(true)}>
      {layers.buildings && <span><i style={{ background: planned ? COMPARISON.home : COMPARISON.building }} />
        {planned ? "Шинэ орон сууц" : "Барилга"}</span>}
      {!planned && layers.gers && <span><img src={GER_ICON} alt="" />Гэр</span>}
      {icons.map(key => <span key={key}><img src={FAC_ICON[key]} alt="" />{IND[key].short}</span>)}
      {planned && layers.scenGreen && <span><i style={{ background: COMPARISON.green }} />Ногоон</span>}
      <LegIco open={false} />
    </button>
  </>;
  // Тайлбарыг бүхэлд нь нуух / нээх
  if (!open) return <>{periods}<button type="button" className="mapLegendToggle" aria-expanded={false} aria-label="Тайлбар харуулах" onClick={() => setOpen(true)}><LegIco open={false} />Тайлбар</button></>;
  const hide = <button type="button" className="mapLegendHide" aria-expanded={true} aria-label="Тайлбар нуух" data-tip="Тайлбар нуух" onClick={() => {
    if (agents.emphasis) setAgents({ emphasis: null });
    if (districts.emphasis) setDistricts({ emphasis: null });
    setOpen(false);
  }}><LegIco open /></button>;
  const types = items.length > 0 && <ul>{items.map((i) => <li key={i.l}><i className={i.ring ? "ring" : undefined} style={{ background: i.c, "--c": i.c } as React.CSSProperties} />{i.l}</li>)}</ul>;
  const symbols = (layers.osm || layers.gers || airOn || (soilOn && soil.sources)) && <ul className="legIcons">
    {soilOn && soil.sources && <li><i style={{ background: "#422211", border: "1px solid #fff3ce", borderRadius: "50%" }} />Эх үүсвэр ≈</li>}
    {airOn && layers.buildings && <li><i style={{ background: HOUSE_STOVE, border: "1px solid #5a2f17" }} />Яндантай байшин</li>}
    {icons.map((key) => <li key={key}><img src={FAC_ICON[key]} alt="" />{key === "bus" ? "Буудал" : IND[key].short}</li>)}
    {roads && <li><i style={{ background: ROAD_COLORS.main }} />Авто зам</li>}
    {green && <li><i style={{ background: GREEN_COLORS.park }} />Ногоон</li>}
    {roads && <li><i style={{ background: ROAD_COLORS.local }} />Туслах зам</li>}
    {roads && <li><i style={{ background: ROAD_COLORS.bridge }} />Гүүр</li>}
    {layers.gers && <li><img src={GER_ICON} alt="" />Гэр</li>}
  </ul>;
  if (section === "scenario") {
    if (districts.open && districts.board && !agents.open) {
      const board = districts.board;
      const types = Array.from(new Set(board.zones.map(z => z.type)), k => board.types[k]);
      const on = NET_GROUPS.filter(g => districts.nets.includes(g.id) && ready(board, g.domain)).map(g => ({ ...g, keys: keysOf(g, districts.present).filter(k => !districts.hidden.includes(k)) })).filter(g => g.keys.length);
      // Инженерийн чиглэл асаалттай үед тайлбарт зөвхөн тэдгээр; олон бол чиглэл бүр нэг мөр
      if (on.length) return <div className="mapLegend overviewLegend planLegend">
        {hide}
        <div className="legGroups">
          {on.length > 3 ? <div className="agentLegend"><b>Сүлжээ тодруулах</b>
            <ul className="netGroups">{on.map(g => {
              const id = `group:${g.id}`, pressed = districts.emphasis === id;
              return <li key={g.id}><button type="button" className="netFocus" aria-pressed={pressed}
                onClick={() => setDistricts({ emphasis: pressed ? null : id })}>
                <i className="streetKey" style={{ background: g.color }} />{g.label}
              </button></li>;
            })}</ul>
            <small>Давхцсан шугамыг зураг дээр зөрүүлж үзүүлэв</small>
          </div>
            : on.map(g => <NetLegend key={g.id} title={g.label} keys={g.keys} />)}
        </div>
      </div>;
      return <div className="mapLegend overviewLegend planLegend">
        {hide}
        <div className="legGroups">
          {districts.base.zone && <div><b>Бүсийн зориулалт</b><ul>{types.map(x => <li key={x.label}><i style={{ background: x.color }} />{x.label}</li>)}</ul></div>}
          {districts.base.bld && <div><b>Барилга</b><ul>{[...DISTRICT_HOME, SCEN_ROLE.school, SCEN_ROLE.kinder, RETAINED].map(x =>
            <li key={x.label}><i style={{ background: x.color }} />{x.label}</li>)}</ul></div>}
          {districts.base.street && <div><b>Гудамж</b><ul>{Object.values(STREET_TYPE).map(x =>
            <li key={x.label}><i className="streetKey" style={{ background: x.color }} />{x.label.split(" · ")[0]}</li>)}</ul></div>}
          {districts.base.green && <div><b>Ногоон</b><ul>{Object.values(GREEN_ROLE).map(x => <li key={x.label}><i style={{ background: x.color }} />{x.label}</li>)}</ul></div>}
        </div>
      </div>;
    }
    const plan = app.scenView === "plan";
    // «Гудамж» харагдацад шинэ гудамж төрлөөрөө өнгөтэй, бусад харагдацад гол / дотоод гэж хоёр ангилна.
    const roles: { label: string; color: string }[] = app.scenView === "streets"
      ? [STREET_TYPE.main, STREET_TYPE.local, STREET_TYPE.link, STREET_TYPE.access, STREET_TYPE.existing]
      : [STREET_ROLE.main, STREET_ROLE.local, STREET_ROLE.existing];
    const streets = app.scenExisting ? roles : roles.slice(0, -1);
    return <div className="mapLegend overviewLegend planLegend">
      {hide}
      <div className="legGroups">
        {agents.open && <AgentLegend />}
        {types && <div><b>{title}</b>{types}</div>}
        {((plan && layers.scenGreen) || app.scenView === "green") && <div>
          <b>Ногоон байгууламж</b>
          {layers.scenGreen ? <ul>{Object.values(GREEN_ROLE).map(({ label, color }) =>
            <li key={label}><i style={{ background: color }} />{label}</li>)}</ul> : <span>Давхарга унтраалттай</span>}
        </div>}
        {!textured && (plan || app.scenView === "streets") && <div>
          <b>Гудамж</b>
          <ul>{streets.map(({ label, color }) =>
            <li key={label}><i className="streetKey" style={{ background: color }} />{label}</li>)}</ul>
        </div>}
        {symbols && <div><b>Суурь дата</b>{symbols}</div>}
      </div>
    </div>;
  }
  if (section === "overview") return <div className="mapLegend overviewLegend">
    {hide}
    <div className="legGroups">
      {types && <div><b>{title}</b>{types}</div>}
      {bld && <BuildingLegend {...control} />}
      {symbols && <div><b>Суурь дата</b>{symbols}</div>}
    </div>
  </div>;
  return <>
    {periods}
    {scoreKey && <>
      <div className="scoreMapTitle">
        <span aria-hidden="true">02</span>
        <div><b>{title}</b><small>{section === "current" && currentBy === "zone" ? "46 бүс · 2040 ерөнхий төлөвлөгөө" : `${app.visibleRows.length} хэсэг`}</small></div>
      </div>
      <div className="scoreMapKey">
        <ul aria-label={title}>
          {[...CURRENT_LEVELS].reverse().map(level => <li key={level.label}>
            <i style={{ background: level.color }} />
            <div><b>{level.label}</b><small>{level.min}–{level.max - 1}</small></div>
          </li>)}
          <li><i style={{ background: CURRENT_UNSCORED.color }} />
            <div><b>{CURRENT_UNSCORED.label}</b><small>Мэдээлэл дутуу</small></div>
          </li>
        </ul>
        {hide}
      </div>
    </>}
    {(!scoreKey || items.length > 0 || bld || layers.osm || layers.gers) && <div className={scoreKey ? "mapLegend scoreMapExtra" : compareSide ? "mapLegend " + periodStyle.compact : "mapLegend"}>
    {!scoreKey && hide}
    {title && !scoreKey && <b>{title}</b>}
    {airOn && <AirScale display={air.display} onMap />}
    {soilOn && <SoilScale display={soil.display} onMap />}
    {types}
    {bld && <BuildingLegend {...control} />}
    {symbols}</div>}
  </>;
}

const PANEL_KEY = "dahin:panel", THEME_KEY = "dahin:theme", NAV_KEY = "dahin:nav", LEGEND_KEY = "dahin:legend";
const clampPanel = (w: number) => Math.max(380, Math.min(720, Math.round(w)));

function Inner() {
  const { data, err, section, metric, go, prepView, clearFilters, selected, reset, benefit, benefitPage, benefitCompare, setBenefitCompare, setScenView } = useApp();
  const agentsOn = useAgents().open && section === "scenario";   // «Агентууд» нь хувилбарын зураг дээр ажиллана
  const active = section === "prep" && prepView === "benefit" ? "benefit" : agentsOn ? "agents" : section;
  const comparing = benefitCompare && active === "benefit";
  const overviewPair = comparing && benefitPage === "overview";
  const [legends, setLegends] = useState({ before: false, after: false });
  // Голын шугамыг чирж хоёр зургийн өргөнийг өөрчилнө (20–80%).
  const mainRef = useRef<HTMLElement>(null);
  const [splitAt, setSplitAt] = useState(.5);
  const clampSplit = (f: number) => Math.max(.2, Math.min(.8, f));
  const startSplit = (e: React.PointerEvent) => {
    const box = mainRef.current?.getBoundingClientRect();
    if (!box) return;
    e.preventDefault();
    const move = (ev: PointerEvent) => setSplitAt(clampSplit((ev.clientX - box.left) / box.width));
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); document.body.classList.remove("splitting"); };
    document.body.classList.add("splitting");
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  useEffect(() => {
    if (active !== "benefit") setBenefitCompare(false);
  }, [active, setBenefitCompare]);
  const [navMin, setNavMin] = useState(true);
  const [layers, setLayers] = useState(DEFAULT_LAYERS);
  const showServices = active === "benefit" && (overviewPair || isService(benefit));
  const pollutionPage = active === "benefit" && (benefitPage === "air" || benefitPage === "soil") ? benefitPage : null;
  // Хэсгийн анхдагч давхарга: Бэлтгэл — нэгж талбар, барилга, хил; Тохиромж — зөвхөн хил.
  // Эдгээр хэсгээс бусад руу гарахад өмнөх давхаргын төлөв буцна.
  const preLayers = useRef<Record<string, boolean> | null>(null);
  useEffect(() => {
    const preset = pollutionPage === "air" ? ["buildings", "gers", "boundary"] :   // хэрэглэгчийн хүсэлт (2026-12-24): агаарын бохирдол дээр барилга асна
      pollutionPage === "soil" ? ["buildings", "gers", "boundary"] :
      overviewPair ? ["units", "buildings", "gers", "osm", "boundary", "scenGreen"] :
      ({ current: ["parcels", "boundary", "khoroo"], prep: ["parcels", "buildings", "boundary"], suit: ["boundary"], scenario: ["boundary", "buildings", "scenGreen"], agents: ["boundary", "buildings", "scenGreen"], benefit: ["units", "boundary", "scenGreen"] } as Record<string, string[]>)[active];
    if (preset) {
      setLayers((prev) => { if (!preLayers.current) preLayers.current = prev; return Object.fromEntries(Object.keys(prev).map((k) => [k, preset.includes(k)])); });
    } else if (preLayers.current) {
      const saved = preLayers.current; preLayers.current = null; setLayers(saved);
    }
  }, [active, overviewPair, pollutionPage]);
  useEffect(() => {
    if (active === "benefit") setLayers(prev => ({ ...prev, osm: showServices }));
  }, [active, showServices, overviewPair]);
  const [buildingStyle, setBuildingStyle] = useState<BuildingStyle>("all");
  const styleVisible = buildingStyle === "ger" ? section === "overview" && layers.gers : layers.buildings;
  const activeStyle = styleVisible ? buildingStyle : "all";
  const highlightStructure = (style: BuildingStyle) => {
    const layer = style === "ger" ? "gers" : "buildings";
    if (style !== "all" && !layers[layer]) setLayers(prev => ({ ...prev, [layer]: true }));
    setBuildingStyle(style);
  };
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [legendOpen, setLegendOpen] = useState(true);
  const [panelW, setPanelW] = useState<number | null>(null);
  const [panelClosed, setPanelClosed] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [resizing, setResizing] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const cur = NAV.find((n) => n.k === active)!;
  const design = "A";   // бүх самбар нэг загвартай (хэрэглэгч 2026-12-23)
  const navigate = (key: NavKey) => {
    setPanelClosed(false);
    if (key !== active) clearFilters();
    setAgents({ open: key === "agents" });
    if (key === "agents") { setScenView("plan"); go("scenario"); }
    else if (key === "benefit") go("prep", "benefit");
    else if (key === "prep" && prepView === "benefit") go("prep", "reloc");
    else go(key);
  };

  useEffect(() => { if (selected != null) setPanelClosed(false); }, [selected]);
  useEffect(() => { setFiltersOpen(false); }, [active, panelClosed]);

  // Хадгалсан тохиргоог mount-ын дараа уншина (hydration зөрөхгүй)
  useEffect(() => {
    if (isSansarView()) {
      setLayers({ ...DEFAULT_LAYERS, khoroo: false, boundary: false, parcels: false, units: false });
      setLegendOpen(false);
    }
    try {
      const t = localStorage.getItem(THEME_KEY); if (t === "light" || t === "dark") setTheme(t);
      const w = Number(localStorage.getItem(PANEL_KEY)); if (w) setPanelW(clampPanel(w));
      const n = localStorage.getItem(NAV_KEY); if (n) setNavMin(n === "min");
      if (localStorage.getItem(LEGEND_KEY) === "closed") setLegendOpen(false);
    } catch {}
  }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem(THEME_KEY, theme); } catch {} }, [theme]);
  const savePanel = (w: number | null) => { setPanelW(w); try { if (w) localStorage.setItem(PANEL_KEY, String(w)); else localStorage.removeItem(PANEL_KEY); } catch {} };
  const setLegend = (v: boolean) => { setLegendOpen(v); try { localStorage.setItem(LEGEND_KEY, v ? "open" : "closed"); } catch {} };
  const toggleNav = () => { const v = !navMin; setNavMin(v); try { localStorage.setItem(NAV_KEY, v ? "min" : "full"); } catch {} };
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault(); setResizing(true);
    const right = shell.current!.getBoundingClientRect().right;
    const move = (ev: PointerEvent) => setPanelW(clampPanel(right - ev.clientX));
    const up = (ev: PointerEvent) => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); setResizing(false); savePanel(clampPanel(right - ev.clientX)); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  return (
    <div ref={shell} className={`shell ${navMin ? "shellNavMin" : ""} ${resizing ? "shellResizing" : ""}`} style={panelClosed || panelW ? ({ "--panel": panelClosed ? "56px" : `${panelW}px` } as CSSProperties) : undefined}>
      <header className="head">
        <div className="brand">{/* eslint-disable-next-line @next/next/no-img-element */}<img className="brandLogo" src="/twincore_logo.png" alt="TwinCore" width={44} height={44} /><div className="brandSub"><b>Дахин төлөвлөлт</b><small>Баянзүрх дүүрэг · 2, 30, 31-р хороо</small></div></div>
        <div className="workspaceBreadcrumb"><span>{groupOf(active)}</span><b>{section === "current" && ["cat:hazard", "flood", "slope"].includes(metric) ? "Одоогийн байдал · Гамшиг / ИБАХ" : cur.title}</b></div>
        <div className="headerTools">
          <div className="headerToolGroup" role="group" aria-label="Тохиргоо">
            <button type="button" className="headerToolButton" data-tip="Норм, жин, нэгж өртгийг анхны утга руу" aria-label="Анхны утга руу буцаах" onClick={() => { reset(); setRates(DEFAULT_RATES); setBuildingStyle("all"); }}><Ico name="reset" /></button>
            <button type="button" className="headerToolButton" data-tip={theme === "dark" ? "Гэрэл горим" : "Харанхуй горим"} aria-label={theme === "dark" ? "Гэрэл горим" : "Харанхуй горим"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}><Ico name={theme === "dark" ? "sun" : "moon"} /></button>
          </div>
        </div>
      </header>

      <nav className="nav" aria-label="Хэсгүүд">
        <button className="dockBrand" onClick={() => navigate("overview")} aria-label="Төслийн тойм"><Ico name="scenario" size={26} /></button>
        <button className="navToggle" onClick={toggleNav} aria-expanded={!navMin} aria-controls="workspace-navigation" aria-label={navMin ? "Цэсний бүтэн нэрийг харах" : "Цэсийг хураах"}><Ico name="menu" /><span>{navMin ? "Цэс" : "Хураах"}</span></button>
        <div id="workspace-navigation" className="navList">
          {NAV.map((m) => (
            <div key={m.k} className="navRow">
              {m.group && <div className="navGroupLabel">{m.group}</div>}
              <button className={`navItem ${m.k === active ? "navOn" : ""}`} aria-current={m.k === active ? "page" : undefined} onClick={() => navigate(m.k)}>
                <Ico name={m.k} />
                <span className="navNum">{m.n}</span>
                <span className="navTitle">{m.title}</span>
                <span className="navShort">{m.short}</span>
              </button>
            </div>
          ))}
        </div>
      </nav>

      <main className={comparing ? "map mapCompare" : "map"} ref={mainRef}
        style={comparing ? { gridTemplateColumns: `minmax(0, ${splitAt}fr) minmax(0, ${1 - splitAt}fr)` } : undefined}>
        {(comparing ? ["before", "after"] as const : ["before"] as const).map(side => (
          <MapCanvas key={side} layers={layers} setLayers={setLayers} buildingStyle={activeStyle} compareSide={comparing ? side : undefined}>
            {(bld, mode, textured) => <Legend textured={textured} layers={layers} bld={bld} mode={mode} style={activeStyle} setStyle={highlightStructure}
              compareSide={comparing ? side : undefined} open={comparing ? legends[side] : legendOpen}
              setOpen={comparing ? open => setLegends(old => ({ ...old, [side]: open })) : setLegend} />}
          </MapCanvas>
        ))}
        <AgentLayers />
        <DistrictLayers />
        {comparing && <div className="compareDivider" style={{ left: `${splitAt * 100}%` }}>
          <div className="compareGrip" role="separator" aria-orientation="vertical" aria-label="Хоёр зургийн хуваалт" tabIndex={0}
            aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(splitAt * 100)}
            onPointerDown={startSplit} onDoubleClick={() => setSplitAt(.5)}
            onKeyDown={e => { const d = e.key === "ArrowLeft" ? -.04 : e.key === "ArrowRight" ? .04 : 0; if (d) { e.preventDefault(); setSplitAt(f => clampSplit(f + d)); } }} />
          <button type="button" className="compareClose" onClick={() => setBenefitCompare(false)}
            aria-label="Харьцуулалтыг хаах" title="Харьцуулалтыг хаах">×</button>
        </div>}
      </main>

      <aside className="panel" data-design={design} data-section={section} aria-label={cur.title}>
        <div hidden={panelClosed} className={`panelResize ${resizing ? "on" : ""}`} role="separator" aria-orientation="vertical" aria-label="Самбарын өргөн" tabIndex={0}
          onPointerDown={startResize} onDoubleClick={() => savePanel(null)}
          onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : 0; if (d) { e.preventDefault(); savePanel(clampPanel((panelW ?? e.currentTarget.parentElement!.getBoundingClientRect().width) + d)); } }} />
        <div className="panelHead">
          {!panelClosed && <><span className="panelIcon"><Ico name={active} size={19} /></span><h2 className="panelTitle">{section === "current" ? cur.short : cur.title}</h2></>}
          {!panelClosed && data && <PanelFilterToggle open={filtersOpen} onToggle={() => setFiltersOpen(!filtersOpen)} />}
          <button className="panelToggle" aria-expanded={!panelClosed} aria-controls="panel-content"
            aria-label={panelClosed ? "Баруун самбарыг нээх" : "Баруун самбарыг хураах"} onClick={() => setPanelClosed(!panelClosed)}>
            <Ico name="panel" size={19} />
          </button>
        </div>
        {!panelClosed && data && <PanelFilter open={filtersOpen} setOpen={setFiltersOpen} />}
        <div key={active} className="panelBody" id="panel-content" hidden={panelClosed}>
          {err ? <p className="statusErr">Өгөгдөл уншигдсангүй: {err}</p> : !data ? <div className="ovSkeleton" role="status" aria-label="Ачаалж байна"><i /><i /><i /><i /></div>
            : section === "overview" ? <Overview style={activeStyle} onHighlight={highlightStructure} /> : section === "current" ? <Current /> : section === "suit" ? <Suit /> : section === "prep" ? <Prep /> : agentsOn ? <Agents /> : section === "scenario" ? <Scenario /> : <Assume />}
        </div>
      </aside>
      <TipHost key={section} />
    </div>
  );
}
export default function Shell() { return <Provider><Inner /></Provider>; }
