"use client";
// Газрын зургийн хэрэгсэл — зүүн талын нэг шилэн капсул (Бөөрөлжүүтийн загвар): суурь зураг · давхарга · тунгалаг байдал · хэмжилт · шошго ·
// бүтэн дэлгэц · томруулах / жижигрүүлэх · луужин; дээд голд 2D / 3D сэлгүүр. Товч бүр <button>, нэр нь data-tip + aria-label.
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Mode = "2d" | "3d";
export type LayerDef = { k: string; label: string; detail?: string; color: string; shape?: "line" | "dot"; noOpacity?: boolean };
type PanelKey = "base" | "layers" | "opacity" | "measure" | null;
export type MapMods = { BasemapGallery?: Any; LocalBasemapsSource?: Any; Measurement?: Any; watch?: Any; basemaps?: Any[]; scene?: Any; media?: Any; Graphic?: Any };

const I = {
  "2d": <svg aria-hidden="true" width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round"><path d="M2 4.5 6.5 3l5 1.5L16 3v10.5L11.5 15l-5-1.5L2 15zM6.5 3v10.5m5-9V15" /></svg>,
  "3d": <svg aria-hidden="true" width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round"><path d="M9 1.5 16 5.3v7.4l-7 3.8-7-3.8V5.3zM2 5.3 9 9l7-3.7M9 9v7.5" /></svg>,
  base: <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"><rect x="1.5" y="1.5" width="5.2" height="5.2" rx="1" /><rect x="9.3" y="1.5" width="5.2" height="5.2" rx="1" /><rect x="1.5" y="9.3" width="5.2" height="5.2" rx="1" /><rect x="9.3" y="9.3" width="5.2" height="5.2" rx="1" /><path d="M4.1 4.1h.01M11.9 4.1h.01M4.1 11.9h.01M11.9 11.9h.01" strokeLinecap="round" strokeWidth="1.6" /></svg>,
  layers: <svg width="17" height="17" viewBox="0 0 16 16" fill="currentColor"><path d="M8 1 .5 5 8 9l7.5-4zm0 1.13L13.37 5 8 7.87 2.63 5z" /><path d="m1.6 7.6-1.1.6L8 12.2l7.5-4-1.1-.6L8 11.07z" /><path d="m1.6 10.8-1.1.6L8 15.4l7.5-4-1.1-.6L8 14.27z" /></svg>,
  opacity: <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round"><rect x="1.5" y="1.5" width="8.5" height="8.5" rx="1.5" fill="currentColor" fillOpacity=".55" /><rect x="6" y="6" width="8.5" height="8.5" rx="1.5" fill="currentColor" fillOpacity=".18" /></svg>,
  measure: <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" strokeLinecap="round"><rect x="1" y="5" width="14" height="6" rx="1" /><path d="M4 5v2.5M6.5 5v1.6M9 5v2.5M11.5 5v1.6" /></svg>,
  labels: <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M1 13 4.75 3h.5L9 13M2.3 9.6h5.4" /><circle cx="12.4" cy="10.6" r="2.4" /><path d="M14.8 8.2V13" /></svg>,
  fsIn: <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10 2h4v4M14 2 9.5 6.5M6 14H2v-4M2 14l4.5-4.5M2 6V2h4M2 2l4.5 4.5M14 10v4h-4M14 14l-4.5-4.5" /></svg>,
  fsOut: <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M10.5 2v3.5H14M10.5 5.5 14 2M5.5 14v-3.5H2M5.5 10.5 2 14M2 5.5h3.5V2M5.5 5.5 2 2M14 10.5h-3.5V14M10.5 10.5 14 14" /></svg>,
  plus: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"><path d="M8 3v10M3 8h10" /></svg>,
  minus: <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"><path d="M3 8h10" /></svg>,
  home: <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><path d="M2 7.5 8 2.5l6 5M3.5 6.5v7h9v-7M6.5 13.5v-4h3v4" /></svg>,
  close: <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="m2 2 8 8M10 2l-8 8" /></svg>,
};

