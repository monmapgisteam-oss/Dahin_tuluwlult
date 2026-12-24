"use client";
// Бүсчилсэн төлөвлөлтийг 05 Хувилбарын зурагт шууд зурна: аль агент аль бүсэд ажиллаж байгаа, гарсан гудамж, барилга, дараа нь инженерийн шугам.
import { useEffect, useState } from "react";
import { onMainView } from "@/lib/mainView";
import { useApp } from "@/lib/store";
import { NET_GROUPS } from "@/lib/agentLayers";
import { useAgents } from "@/lib/agentStore";
import { AGENT_NAME, STAGE_NAME, getDistricts, live, ready, refreshDistricts, setDistricts, shownKeys, useDistricts, type Base, type Board, type District } from "@/lib/districtStore";
import { DISTRICT_HOME, GREEN, GREEN_ROLE, SCEN_ROLE, STREET_TYPE } from "@/lib/planSymbols";
import { PickCard } from "./AgentLayers";
import { geometry, drawOverlay, hitOverlay, type Selection, type Feature } from "@/lib/netGraphics";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const FLOOR_M = 3, TICK = 70;
/** Суурь загварын давхарга: бүсчилсэн зураг нээлттэй үед давхцаж харагдахгүй */
const BASE = ["scenBld", "scenLot", "scenGreen", "scenStreet", "scenTrees", "scenMesh", "scenRoad", "scenGround"];
const rgb = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255, a]; };
/** Барилга: сууц давхраар цайвараас бараан, үйлчилгээ, сургууль, цэцэрлэг тусдаа өнгөтэй */
const bldColor = (p: Record<string, Any>) => (p.role !== "res" ? SCEN_ROLE[p.role as "school"].color : DISTRICT_HOME[p.com >= p.floors ? 3 : p.floors >= 5 ? 2 : p.floors === 4 ? 1 : 0].color);
function planSymbol(p: Record<string, Any>, three: boolean) {
  if (p.k === "street") return { type: "simple-line", color: Object.values(STREET_TYPE).find((c) => c.cls.includes(p.cls))?.color ?? STREET_TYPE.local.color, width: Math.max(1.8, p.width / 6.5), cap: "round", join: "round" };
  if (p.k === "green") return { type: "simple-fill", color: rgb((GREEN as Record<string, { color: string }>)[p.role]?.color ?? GREEN_ROLE.court.color, p.role === "slope" ? .38 : p.role === "corridor" ? .5 : .68), outline: { color: [255, 255, 255, .35], width: .3 } };
  if (p.k === "lot") return { type: "simple-fill", color: [250, 249, 245, .85], outline: { color: [120, 132, 150, .45], width: .5 } };
  return three ? { type: "polygon-3d", symbolLayers: [{ type: "extrude", size: p.floors * FLOOR_M, material: { color: bldColor(p) }, edges: { type: "solid", color: [40, 50, 70, .55], size: .7 } }] }
    : { type: "simple-fill", color: bldColor(p), outline: { color: [30, 40, 65, .75], width: .5 } };
}

