"use client";
// Агентын төлөвлөсөн сүлжээ, байгууламжийг үндсэн газрын зурагт нэмнэ. Давхаргууд Map объектод ордог тул 2D ⇄ 3D шилжихэд хэвээр үлдэнэ.
import { useEffect, useState } from "react";
import { onMainView } from "@/lib/mainView";
import { useApp } from "@/lib/store";
import { agentKey, loadAgent, useAgentFile, useAgents, type AgentResult } from "@/lib/agentStore";
import { cell, colorOf, styleOf, type Props } from "@/lib/agentLayers";
import { drawOverlay, hitOverlay, type Feature, type Selection } from "@/lib/netGraphics";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export default function AgentLayers() {
  const { scen, section } = useApp(), { open, domain, hidden, emphasis } = useAgents();
  const [map, setMap] = useState<Any>(null);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [draw, setDraw] = useState<{ update: (hidden: string[], emphasis: string | null) => void } | null>(null);
  useEffect(() => onMainView(v => setMap((v as Any)?.map ?? null)), []);
  const key = open && section === "scenario" ? `${agentKey(scen)}/${domain}` : null;
  const result = useAgentFile<AgentResult>(key && `${key}.json`);
  const path = key && Object.keys(result?.layers ?? {}).length ? `${key}.geojson` : null;

  useEffect(() => {
    if (!map || !path) return;
    let live = true, box: Any = null, revision = 0;
    const offs: { remove: () => void }[] = [];
    (async () => {
      const [{ default: GraphicsLayer }, { default: GroupLayer }, { default: Graphic }, { watch }, data] = await Promise.all([
        import("@arcgis/core/layers/GraphicsLayer"), import("@arcgis/core/layers/GroupLayer"), import("@arcgis/core/Graphic"),
        import("@arcgis/core/core/reactiveUtils"), loadAgent<{ features: Feature[] }>(path)]);
      if (!live || !data?.features.length) return;
      const make = (id: string) => new GraphicsLayer({ id: `agent:${id}`, elevationInfo: { mode: "on-the-ground" } });
      const layers = { area: make("area"), edge: make("edge"), line: make("line"), point: make("point") };
      box = new GroupLayer({ id: "agents", layers: Object.values(layers), visibilityMode: "independent" });
      let scale = 8192, visible: Feature[] = [], highlight: string[] = [];
      const redraw = () => {
        revision++;
        setSelection(null);
        drawOverlay(layers, Graphic, visible, scale, highlight);
      };
      const seen = new Set<Any>();
      layers.line.on("layerview-create", ({ view: v }: Any) => {
        if (seen.has(v)) return;
        seen.add(v);
        offs.push(watch(() => v.stationary && v.scale, (s) => {
          if (!s || !v.container) return;
          const next = 2 ** (Math.round(Math.log2(s) * 2) / 2);
          if (next !== scale) { scale = next; redraw(); }
        }, { initial: true }), v.on("click", async (e: Any) => {
          const ticket = ++revision, result = await hitOverlay(v, e, layers);
          if (live && ticket === revision) setSelection(result);
        }));
      });
      map.add(box);
      setDraw({ update: (off, key) => {
        visible = data.features.filter(f => !off.includes(f.properties.k));
        highlight = key ? [key] : [];
        redraw();
      } });
    })().catch(e => console.warn("[agents]", e));
    return () => {
      live = false; offs.forEach(h => h.remove());
      setSelection(null); setDraw(null);
      if (box) { map.remove(box); box.destroy(); }
    };
  }, [map, path]);
  useEffect(() => { draw?.update(hidden, emphasis); }, [draw, hidden, emphasis]);
  return path && selection ? <PickCard selection={selection} close={() => setSelection(null)} /> : null;
}

export function PickCard({ selection, close }: { selection: Selection; close: () => void }) {
  const { view, items } = selection;
  const [chosen, choose] = useState<Any>(null);
  const current = items.includes(chosen) ? chosen : items[0], index = items.indexOf(current);
  const props = current.attributes as Props;
  const s = styleOf(String(props.k)), kind = s.classes?.find(c => c.v === String(props[s.field!]))?.label;
  useEffect(() => {
    let live = true, mark: Any;
    void view.whenLayerView(current.layer).then((lv: Any) => {
      if (live) mark = lv.highlight(current);
    }).catch(() => {});
    return () => { live = false; mark?.remove(); };
  }, [current, view]);
  return <section className="mapAssetCard" aria-label={s.label}>
    <header>
      <h3><i className="pickColor" style={{ background: colorOf(s, props) }} />{s.label}</h3>
      <button type="button" aria-label="Хаах" title="Хаах" onClick={close}>
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" /></svg>
      </button>
    </header>
    {items.length > 1 && <div className="pickNav">
      <span aria-live="polite">Энэ цэгт · {index + 1} / {items.length}</span>
      <button type="button" aria-label="Өмнөх объект" onClick={() => choose(items[(index + items.length - 1) % items.length])}>←</button>
      <button type="button" aria-label="Дараагийн объект" onClick={() => choose(items[(index + 1) % items.length])}>→</button>
    </div>}
    <dl className="assetRows">
      {kind && <div><dt>Дүгнэлт</dt><dd>{kind}</dd></div>}
      {(s.info ?? []).filter(([k]) => props[k] != null).map(([k, label, unit]) =>
        <div key={k}><dt>{label}</dt><dd>{cell(props[k])}{unit ? ` ${unit}` : ""}</dd></div>)}
    </dl>
  </section>;
}