/** Унтраалга (toggle) — role=switch */
export function Switch({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`tg ${on ? "on" : ""}`} onClick={() => set(!on)} />;
}

export default function MapTools({ getView, wrap, mods, ready, busy, tick, mode, setMode, filtering, defs, layers, setLayers, opacity, setOpacity, labels, setLabels, onHome, measuring, showScale }: {
  getView: () => Any; wrap: RefObject<HTMLDivElement | null>; mods: RefObject<MapMods>; ready: boolean; busy: boolean; tick: number;
  mode: Mode; setMode: (m: Mode) => void; filtering: boolean; defs: LayerDef[];
  layers: Record<string, boolean>; setLayers: (l: Record<string, boolean>) => void;
  opacity: Record<string, number>; setOpacity: (o: Record<string, number>) => void;
  labels: boolean; setLabels: (v: boolean) => void; onHome: () => void; measuring: RefObject<boolean>;
  showScale: boolean;
}) {
  const [panel, setPanel] = useState<PanelKey>(null);
  const [tool, setTool] = useState<"distance" | "area" | null>(null);
  const [fs, setFs] = useState(false);
  const [rot, setRot] = useState(0);
  const [scale, setScale] = useState<{ width: number; label: string }>();
  const baseHost = useRef<HTMLDivElement>(null), measHost = useRef<HTMLDivElement>(null);
  const toggle = (k: Exclude<PanelKey, null>) => setPanel(panel === k ? null : k);
  const onCount = defs.filter((d) => layers[d.k]).length;

  // Esc — нээлттэй цонхыг хаана
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === "Escape") { setPanel(null); setTool(null); } };
    window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f);
  }, []);
  useEffect(() => { const f = () => setFs(document.fullscreenElement === wrap.current); document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, [wrap]);

  // Esri BasemapGallery — цонх нээгдэх бүрд идэвхтэй view-д холбож үүсгэнэ (widget destroy() өөрийн container-ийг DOM-оос авдаг тул дотор нь тусдаа div)
  useEffect(() => {
    const v = getView(), m = mods.current;
    if (panel !== "base" || !ready || !v || !m.BasemapGallery || !baseHost.current) return;
    const c = document.createElement("div"); baseHost.current.append(c);
    const w = new m.BasemapGallery({ view: v, source: new m.LocalBasemapsSource({ basemaps: m.basemaps }), container: c });
    return () => { try { w.destroy(); } catch {} c.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panel, ready, tick]);

  // Хэмжилт — Esri Measurement (2D: distance / area; 3D: direct-line / area)
  useEffect(() => {
    const v = getView(), m = mods.current;
    measuring.current = !!tool;
    if (!tool || panel !== "measure" || !ready || !v || !m.Measurement || !measHost.current) return;
    const c = document.createElement("div"); measHost.current.append(c);
    const w = new m.Measurement({ view: v, container: c, linearUnit: "meters", areaUnit: "hectares", activeTool: tool === "area" ? "area" : v.type === "3d" ? "direct-line" : "distance" });
    return () => { measuring.current = false; try { w.clear(); w.destroy(); } catch {} c.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, panel, ready, tick]);
  useEffect(() => { if (panel !== "measure") setTool(null); }, [panel]);

  // Луужин — хойд зүгийн эргэлтийг дагана
  useEffect(() => {
    const v = getView(), w = mods.current.watch;
    if (!ready || !v || !w) return;
    const h = w(() => v.viewpoint?.rotation, (r: number) => setRot(r ?? 0), { initial: true });
    // Convert Web Mercator resolution to ground metres at the view centre.
    const bar = showScale && v.type === "2d" ? w(
      () => v.resolution * Math.cos(v.center.latitude * Math.PI / 180),
      (m: number) => {
        if (!(m > 0) || !Number.isFinite(m)) return;
        const limit = 128 * m;
        const unit = 10 ** Math.floor(Math.log10(limit));
        const length = unit * (limit >= 5 * unit ? 5 : limit >= 2 * unit ? 2 : 1);
        const width = Math.round(length / m);
        const label = length >= 1000 ? `${length / 1000} км` : `${length} м`;
        setScale(prev => prev?.width === width && prev.label === label ? prev : { width, label });
      }, { initial: true }) : null;
    return () => { h.remove(); bar?.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tick, showScale]);

  const zoom = (d: number) => { const v = getView(); if (v) v.goTo({ zoom: v.zoom + d }, { duration: 260 }).catch(() => {}); };
  const north = () => { const v = getView(); if (v) v.goTo(v.type === "3d" ? { heading: 0 } : { rotation: 0 }, { duration: 400 }).catch(() => {}); };
  const fullscreen = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void wrap.current?.requestFullscreen?.(); };
  const B = ({ k, tip, on, sep, onClick, children, disabled }: { k: string; tip: string; on?: boolean; sep?: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) => (
    <button type="button" className={`mapToolBtn ${on ? "mapToolOn" : ""}`} data-tool={k} data-tip={tip} aria-label={tip} aria-pressed={on} data-sep={sep ? "" : undefined} disabled={disabled} onClick={onClick}>{children}</button>
  );
  const changed = defs.some((d) => (opacity[d.k] ?? 1) !== 1);

  return (
    <>
      {showScale && scale && <div className="scoreMapScale">
        <span style={{ width: scale.width }}>{scale.label}</span>
        <button type="button" onClick={north} aria-label="Хойд зүг рүү эргүүлэх" style={{ transform: `rotate(${rot}deg)` }}>
          Х<svg viewBox="0 0 24 30" width="20" height="25" aria-hidden="true">
            <path fill="currentColor" d="M12 2 22 28 12 22 2 28Z" />
            <path fill="#fff" opacity=".56" d="M12 2 12 22 2 28Z" />
          </svg>
        </button>
      </div>}
      <div className="dimsBar" role="tablist" aria-label="Харагдац">
        {(["2d", "3d"] as Mode[]).map((d) => <button key={d} role="tab" aria-selected={mode === d} disabled={!ready || busy} className={mode === d ? "dimOn" : ""} onClick={() => setMode(d)}>{I[d]}{d.toUpperCase()}</button>)}
      </div>

      <div className="mapTools" role="toolbar" aria-label="Газрын зургийн хэрэгсэл" aria-orientation="vertical">
        {B({ k: "base", tip: "Суурь зураг", on: panel === "base", onClick: () => toggle("base"), children: I.base })}
        {B({ k: "layers", tip: "Давхарга", on: panel === "layers", onClick: () => toggle("layers"), children: <>{I.layers}{onCount > 0 && <em className="mapToolBadge">{onCount}</em>}</> })}
        {B({ k: "opacity", tip: "Тунгалаг байдал", on: panel === "opacity", onClick: () => toggle("opacity"), children: I.opacity })}
        {B({ k: "measure", tip: "Хэмжилт", on: panel === "measure", onClick: () => toggle("measure"), children: I.measure })}
        {B({ k: "labels", tip: labels ? "Кварталын дугаарыг нуух" : "Кварталын дугаарыг харуулах", on: labels, onClick: () => setLabels(!labels), children: I.labels })}
        {B({ k: "fs", tip: fs ? "Бүтэн дэлгэцээс гарах" : "Бүтэн дэлгэц", on: fs, onClick: fullscreen, children: fs ? I.fsOut : I.fsIn })}
        {B({ k: "home", tip: "Төслийн талбай руу", sep: true, onClick: onHome, children: I.home })}
        {B({ k: "in", tip: "Томруулах", onClick: () => zoom(1), children: I.plus })}
        {B({ k: "out", tip: "Жижигрүүлэх", onClick: () => zoom(-1), children: I.minus })}
        {B({ k: "north", tip: "Хойд зүг рүү эргүүлэх", onClick: north, children: <svg width="18" height="18" viewBox="0 0 16 16" style={{ transform: `rotate(${rot}deg)`, transition: "transform .15s" }}><path d="M8 .7 11.2 8H4.8z" fill="#f26b68" /><path d="M8 15.3 4.8 8h6.4z" fill="currentColor" /></svg> })}
      </div>

      {panel === "base" && (
        <div className="floatPanel" role="dialog" aria-label="Суурь зураг">
          <div className="catHead"><div><b>Суурь зураг</b><span>Esri</span></div><button className="iconBtn" onClick={() => setPanel(null)} aria-label="Хаах">{I.close}</button></div>
          <div ref={baseHost} className="baseHost" />
        </div>
      )}
      {panel === "layers" && (
        <div className="floatPanel layerCat" role="dialog" aria-label="Давхарга">
          <div className="catHead"><div><b>Давхарга</b><span>Асаалттай · {onCount} / {defs.length}</span></div><button className="iconBtn" onClick={() => setPanel(null)} aria-label="Хаах">{I.close}</button></div>
          <div className="catBody">
            {filtering && mode === "3d" && (layers.imesh || layers.bmesh) && (
              <p className="muted" role="status">Кварталын шүүлтүүрийг цэвэрлэхэд 3D загвар харагдана.</p>
            )}
            {defs.map((d) => (
              <div key={d.k} className={`row ${layers[d.k] ? "rowOn" : ""}`} onClick={() => setLayers({ ...layers, [d.k]: !layers[d.k] })}>
                <i className={`swatch ${d.shape ?? "area"}`} style={{ "--c": d.color } as CSSProperties} />
                <span className="rowName">{d.label}{d.detail && <small>{d.detail}</small>}</span>
                <span onClick={(e) => e.stopPropagation()}><Switch on={!!layers[d.k]} set={(v) => setLayers({ ...layers, [d.k]: v })} label={d.label} /></span>
              </div>
            ))}
          </div>
        </div>
      )}
      {panel === "opacity" && (
        <div className="floatPanel" role="dialog" aria-label="Тунгалаг байдал">
          <div className="catHead"><div><b>Тунгалаг байдал</b><span>Асаалттай давхарга · {onCount}</span></div>
            <div className="opHeadBtns"><button type="button" className="opReset" disabled={!changed} onClick={() => setOpacity({})}>Анхдагч</button><button className="iconBtn" onClick={() => setPanel(null)} aria-label="Хаах">{I.close}</button></div></div>
          {!onCount && <p className="muted">Асаалттай давхарга алга.</p>}
          {defs.filter((d) => layers[d.k] && !d.noOpacity).map((d) => { const v = Math.round((opacity[d.k] ?? 1) * 100); return (
            <label key={d.k} className="opRow" style={{ "--tone": d.color, "--v": `${v}%` } as CSSProperties}>
              <span className="opName"><i className={`swatch ${d.shape ?? "area"}`} style={{ "--c": d.color } as CSSProperties} /><b>{d.label}</b></span>
              <span className="opVal">{v}%</span>
              <input type="range" min={0} max={100} step={5} value={v} aria-label={`${d.label} — тунгалаг байдал`} onChange={(e) => setOpacity({ ...opacity, [d.k]: +e.target.value / 100 })} />
            </label>); })}
        </div>
      )}
      {panel === "measure" && (
        <div className="floatPanel measPanel" role="dialog" aria-label="Хэмжилт">
          <div className="catHead"><div><b>Хэмжилт</b><span>{mode === "3d" ? "3D" : "2D"}</span></div><button className="iconBtn" onClick={() => setPanel(null)} aria-label="Хаах">{I.close}</button></div>
          <div className="segTabs measModes">
            <button className={tool === "distance" ? "on" : ""} aria-pressed={tool === "distance"} onClick={() => setTool("distance")}>Зай</button>
            <button className={tool === "area" ? "on" : ""} aria-pressed={tool === "area"} onClick={() => setTool("area")}>Талбай</button>
            <button disabled={!tool} onClick={() => setTool(null)}>Арилгах</button>
          </div>
          <div ref={measHost} className="measHost" />
        </div>
      )}
    </>
  );
}