export default function DistrictLayers() {
  const { section } = useApp(), { plan, open, board, focus, nets, hidden, emphasis, base } = useDistricts();
  const [map, setMap] = useState<Any>(null), [view, setView] = useState<Any>(null);
  const [draw, setDraw] = useState<{ zones: (b: Board, focus: string | null) => void; net: (keys: string[], emphasis: string | null) => void; base: (b: Record<Base, boolean>, quiet: boolean) => void } | null>(null);
  const [pick, setPick] = useState<Selection | null>(null);
  const agentsOpen = useAgents().open;
  const on = open && section === "scenario" && !agentsOpen;
  useEffect(() => onMainView((v) => { setMap(v ? (v as Any).map : null); setView(v); }), []);
  useEffect(() => {
    if (section !== "scenario" || agentsOpen) return;
    void refreshDistricts();
    const t = setInterval(refreshDistricts, open ? 1200 : 5000);
    return () => clearInterval(t);
  }, [section, open, agentsOpen]);

  useEffect(() => {
    if (!map || !on) return;
    let dead = false, group: Any = null, timer: ReturnType<typeof setInterval> | undefined;
    const offs: { remove: () => void }[] = [];
    const under = BASE.map((id) => map.findLayerById(id)).filter(Boolean).map((l: Any) => ({ l, was: l.opacity as number }));
    // MapCanvas тохиргоо өөрчлөгдөх бүрд тунгалагийг сэргээдэг тул байнга далдална; хаахад сүүлийн утгыг буцаана
    const hide = () => under.forEach((b) => { if (b.l.opacity) { b.was = b.l.opacity; b.l.opacity = 0; } });
    hide();
    (async () => {
      const [{ default: GraphicsLayer }, { default: GroupLayer }, { default: Graphic }] = await Promise.all([import("@arcgis/core/layers/GraphicsLayer"), import("@arcgis/core/layers/GroupLayer"), import("@arcgis/core/Graphic")]);
      if (dead) return;
      const mk = (id: string) => new GraphicsLayer({ id: `district:${id}`, elevationInfo: { mode: "on-the-ground" } }) as Any;
      const L = { zone: mk("zone"), ground: mk("ground"), street: mk("street"), bld: mk("bld"), area: mk("area"), edge: mk("edge"), line: mk("line"), point: mk("point"), tag: mk("tag") };
      L.tag.elevationInfo = { mode: "relative-to-ground", offset: 22 };
      let emphasisKey: string | null = null, revision = 0;
      let three = false, blink = false, beat = 0, first = true, netKey = "", want: string[] = [], shown: Record<Base, boolean> = getDistricts().base, scale = 9000;
      const have = new Map<string, number>(), busy = new Set<string>(), queue = new Map<string, (() => void)[]>();
      let zones: { d: District; fill: Any; tag: Any; color: string }[] = [], last: Board | null = null;
      const put = (layer: Any, geom: Any, sym: Any, attributes: Any) => layer.add(new Graphic({ geometry: geom, symbol: sym, attributes } as Any));
      const paint = () => zones.forEach((z) => {
        const work = z.d.state === "drawing", sel = getDistricts().focus === z.d.id;
        z.fill.symbol = { type: "simple-fill", color: rgb(z.color, work ? (blink ? .5 : .25) : shown.zone ? .38 : z.d.state === "done" ? 0 : .3),
          outline: work ? { color: blink ? [255, 210, 0, 1] : rgb(z.color, 1), width: 4 } : sel ? { color: [37, 99, 235, 1], width: 3 } : shown.zone ? { color: rgb(z.color, 1), width: 1.6 } : { color: [51, 65, 90, .55], width: 1 } };
      });
      L.bld.on("layerview-create", ({ view: v }: Any) => { three = v.type === "3d"; L.bld.graphics.forEach((g: Any) => { g.symbol = planSymbol(g.attributes, three); }); });
      const drawZone = async (d: District, slow: boolean) => {
        busy.add(d.id);
        const data = await live<{ rev: number; features: Feature[] }>(`${d.id}.json`); busy.delete(d.id);
        if (dead || !data) return;
        have.set(d.id, data.rev);
        for (const l of [L.ground, L.street, L.bld]) l.removeMany(l.graphics.filter((g: Any) => g.attributes.z === d.id));
        const jobs = data.features.map((f) => () => { const p = { ...f.properties, z: d.id } as Any; put(p.k === "bld" ? L.bld : p.k === "street" ? L.street : L.ground, geometry(f.geometry), planSymbol(p, three), p); });
        if (slow) queue.set(d.id, jobs); else jobs.forEach((j) => j());
      };
      const update = (b: Board) => {
        last = b;
        const same = zones.length === b.zones.length && zones.every((z, i) => z.d.type === b.zones[i].type);
        if (!same) {
          L.zone.removeAll();
          zones = b.zones.map((d) => { const fill = new Graphic({ geometry: geometry(d.geometry), attributes: { z: d.id } } as Any); L.zone.add(fill); return { d, fill, tag: null, color: b.types[d.type].color }; });
        }
        L.tag.removeAll();
        zones.forEach((z, i) => {
          const d = z.d = b.zones[i], work = d.state === "drawing", who = AGENT_NAME[d.by] ?? "";
          const text = work ? `${d.no}. ${d.name}\n● ${who || "Төлөвлөгч"} зурж байна` : String(d.no);
          put(L.tag, { type: "point", x: d.at[0], y: d.at[1], spatialReference: { wkid: 4326 } }, { type: "text", text, color: work ? "#111827" : "#1f2937", haloColor: work ? "#ffd200" : "#ffffff", haloSize: work ? 2.5 : 1.6, font: { size: 12, weight: "bold", family: "Arial Unicode MS" } }, { z: d.id });
          if (d.rev > (have.get(d.id) ?? 0) && !busy.has(d.id)) void drawZone(d, !first);
        });
        first = false; paint();
        if (want.length) void net(want);
      };
      const cache = new Map<string, Feature[]>();
      const load = async (domain: string) => {
        const rev = last?.stage.find((x) => x.domain === domain)?.rev, key = `${domain}:${rev}`;
        if (!cache.has(key)) cache.set(key, (await live<{ features: Feature[] }>(`net-${domain}.json`, plan))?.features ?? []);
        return cache.get(key)!;
      };
      /** Асаалттай давхаргуудыг зурна: талбай доор, шугам дунд, цэг дээр. Нэг гудамжны шугамууд зургийн масштабт таарсан зайтай зэрэгцэнэ. */
      const net = async (keys: string[], active = emphasisKey) => {
        emphasisKey = active;
        want = keys;
        const domains = [...new Set(NET_GROUPS.filter((g) => g.keys.some((k) => keys.includes(k)) && ready(last, g.domain)).map((g) => g.domain))];
        const zoom = Math.round(Math.log2(scale) * 2) / 2, key = [plan, zoom, active, ...keys, ...domains.map((d) => last?.stage.find((x) => x.domain === d)?.rev)].join("|");
        if (key === netKey) return;
        netKey = key;
        revision++; setPick(null);
        const files = await Promise.all(domains.map(load));
        if (dead || netKey !== key) return;
        if (domains.some((d) => !getDistricts().present[d])) setDistricts({ present: { ...getDistricts().present, ...Object.fromEntries(domains.map((d, i) => [d, [...new Set(files[i].map((f) => f.properties.k))]])) } });
        const features = files.flat().filter(f => keys.includes(f.properties.k));
        const emphasized = active ? NET_GROUPS.find(g => `group:${g.id}` === active)?.keys ?? [active] : [];
        drawOverlay(L, Graphic, features, 2 ** zoom, emphasized);
        setBase(shown, features.length > 0);
      };
      /** Инженерийн чиглэл асаалттай үед төлөвлөгөө бүдгэрч, шугам тод үлдэнэ */
      const setBase = (b: Record<Base, boolean>, quiet: boolean) => {
        shown = b; L.tag.opacity = quiet ? .46 : 1; L.ground.visible = b.green; L.street.visible = b.street; L.bld.visible = b.bld;
        L.ground.opacity = quiet ? .38 : 1; L.street.opacity = quiet ? .3 : 1; L.bld.opacity = quiet ? .5 : 1; L.zone.opacity = quiet ? .6 : 1; paint();
      };
      const { watch } = await import("@arcgis/core/core/reactiveUtils");
      if (dead) return;
      const seen = new Set<Any>();
      L.line.on("layerview-create", ({ view: v }: Any) => {
        const see = () => { if (!v.stationary || !v.scale) return; scale = v.scale; void net(want); };
        see(); if (seen.has(v)) return; seen.add(v);
        offs.push(watch(() => v.stationary, see), v.on("click", async (e: Any) => {
          const ticket = ++revision, result = await hitOverlay(v, e, L);
          if (!dead && revision === ticket) setPick(result);
        }));
      });
      timer = setInterval(() => {
        hide();
        if (++beat % 8 === 0) { blink = !blink; if (zones.some((z) => z.d.state === "drawing")) paint(); }
        queue.forEach((jobs, k) => { jobs.shift()?.(); if (!jobs.length) queue.delete(k); });
      }, TICK);
      group = new GroupLayer({ id: "districts", layers: [L.zone, L.ground, L.street, L.area, L.bld, L.edge, L.line, L.point, L.tag], visibilityMode: "independent" });
      map.add(group);
      setDraw({ zones: (b) => update(b), net: (keys, active) => { void net(keys, active); }, base: setBase });
    })().catch((e) => console.warn("[districts]", e));
    return () => { dead = true; clearInterval(timer); setDraw(null); under.forEach((b) => { b.l.opacity = b.was; }); offs.forEach((h) => h.remove()); setPick(null); if (group) { map.remove(group); group.destroy(); } };
  }, [map, on, plan]);

  useEffect(() => { if (draw && board) draw.zones(board, focus); }, [draw, board, focus]);
  useEffect(() => { draw?.base(base, nets.length > 0); }, [draw, base, nets]);
  useEffect(() => { draw?.net(shownKeys({ nets, hidden }), emphasis); setPick(null); }, [draw, nets, hidden, emphasis]);
  // Сонгосон бүс рүү ойртоно
  useEffect(() => {
    const z = focus && board?.zones.find((x) => x.id === focus); if (!on || !z || !view?.container) return;
    import("@arcgis/core/geometry/Polygon").then(({ default: Polygon }) => view.goTo(new Polygon(geometry(z.geometry) as Any).extent?.expand(1.5))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const now = on && board ? [...board.zones.filter((z) => z.state === "drawing").map((z) => [AGENT_NAME[z.by] ?? "Төлөвлөгч", `${z.no}. ${z.name}`]), ...board.stage.filter((s) => s.state === "drawing").map((s) => [AGENT_NAME[s.by] ?? "Хэрэгсэл", STAGE_NAME[s.domain]])] : [];
  if (on && pick) return <PickCard selection={pick} close={() => setPick(null)} />;
  if (!now.length) return null;
  return <section className="mapAssetCard" aria-label="Ажиллаж байгаа агент" aria-live="polite">
    <header><h3>Одоо ажиллаж байна</h3></header>
    <dl className="assetRows">{now.map(([who, what]) => <div key={who + what}><dt>{who}</dt><dd>{what}</dd></div>)}</dl>
  </section>;
}
