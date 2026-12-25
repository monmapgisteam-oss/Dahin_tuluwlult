"use client";
// Бүсчилсэн төлөвлөлтийг 05 Хувилбарын зурагт шууд зурна: аль агент аль бүсэд ажиллаж байгаа, гарсан гудамж, барилга, дараа нь инженерийн шугам.
import { useEffect, useState } from "react";
import { onMainView } from "@/lib/mainView";
import { useApp } from "@/lib/store";
import { NET_GROUPS } from "@/lib/agentLayers";
import { useAgents } from "@/lib/agentStore";
import { AGENT_COLOR, AGENT_NAME, EDIT, STAGE_NAME, getDistricts, live, ready, refreshDistricts, setDistricts, shownKeys, useDistricts, type Base, type Board, type District, type Step } from "@/lib/districtStore";
import { DISTRICT_BLD, DISTRICT_GREEN, DISTRICT_STREET } from "@/lib/planSymbols";
import { USE, inside, keptOf, placeTags, shortOf, useOf, type Tag } from "@/lib/districtUse";
import { nf } from "@/lib/format";
import { PickCard } from "./AgentLayers";
import { geometry, drawOverlay, hitOverlay, type Selection, type Feature } from "@/lib/netGraphics";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const FLOOR_M = 3, TICK = 70;
/** Суурь загварын давхарга: бүсчилсэн зураг нээлттэй үед давхцаж харагдахгүй */
const BASE = ["scenBld", "scenLot", "scenGreen", "scenStreet", "scenTrees", "scenMesh", "scenRoad", "scenGround"];
const rgb = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255, a]; };
const bldKind = (p: Record<string, Any>) => DISTRICT_BLD[p.role !== "res" ? p.role as "school" : p.com >= p.floors ? "work" : "res"];
const bldColor = (p: Record<string, Any>) => bldKind(p).color;
function planSymbol(p: Record<string, Any>, three: boolean) {
  if (p.k === "street") return { type: "simple-line", color: DISTRICT_STREET.color, width: p.cls === "access" ? 1.6 : ["perimeter", "collector"].includes(p.cls) ? 3.4 : 2.4, cap: "round", join: "round" };
  if (p.k === "green") { const g = DISTRICT_GREEN[p.role === "slope" || p.role === "corridor" ? p.role as "slope" : "park"]; return { type: "simple-fill", color: rgb(g.color, g.alpha), outline: { color: [255, 255, 255, 0], width: 0 } }; }
  if (p.k === "lot") return { type: "simple-fill", color: [250, 249, 245, .85], outline: { color: [120, 132, 150, .3], width: .4 } };
  return three ? { type: "polygon-3d", symbolLayers: [{ type: "extrude", size: p.floors * FLOOR_M, material: { color: bldColor(p) }, edges: { type: "solid", color: [40, 50, 70, .55], size: .7 } }] }
    : { type: "simple-fill", color: bldColor(p), outline: { color: [255, 255, 255, .95], width: .8 } };
}

/** Зураг дээр дарсан бүс (барилга) — юу хийх, хэдэн айл, юу үлдэх */
function ZoneCard({ zone, bld, close }: { zone: District; bld: Any; close: () => void }) {
  const use = useOf(zone), r = zone.result;
  const rows = [bld && ["Дарсан барилга", `${bldKind(bld).label} · ${bld.floors} давхар`], use && ["Шийдэл", USE[use].label], r?.hh && ["Шинэ сууц", `${nf(r.hh)} айл`], r && ["Шинэ барилга", nf(r.bld)], r?.floors && ["Сууцны давхар", [...new Set(r.floors)].join("–")],
    r?.work && ["Үйлчилгээ, ажлын байр", nf(r.work)], r?.school && ["Сургууль", nf(r.school)], r?.kinder && ["Цэцэрлэг", nf(r.kinder)], ["Үлдэх барилга", nf(keptOf(zone))]].filter(Boolean) as string[][];
  return <section className="mapAssetCard" aria-label={zone.name}>
    <header>
      <h3>{use && <i className="pickColor" style={{ background: USE[use].color }} />}{zone.no}. {zone.name}</h3>
      <button type="button" aria-label="Хаах" title="Хаах" onClick={close}>
        <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15" /></svg>
      </button>
    </header>
    <dl className="assetRows">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
  </section>;
}

