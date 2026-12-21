"use client";
// Бүрхүүл — Бөөрөлжүүтийн загвар: зүүн цэс (хураагддаг dock) · толгой мөр · бөөрөнхий шилэн газрын зураг · өргөн нь чирэгддэг баруун самбар.
import dynamic from "next/dynamic";
import { FAC_ICON, GER_ICON } from "@/lib/symbols";
import { BENEFITS, benefitLegend, useBenefit } from "@/lib/benefit";
import { SPEED_LEG } from "./sections/Traffic";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Provider, useApp, type Section } from "@/lib/store";
import { CATS, FAC, IND, PHASE, PHASE_COLOR, SCORE_LEVELS, UTYPE } from "@/lib/config";
import { TipHost } from "./ui";
import { GREEN_ROLE, SCEN_ROLE } from "./MapCanvas";
import Overview from "./sections/Overview";
import Current from "./sections/Current";
import Suit from "./sections/Suit";
import { useSuitImage } from "@/lib/suitStore";
import Prep from "./sections/Prep";
import Scenario from "./sections/Scenario";
import Assume from "./sections/Assume";

const MapCanvas = dynamic(() => import("./MapCanvas"), { ssr: false });

const ICONS = {
  overview: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  current: "m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5",
  suit: "M3 20h18M5 20v-6h3v6M10.5 20V9h3v11M16 20V4h3v16",
  prep: "M9 7V3H3v6h6V7Zm6 10v4h6v-6h-6v2ZM9 6h9v9M6 9v9h9",
  scenario: "M3 21V9l6-5v17M9 12l7-5v14M16 12h5v9M1 21h22M5 10h1M5 14h1M12 13h1M12 17h1",
  assume: "M14 3H5a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9l-6-6Zm0 0v6h6M8 13h8M8 17h5",
  menu: "M4 6h16M4 12h16M4 18h16",
  moon: "M20 14A8 8 0 0 1 10 4a8 8 0 1 0 10 10Z",
  sun: "M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  reset: "M3 12a9 9 0 1 0 3-6.7M3 4v5h5",
};
const Ico = ({ name, size = 20 }: { name: keyof typeof ICONS; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
);
const NAV: { k: Section; n: string; title: string; short: string; group?: string }[] = [
  { k: "overview", n: "01", title: "Төслийн тойм", short: "Ерөнхий" },
  { k: "current", n: "02", title: "Одоогийн байдал · стандартын нийцэл", short: "Одоогийн байдал", group: "Шинжилгээ" },
  { k: "suit", n: "03", title: "Тохиромжийн үнэлгээ · DSM", short: "Тохиромж" },
  { k: "prep", n: "04", title: "Бэлтгэл арга хэмжээ", short: "Бэлтгэл" },
  { k: "scenario", n: "05", title: "Төлөвлөлтийн хувилбар", short: "Хувилбар", group: "Төлөвлөлт" },
  { k: "assume", n: "06", title: "Норм, нэгж өртөг", short: "Норм, өртөг" },
];
const groupOf = (k: Section) => { let g = "Ерөнхий"; for (const n of NAV) { if (n.group) g = n.group; if (n.k === k) return g; } return g; };

/** Цэгэн тэмдгийн тайлбар — газрын зураг дээрхтэй ижил дүрс */
const ICONS_LEG: [string, string][] = [[FAC_ICON.school, "Сургууль"], [FAC_ICON.kinder, "Цэцэрлэг"], [FAC_ICON.health, "Эмнэлэг"], [FAC_ICON.bus, "Буудал"], [GER_ICON, "Гэр"]];

function Legend() {
  const { section, metric, prepView, benefit } = useApp();
  const suitImg = useSuitImage(), ben = useBenefit();
  let title = "", items: { c: string; l: string; ring?: boolean }[] = [];
  if (section === "overview") { title = "Хэсгийн төрөл"; items = Object.values(UTYPE).map((v) => ({ c: v.color, l: v.label })); }
  else if (section === "current" || section === "assume") {
    title = metric === "score" ? "Нийт оноо" : metric.startsWith("cat:") ? CATS.find((c) => c.key === metric.slice(4))!.short : IND[metric].short;
    items = [...SCORE_LEVELS.map((L) => ({ c: L.color, l: `${L.label} ${L.min}–${Math.min(100, L.max)}` })), { c: "#64748b", l: "Өгөгдөлгүй" }];
    if (metric === "cat:hazard" || metric === "slope" || metric === "flood") items.push({ c: "#38bdf8", l: "Үерийн зам" }, { c: "#ef4444", l: "Эгц налуу" });
    if (FAC[metric]) items.push({ c: FAC[metric].color, l: FAC[metric].label });
  } else if (section === "suit") { title = suitImg?.label ?? "Тохиромж"; items = SCORE_LEVELS.map((L) => ({ c: L.color, l: `${L.label} ${L.min}–${Math.min(100, L.max)}` }));
  } else if (section === "prep") {
    if (prepView === "site") { title = "Тохиромжтой байршил"; items = [...SCORE_LEVELS.map((L) => ({ c: L.color, l: `${L.label} ${L.min}–${Math.min(100, L.max)}` })), ...[1, 2, 3].map((p) => ({ c: PHASE_COLOR[p], l: `${PHASE[p]} (хүрээ)`, ring: true }))]; }
    else if (prepView === "benefit" && benefit === "traffic") { title = "Гудамжны дундаж хурд · оргил цаг"; items = SPEED_LEG; }
    else if (prepView === "benefit" && ben) {
      title = BENEFITS.find((b) => b.id === benefit)!.title; items = benefitLegend(ben, benefit);
      if (benefit === "kinder" || benefit === "school") items.push({ c: BENEFITS.find((b) => b.id === benefit)!.ramp[4], l: `Шинэ ${benefit === "kinder" ? "цэцэрлэг" : "сургууль"} · ${ben.radius[benefit]} м`, ring: true });
    }
    else { title = "Чөлөөлөх нэгж талбар"; items = [{ c: "#e09a5e", l: "Өмчлөх" }, { c: "#958ad6", l: "Эзэмших / ашиглах" }, { c: "#ffffff", l: "Гэр" }]; }
  } else { title = "Хувилбар"; items = [...Object.values(SCEN_ROLE), ...Object.values(GREEN_ROLE)].map((v) => ({ c: v.color, l: v.label })).concat([{ c: "#9aa3ad", l: "Үлдэх барилга" }]); }
  return <div className="mapLegend"><b>{title}</b><ul>{items.map((i) => <li key={i.l}><i className={i.ring ? "ring" : undefined} style={{ background: i.c, "--c": i.c } as React.CSSProperties} />{i.l}</li>)}</ul>
    <ul className="legIcons">{ICONS_LEG.map(([src, l]) => <li key={l}><img src={src} alt="" />{l}</li>)}</ul></div>;
}

const PANEL_KEY = "dahin:panel", THEME_KEY = "dahin:theme", NAV_KEY = "dahin:nav";
const clampPanel = (w: number) => Math.max(380, Math.min(720, Math.round(w)));

function Inner() {
  const { data, err, section, setSection, reset } = useApp();
  const [navMin, setNavMin] = useState(true);
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [panelW, setPanelW] = useState<number | null>(null);
  const [resizing, setResizing] = useState(false);
  const shell = useRef<HTMLDivElement>(null);
  const cur = NAV.find((n) => n.k === section)!;

  // Хадгалсан тохиргоог mount-ын дараа уншина (hydration зөрөхгүй)
  useEffect(() => { try {
    const t = localStorage.getItem(THEME_KEY); if (t === "light" || t === "dark") setTheme(t);
    const w = Number(localStorage.getItem(PANEL_KEY)); if (w) setPanelW(clampPanel(w));
    const n = localStorage.getItem(NAV_KEY); if (n) setNavMin(n === "min");
  } catch {} }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; try { localStorage.setItem(THEME_KEY, theme); } catch {} }, [theme]);
  const savePanel = (w: number | null) => { setPanelW(w); try { if (w) localStorage.setItem(PANEL_KEY, String(w)); else localStorage.removeItem(PANEL_KEY); } catch {} };
  const toggleNav = () => { const v = !navMin; setNavMin(v); try { localStorage.setItem(NAV_KEY, v ? "min" : "full"); } catch {} };
  const startResize = (e: React.PointerEvent) => {
    e.preventDefault(); setResizing(true);
    const right = shell.current!.getBoundingClientRect().right;
    const move = (ev: PointerEvent) => setPanelW(clampPanel(right - ev.clientX));
    const up = (ev: PointerEvent) => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); setResizing(false); savePanel(clampPanel(right - ev.clientX)); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };

  return (
    <div ref={shell} className={`shell ${navMin ? "shellNavMin" : ""} ${resizing ? "shellResizing" : ""}`} style={panelW ? ({ "--panel": `${panelW}px` } as CSSProperties) : undefined}>
      <header className="head">
        <div className="brand">{/* eslint-disable-next-line @next/next/no-img-element */}<img className="brandLogo" src="/twincore_logo.png" alt="TwinCore" width={44} height={44} /><div className="brandSub"><b>Дахин төлөвлөлт</b><small>Баянзүрх дүүрэг · 2, 30, 31-р хороо</small></div></div>
        <div className="workspaceBreadcrumb"><span>{groupOf(section)}</span><b>{cur.title}</b></div>
        <div className="headerTools">
          <div className="headerToolGroup" role="group" aria-label="Тохиргоо">
            <button type="button" className="headerToolButton" data-tip="Норм, жин, нэгж өртгийг анхны утга руу" aria-label="Анхны утга руу буцаах" onClick={reset}><Ico name="reset" /></button>
            <button type="button" className="headerToolButton" data-tip={theme === "dark" ? "Гэрэл горим" : "Харанхуй горим"} aria-label={theme === "dark" ? "Гэрэл горим" : "Харанхуй горим"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}><Ico name={theme === "dark" ? "sun" : "moon"} /></button>
          </div>
        </div>
      </header>

      <nav className="nav" aria-label="Хэсгүүд">
        <button className="dockBrand" onClick={() => setSection("overview")} aria-label="Төслийн тойм"><Ico name="scenario" size={26} /></button>
        <button className="navToggle" onClick={toggleNav} aria-expanded={!navMin} aria-controls="workspace-navigation" aria-label={navMin ? "Цэсний бүтэн нэрийг харах" : "Цэсийг хураах"}><Ico name="menu" /><span>{navMin ? "Цэс" : "Хураах"}</span></button>
        <div id="workspace-navigation" className="navList">
          {NAV.map((m) => (
            <div key={m.k} className="navRow">
              {m.group && <div className="navGroupLabel">{m.group}</div>}
              <button className={`navItem ${m.k === section ? "navOn" : ""}`} aria-current={m.k === section ? "page" : undefined} onClick={() => setSection(m.k)}>
                <Ico name={m.k} />
                <span className="navNum">{m.n}</span>
                <span className="navTitle">{m.title}</span>
                <span className="navShort">{m.short}</span>
              </button>
            </div>
          ))}
        </div>
      </nav>

      <main className="map">
        <MapCanvas />
        <Legend />
      </main>

      <aside className="panel">
        <div className={`panelResize ${resizing ? "on" : ""}`} role="separator" aria-orientation="vertical" aria-label="Самбарын өргөн" tabIndex={0}
          onPointerDown={startResize} onDoubleClick={() => savePanel(null)}
          onKeyDown={(e) => { const d = e.key === "ArrowLeft" ? 24 : e.key === "ArrowRight" ? -24 : 0; if (d) { e.preventDefault(); savePanel(clampPanel((panelW ?? e.currentTarget.parentElement!.getBoundingClientRect().width) + d)); } }} />
        <div className="panelHead"><span className="panelTitle">{cur.title}</span></div>
        <div className="panelBody">
          {err ? <p className="statusErr">Өгөгдөл уншигдсангүй: {err}</p> : !data ? <div className="ovSkeleton" role="status" aria-label="Ачаалж байна"><i /><i /><i /><i /></div>
            : section === "overview" ? <Overview /> : section === "current" ? <Current /> : section === "suit" ? <Suit /> : section === "prep" ? <Prep /> : section === "scenario" ? <Scenario /> : <Assume />}
        </div>
      </aside>
      <TipHost />
    </div>
  );
}
export default function Shell() { return <Provider><Inner /></Provider>; }