export default function DistrictLayers() {
  const { section } = useApp(), { plan, open, board, focus, nets, hidden, emphasis, base, step } = useDistricts();
  const [map, setMap] = useState<Any>(null), [view, setView] = useState<Any>(null);
  const [draw, setDraw] = useState<{ zones: (b: Board, focus: string | null) => void; net: (keys: string[], emphasis: string | null) => void; base: (b: Record<Base, boolean>, quiet: boolean) => void; mark: (id: string | null) => void; work: (steps: Step[], active: string | null) => void } | null>(null);
  const [pick, setPick] = useState<Selection | null>(null), [spot, setSpot] = useState<{ id: string; bld: Any } | null>(null);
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
      const L = { zone: mk("zone"), ground: mk("ground"), street: mk("street"), bld: mk("bld"), area: mk("area"), edge: mk("edge"), line: mk("line"), point: mk("point"), tag: mk("tag"), work: mk("work") };
      L.tag.elevationInfo = { mode: "relative-to-ground", offset: 22 };
      let emphasisKey: string | null = null, revision = 0, marked: string | null = null, hushed = false;
      let three = false, blink = false, beat = 0, first = true, netKey = "", want: string[] = [], shown: Record<Base, boolean> = getDistricts().base, scale = 9000;
      const have = new Map<string, number>(), busy = new Set<string>(), queue = new Map<string, (() => void)[]>();
      let zones: { d: District; fill: Any; tag: Any; color: string }[] = [], last: Board | null = null;
      const put = (layer: Any, geom: Any, sym: Any, attributes: Any) => layer.add(new Graphic({ geometry: geom, symbol: sym, attributes } as Any));
      const paint = () => zones.forEach((z) => {
        const work = z.d.state === "drawing", sel = (marked ?? getDistricts().focus) === z.d.id, use = useOf(z.d), tint = use ? USE[use].color : z.color;
        z.fill.symbol = { type: "simple-fill", color: rgb(tint, work ? (blink ? .5 : .25) : shown.zone ? .2 : z.d.state === "done" ? 0 : .3),
          outline: work ? { color: blink ? [255, 210, 0, 1] : rgb(z.color, 1), width: 4 } : sel ? { color: [37, 99, 235, 1], width: 3 } : { color: [51, 65, 90, .7], width: 1.2, style: "short-dash" } };
      });
      L.bld.on("layerview-create", ({ view: v }: Any) => { three = v.type === "3d"; L.bld.graphics.forEach((g: Any) => { g.symbol = planSymbol(g.attributes, three); }); label(); });
      const drawZone = async (d: District, slow: boolean) => {
        busy.add(d.id);
        const data = await live<{ rev: number; features: Feature[] }>(`${d.id}.json`); busy.delete(d.id);
        if (dead || !data) return;
        have.set(d.id, data.rev);
        for (const l of [L.ground, L.street, L.bld]) l.removeMany(l.graphics.filter((g: Any) => g.attributes.z === d.id));
        const jobs = data.features.map((f) => () => { const p = { ...f.properties, z: d.id } as Any; if (p.k === "bld") { const r: [number, number][] = (f.geometry.type === "MultiPolygon" ? f.geometry.coordinates[0][0] : f.geometry.coordinates[0]).slice(1); p.at = [0, 1].map((i) => r.reduce((m, c) => m + c[i], 0) / r.length); } put(p.k === "bld" ? L.bld : p.k === "street" ? L.street : L.ground, geometry(f.geometry), planSymbol(p, three), p); });
        if (slow) queue.set(d.id, [...jobs, label]); else { jobs.forEach((j) => j()); label(); }
      };
      /** Бүсийн нэр ба шийдэл, сургууль, цэцэрлэг; ойртоход давхар. Масштаб өөрчлөгдөх бүрд давхцалгүй байрлуулна. */
      const label = () => {
        if (dead) return;
        const blds = L.bld.graphics.toArray().map((g: Any) => ({ p: g.attributes, at: g.attributes.at as [number, number] }));
        const tags: (Tag & { color: string; dark?: boolean })[] = zones.map(({ d, color }) => {
          const use = useOf(d), r = d.result, head = `${d.no}. ${d.name}`;
          if (d.state === "drawing") return { at: d.at, texts: [`${head}\n● ${AGENT_NAME[d.by] || "Төлөвлөгч"} зурж байна`], size: 12, rank: 1e6, must: true, color: "#8a5a00" };
          return { at: d.at, within: d.geometry, must: true, size: 11, color: use ? USE[use].color : color, rank: 1000 + (r ? r.hh + r.bld * 5 : 0) + (use === "keep" ? 0 : 1),
            texts: hushed ? [String(d.no)] : use ? [`${head}\n${shortOf(d)}`, `${d.no}. ${shortOf(d)}`, String(d.no)] : [head, String(d.no)] };
        });
        if (!hushed && shown.bld) for (const { p, at } of blds) {
          if (p.role === "school" || p.role === "kinder") tags.push({ at, texts: [bldKind(p).label], size: 10, rank: 500, color: "#111827", dark: true });
          else if (scale < 2600) tags.push({ at, texts: [`${p.floors} давхар`], size: 9, rank: p.floors, color: "#111827", dark: true });
        }
        const plain = blds.flatMap(({ p, at }: Any) => p.role === "res" ? [at] : [at, at, at]);      // сургууль, цэцэрлэгийг халхлахгүй
        L.tag.removeAll();
        for (const { at, text, tag } of placeTags(tags, hushed ? [] : plain, scale)) {
          const { color, dark, size } = tag as typeof tags[number], halo = dark || three;
          put(L.tag, { type: "point", x: at[0], y: at[1], spatialReference: { wkid: 4326 } }, { type: "text", text, color: halo ? color : "#ffffff", haloColor: "#ffffff", haloSize: halo ? 1.8 : 0, ...(halo ? {} : { backgroundColor: rgb(color, .94), borderLineColor: [255, 255, 255, .9], borderLineSize: 1 }), horizontalAlignment: "center", verticalAlignment: "middle", font: { size: size * .75, weight: "bold", family: "Arial Unicode MS" } }, {});
        }
      };
      const update = (b: Board) => {
        last = b;
        const same = zones.length === b.zones.length && zones.every((z, i) => z.d.type === b.zones[i].type);
        if (!same) {
          L.zone.removeAll();
          zones = b.zones.map((d) => { const fill = new Graphic({ geometry: geometry(d.geometry), attributes: { z: d.id } } as Any); L.zone.add(fill); return { d, fill, tag: null, color: b.types[d.type].color }; });
        }
        zones.forEach((z, i) => {
          const d = z.d = b.zones[i];
          if (d.rev > (have.get(d.id) ?? 0) && !busy.has(d.id)) void drawZone(d, !first);
        });
        first = false; paint(); label();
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
        const again = hushed !== quiet || shown.bld !== b.bld; shown = b; hushed = quiet; if (again) label(); L.tag.opacity = quiet ? .6 : 1; L.ground.visible = b.green; L.street.visible = b.street; L.bld.visible = b.bld;
        L.ground.opacity = quiet ? .38 : 1; L.street.opacity = quiet ? .3 : 1; L.bld.opacity = quiet ? .5 : 1; L.zone.opacity = quiet ? .6 : 1; paint();
      };
      /** Агент бүр хаана, юу өөрчилснийг өөрийнх нь өнгөөр тэмдэглэнэ; сонгосон (эсвэл сүүлийн) өөрчлөлт том, шалтгаантайгаа */
      const work = (steps: Step[], active: string | null) => {
        L.work.removeAll();
        const top = steps.find((x) => x.id === active) ?? steps.at(-1);
        for (const x of [...steps.filter((y) => y !== top), ...(top ? [top] : [])]) {
          const color = AGENT_COLOR[x.by] ?? "#111827", big = x === top, z = x.zone && last?.zones.find((d) => d.id === x.zone);
          if (z && big) put(L.work, geometry(z.geometry), { type: "simple-fill", color: rgb(color, .12), outline: { color, width: 4 } }, {});
          for (const q of x.shapes) put(L.work, geometry(q.geometry), { type: "simple-fill", color: rgb(color, .18), outline: { color, width: big ? 3.5 : 2, style: x.trial ? "short-dash" : "solid" } }, {});
          const spots = [...x.marks.map((m) => ({ at: m.at, sign: EDIT[m.do]?.sign ?? "•" })), ...(z ? [{ at: [z.at[0], z.at[1] - .00028] as [number, number], sign: "✎" }] : [])];
          for (const { at, sign } of spots) {
            const point = { type: "point", x: at[0], y: at[1], spatialReference: { wkid: 4326 } };
            put(L.work, point, { type: "simple-marker", style: "circle", size: big ? 19 : 13, color: x.trial ? [255, 255, 255, .95] : color, outline: { color: x.trial ? color : [255, 255, 255, 1], width: big ? 2.5 : 1.5 } }, {});
            put(L.work, point, { type: "text", text: sign, color: x.trial ? color : "#ffffff", verticalAlignment: "middle", horizontalAlignment: "center", font: { size: big ? 11 : 8, weight: "bold", family: "Arial Unicode MS" } }, {});
          }
          if (!big) continue;
          const mid = [0, 1].map((i) => spots.reduce((n, q) => n + q.at[i], 0) / (spots.length || 1)), far = (q: { at: number[] }) => Math.hypot((q.at[0] - mid[0]) * .67, q.at[1] - mid[1]);
          // Тайлбарыг голын тэмдэг дээр: захынх нь товчнуудын ард орно
          const ring = x.shapes[0]?.geometry, at = [...spots].sort((a, b) => far(a) - far(b))[0]?.at ?? (ring && (ring.type === "Polygon" ? ring.coordinates[0][0] : ring.coordinates[0][0][0])) as [number, number] | undefined; if (!at) continue;
          const words = x.why.split(" "), rows = [""]; for (const w of words) { if ((rows[rows.length - 1] + w).length > 40) rows.push(""); rows[rows.length - 1] += `${w} `; }
          put(L.work, { type: "point", x: at[0], y: at[1], spatialReference: { wkid: 4326 } }, { type: "text", text: [`${AGENT_NAME[x.by] ?? x.by}${x.trial ? " (туршиж байна)" : ""}`, ...rows.slice(0, 3).map((r, i) => r.trim() + (i === 2 && rows.length > 3 ? "…" : ""))].join("\n"), color: "#ffffff", backgroundColor: rgb(color, .96), borderLineColor: [255, 255, 255, 1], borderLineSize: 1.5, yoffset: 16, horizontalAlignment: "center", verticalAlignment: "bottom", font: { size: 9.5, weight: "bold", family: "Arial Unicode MS" } }, {});
        }
      };
      const { watch } = await import("@arcgis/core/core/reactiveUtils");
      if (dead) return;
      const seen = new Set<Any>();
      L.line.on("layerview-create", ({ view: v }: Any) => {
        const see = () => { if (!v.stationary || !v.scale) return; if (Math.abs(v.scale / scale - 1) > .08) { scale = v.scale; label(); } scale = v.scale; void net(want); };
        see(); if (seen.has(v)) return; seen.add(v);
        offs.push(watch(() => v.stationary, see), v.on("click", async (e: Any) => {
          const ticket = ++revision, result = await hitOverlay(v, e, L);
          if (dead || revision !== ticket) return;
          setPick(result);
          const at = e.mapPoint, z = !result && at && zones.find(({ d }) => inside([at.longitude, at.latitude], d.geometry));
          const bld = z ? (await v.hitTest(e, { include: [L.bld] })).results[0]?.graphic?.attributes : null;
          if (!dead && revision === ticket) setSpot(z ? { id: z.d.id, bld } : null);
        }));
      });
      timer = setInterval(() => {
        hide();
        if (++beat % 8 === 0) { blink = !blink; if (zones.some((z) => z.d.state === "drawing")) paint(); }
        queue.forEach((jobs, k) => { jobs.shift()?.(); if (!jobs.length) queue.delete(k); });
      }, TICK);
      group = new GroupLayer({ id: "districts", layers: [L.zone, L.ground, L.street, L.area, L.bld, L.edge, L.line, L.point, L.tag, L.work], visibilityMode: "independent" });
      map.add(group);
      setDraw({ zones: (b) => update(b), net: (keys, active) => { void net(keys, active); }, base: setBase, mark: (id) => { marked = id; paint(); }, work });
    })().catch((e) => console.warn("[districts]", e));
    return () => { dead = true; clearInterval(timer); setDraw(null); under.forEach((b) => { b.l.opacity = b.was; }); offs.forEach((h) => h.remove()); setPick(null); setSpot(null); if (group) { map.remove(group); group.destroy(); } };
  }, [map, on, plan]);

  useEffect(() => { if (draw && board) draw.zones(board, focus); }, [draw, board, focus]);
  useEffect(() => { draw?.base(base, nets.length > 0); }, [draw, base, nets]);
  useEffect(() => { draw?.net(shownKeys({ nets, hidden }), emphasis); setPick(null); }, [draw, nets, hidden, emphasis]);
  useEffect(() => { draw?.mark(spot?.id ?? null); }, [draw, spot]);
  const steps = board?.work?.steps, latest = steps?.at(-1)?.id ?? null;
  useEffect(() => { draw?.work(base.work ? steps ?? [] : [], step); }, [draw, steps, step, base.work]);
  // Сонгосон өөрчлөлт рүү ойртоно; «дагах» асаалттай бол шинэ өөрчлөлт бүр рүү
  const follow = useDistricts().follow, goal = step ?? (follow ? latest : null);
  useEffect(() => {
    const x = goal && steps?.find((q) => q.id === goal); if (!on || !x || !view?.container) return;
    const z = board?.zones.find((d) => d.id === x.zone), flat = (c: Any): [number, number][] => typeof c[0] === "number" ? [c] : c.flatMap(flat);
    const pts = [...x.marks.map((m) => m.at), ...x.shapes.flatMap((q) => flat(q.geometry.coordinates)), ...(z ? flat(z.geometry.coordinates) : [])]; if (!pts.length) return;
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), pad = .0009;
    import("@arcgis/core/geometry/Extent").then(({ default: Extent }) => view.goTo(new Extent({ xmin: Math.min(...xs) - pad, xmax: Math.max(...xs) + pad, ymin: Math.min(...ys) - pad, ymax: Math.max(...ys) + pad, spatialReference: { wkid: 4326 } }).expand(1.25))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, view]);
  // Сонгосон бүс рүү ойртоно
  useEffect(() => {
    const z = focus && board?.zones.find((x) => x.id === focus); if (!on || !z || !view?.container) return;
    import("@arcgis/core/geometry/Polygon").then(({ default: Polygon }) => view.goTo(new Polygon(geometry(z.geometry) as Any).extent?.expand(1.5))).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const now = on && board ? [...(board.work?.now ?? []).map((x) => [AGENT_NAME[x.by] ?? x.by, x.text]), ...board.zones.filter((z) => z.state === "drawing").map((z) => [AGENT_NAME[z.by] ?? "Төлөвлөгч", `${z.no}. ${z.name}`]), ...board.stage.filter((s) => s.state === "drawing").map((s) => [AGENT_NAME[s.by] ?? "Хэрэгсэл", STAGE_NAME[s.domain]])] : [];
  if (on && pick) return <PickCard selection={pick} close={() => setPick(null)} />;
  const zone = on && spot && board?.zones.find((z) => z.id === spot.id);
  if (zone) return <ZoneCard zone={zone} bld={spot.bld} close={() => setSpot(null)} />;
  if (!now.length) return null;
  return <section className="mapAssetCard" aria-label="Ажиллаж байгаа агент" aria-live="polite">
    <header><h3>Одоо ажиллаж байна</h3></header>
    <dl className="assetRows">{now.map(([who, what]) => <div key={who + what}><dt>{who}</dt><dd>{what}</dd></div>)}</dl>
  </section>;
}
