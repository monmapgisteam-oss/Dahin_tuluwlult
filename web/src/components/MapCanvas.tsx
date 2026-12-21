"use client";
// Газрын зураг — ArcGIS Maps SDK: 3D = SceneView, 2D = MapView (нэг Map-ийг хуваалцана; идэвхтэй view л container-тай).
// Давхаргууд статик GeoJSON; хэсгийн будалт React-ийн төлөвөөс. 3D тэмдэг (extrude) MapView-д зурагддаггүй тул барилгын renderer горимоор солигдоно.
import { useEffect, useRef, useState } from "react";
import "@arcgis/core/assets/esri/themes/dark/main.css";
import { useApp, metricScore } from "@/lib/store";
import { BLD_USE, FAC, PHASE_COLOR, UTYPE, NO_DATA } from "@/lib/config";
import { scoreColor } from "@/lib/score";
import MapTools, { type LayerDef, type MapMods, type Mode } from "./MapTools";
import type ImageryLayer from "@arcgis/core/layers/ImageryLayer";
import { createTerrainLayer } from "@/lib/surface";
import { loadBuildingMeshes } from "@/lib/bmesh";
import { buildScenMesh, treeSymbols } from "@/lib/scen3d";
import { SVC, MESH_EXT } from "@/lib/services";
import { loadBaseLayers, type BaseUrls } from "@/lib/svcdata";
import { useSuitImage } from "@/lib/suitStore";
import { FAC_ICON, facilityLevel, facilityLabels, facRenderer, facilitySpacing, gerRenderer } from "@/lib/symbols";
import { getTraffic, setTraffic, useTraffic } from "@/lib/trafficStore";
import { IDLE_COLOR, SPEED_COLOR, makeSim, speedClass, type Sim } from "@/lib/traffic/sim";
import { BENEFITS, DETOUR, benefitBreaks, benefitClass, benefitText, benefitValue, useBenefit } from "@/lib/benefit";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const FLOOR_H = 3.2;
const wmX = (lon: number) => lon * 20037508.342789244 / 180, wmY = (lat: number) => Math.log(Math.tan((90 + lat) * Math.PI / 360)) * 6378137;   // градус → Web Mercator
const fill = (color: string, a = 0.6, outline = "rgba(255,255,255,.55)", w = 0.6) => ({ type: "simple-fill", color: hex(color, a), outline: { color: outline, width: w } });
const hex = (h: string, a: number) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a]; };
const extrude = (color: string, a = 1) => ({ type: "polygon-3d", symbolLayers: [{ type: "extrude", material: { color: hex(color, a) }, edges: { type: "solid", color: [20, 30, 45, 0.55], size: 0.6 } }] });
/** Давхаргын самбарын мөрүүд: түлхүүр → газрын зургийн давхарга(ууд) */
const LAYER_DEFS: (LayerDef & { mode?: Mode })[] = [
  { k: "imesh", mode: "3d", label: "3D mesh — бодит зураглал (3D)", color: "#9fb6d8" },
  { k: "bmesh", mode: "3d", label: "Барилгын загвар (3D)", color: "#d8cfc0" },
  { k: "dsmimg", mode: "2d", label: "DSM өндрийн зураг (2D)", color: "#c2874a" },
  { k: "ortho", label: "Ортофото (2026, 3 см)", color: "#8a9aa8" }, { k: "units", label: "Хэсэг (шинжилгээний нэгж)", color: "#facc15" },
  { k: "buildings", label: "Барилга", color: "#5f93d6" }, { k: "gers", label: "Гэр", color: "#f1f5f9", shape: "dot" },
  { k: "parcels", label: "Нэгж талбар (03-д)", color: "#e09a5e" }, { k: "facilities", label: "Сургууль, цэцэрлэг, эмнэлэг, буудал", color: "#60a5fa", shape: "dot" },
  { k: "green", label: "Ногоон байгууламж", color: "#2e9e5b" }, { k: "hazard", label: "Үерийн зам, эгц налуу", color: "#38bdf8" }, { k: "boundary", label: "Төслийн хил", color: "#4f8cff", shape: "line" }, { k: "khoroo", label: "Хорооны хил", color: "#f5c542", shape: "line" },
];
const OPACITY_OF: Record<string, string[]> = { imesh: ["imesh"], khoroo: ["khoroo"], ortho: ["ortho", "orthoHi"], units: ["units"], buildings: ["buildings", "scenBld"], gers: ["gers"], bmesh: ["bmesh", "scenMesh"], parcels: ["parcels"], facilities: ["facilities"],
  green: ["green", "scenGreen", "scenLot"], hazard: ["hazard", "flow"], boundary: ["boundary"] };
const BASEMAPS = ["topo-vector", "satellite", "hybrid", "streets-vector", "streets-navigation-vector", "osm", "gray-vector", "dark-gray-vector", "streets-night-vector", "terrain"];
const flat = (color: string) => fill(color, 0.92, "rgba(20,30,45,.75)", 0.5);
const tree2d = { type: "simple", symbol: { type: "simple-marker", size: 4, color: [70, 130, 70, 1], outline: null } };
/** Одоо байгаа барилга: 3D-д давхраар өргөнө, 2D-д хавтгай полигон */
const bldRenderer = (mode: Mode, ortho = false) => {
  const up = mode === "3d";
  const sym = up ? extrude : ortho ? (color: string) => fill(color, .27, "rgba(242,246,250,.48)", .45) : flat;
  return { type: "unique-value", field: "ug", defaultSymbol: sym("#6b7280"), uniqueValueInfos: Object.entries(BLD_USE).map(([k, v]) => ({ value: k, symbol: sym(v.color) })),
    ...(up ? { visualVariables: [{ type: "size", valueExpression: `Max(1, $feature.floors) * ${FLOOR_H}`, valueUnit: "meters" }] } : {}) };
};
const GREEN: Record<string, string> = { park: "#5f9a4c", court: "#86b56c", yard: "#9dc284", pocket: "#8fbb76", corridor: "#5a9bbf", slope: "#958a66" };
export const SCEN_ROLE: Record<string, { label: string; color: string }> = {
  res: { label: "Орон сууц", color: "#e9dcc3" }, school: { label: "Сургууль", color: "#bf9440" }, kinder: { label: "Цэцэрлэг", color: "#c77a9a" },
};
export const GREEN_ROLE: Record<string, { label: string; color: string }> = {
  park: { label: "Цэцэрлэгт хүрээлэн", color: GREEN.park }, court: { label: "Дотоод хашаа", color: GREEN.court }, corridor: { label: "Үерийн ногоон коридор", color: GREEN.corridor }, slope: { label: "Эгц налуу — ногоон", color: GREEN.slope },
};

export default function MapCanvas() {
  const el = useRef<HTMLDivElement>(null), wrap = useRef<HTMLDivElement>(null);
  const mods = useRef<MapMods>({}), measuring = useRef(false), home = useRef<Any>(null);
  const [layers, setLayers] = useState<Record<string, boolean>>({ imesh: true, dsmimg: true, khoroo: true, bmesh: true, ortho: true, units: true, buildings: true, gers: true, parcels: true, facilities: true, green: true, hazard: false, boundary: true });
  const [opacity, setOpacity] = useState<Record<string, number>>({});
  const [labels, setLabels] = useState(false);
  const [gerDuplicates, setGerDuplicates] = useState<number[]>([]);
  const [dsmImage, setDsmImage] = useState<ImageryLayer | null>(null);
  const R = useRef<{ view?: Any; map?: Any; surf?: Any; suitCanvas?: HTMLCanvasElement; symMode?: string; bm?: Record<string, Any>; treeR?: Any; views: Partial<Record<Mode, Any>>; make?: (m: Mode, vp?: Any) => Any; L: Record<string, Any>; oid: Map<number, number>; hl?: Any; unitsView?: Any }>({ views: {}, L: {}, oid: new Map() });
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("3d");
  const [busy, setBusy] = useState(false);
  const [surfOn, setSurfOn] = useState(false);
  const [treesOn, setTreesOn] = useState(false); // модны 3D тэмдэг ачаалагдсан эсэх
  const [meshRings, setMeshRings] = useState<number[][][] | null>(null);   // mesh-ийн хамрах талбай = төслийн хил (EPSG:3857)
  const [imOn, setImOn] = useState(false);       // серверийн бодит 3D mesh ачаалагдсан эсэх
  const [bmOn, setBmOn] = useState(false);
  const [tick, setTick] = useState(0);      // view солигдсоны дараа сонголтын тодруулгыг сэргээнэ
  const { data, section, metric, rows, selected, setSelected, scen, prepView, benefit } = useApp();
  const ben = useBenefit();
  const traf = useTraffic();
  const trafOn = section === "prep" && prepView === "benefit" && benefit === "traffic";
  const activeFacility = section === "current" && FAC[metric] ? metric : null;
  const suitImg = useSuitImage();
  const imUse = layers.imesh && imOn;
  const showDsm = mode === "2d" && layers.dsmimg;

  // ── нэг удаа: view + давхарга ──
  useEffect(() => {
    if (!data || !el.current) return;
    let dead = false;
    (async () => {
      const baseP = loadBaseLayers();      // барилга, гэр, нэгж талбар — серверээс (ар талд, модулиудтай зэрэг)
      const [ArcGISMap, SceneView, MapView, GeoJSONLayer, WebTileLayer, TileInfo, Basemap, Extent, BasemapGallery, LocalBasemapsSource, Measurement, GraphicsLayer] = (await Promise.all([
        import("@arcgis/core/Map"), import("@arcgis/core/views/SceneView"), import("@arcgis/core/views/MapView"), import("@arcgis/core/layers/GeoJSONLayer"), import("@arcgis/core/layers/WebTileLayer"),
        import("@arcgis/core/layers/support/TileInfo"), import("@arcgis/core/Basemap"), import("@arcgis/core/geometry/Extent"),
        import("@arcgis/core/widgets/BasemapGallery"), import("@arcgis/core/widgets/BasemapGallery/support/LocalBasemapsSource"), import("@arcgis/core/widgets/Measurement"), import("@arcgis/core/layers/GraphicsLayer"),
      ])).map((m) => m.default) as Any[];
      const { watch } = await import("@arcgis/core/core/reactiveUtils");
      const [IntegratedMeshLayer, MapImageLayer, FeatureLayer, SceneModifications, SceneModification, MediaLayer, ImageElement, ExtentGeoref] = (await Promise.all([
        import("@arcgis/core/layers/IntegratedMeshLayer"), import("@arcgis/core/layers/MapImageLayer"), import("@arcgis/core/layers/FeatureLayer"),
        import("@arcgis/core/layers/support/SceneModifications"), import("@arcgis/core/layers/support/SceneModification"),
          import("@arcgis/core/layers/MediaLayer"), import("@arcgis/core/layers/support/ImageElement"), import("@arcgis/core/layers/support/ExtentAndRotationGeoreference"),
      ])).map((m) => m.default) as Any[];
      const Graphic = (await import("@arcgis/core/Graphic")).default;
      const svc: Partial<BaseUrls> = (await baseP) ?? {};
      if (dead) return;
      (window as Any).__baseSrc = svc.buildings ? "service" : "local";
      const [x0, y0, x1, y1] = data.meta.extent;
      home.current = new Extent({ xmin: x0, ymin: y0, xmax: x1, ymax: y1, spatialReference: { wkid: 4326 } }).expand(1.12);
      const gj = (id: string, url: string, o: Any = {}) => new GeoJSONLayer({ id, url: (svc as Record<string, string>)[url] ?? `/data/${url}.geojson`, outFields: ["*"], popupEnabled: false, elevationInfo: { mode: "on-the-ground" }, ...o });
      const L = R.current.L;
      // хавтан z7–19-д л бий → доод түвшнийг LOD-оос хасна (эс бөгөөс SceneView байхгүй хавтан асууж 404 алдаа гаргана)
      const orthoTiles = TileInfo.create({ numLODs: 20 }); orthoTiles.lods = orthoTiles.lods.filter((l: Any) => l.level >= 7);
      L.ortho = new WebTileLayer({ id: "ortho", urlTemplate: `${location.origin}/tiles/{level}/{col}/{row}.webp`, tileInfo: orthoTiles,
        // хүрээ нь давхаргын координатын системд (Web Mercator) байх ёстой — градусаар өгвөл MapView хавтан огт асуухгүй
        fullExtent: new Extent({ xmin: wmX(x0), ymin: wmY(y0), xmax: wmX(x1), ymax: wmY(y1), spatialReference: { wkid: 3857 } }) });
      // ── нийтэлсэн үйлчилгээ: бодит 3D mesh, 3 см ортофото (ойртоход), хорооны хил ──
      L.imesh = new IntegratedMeshLayer({ id: "imesh", url: SVC.mesh, visible: false });
      L.imesh.load().then(() => L.boundary.queryFeatures({ where: "1=1", returnGeometry: true, outSpatialReference: { wkid: 3857 } }))
        .then(({ features }: { features: Any[] }) => { if (dead) return; setMeshRings(features.flatMap((f) => f.geometry.rings)); setImOn(true); }).catch((e: unknown) => console.warn("[imesh] үйлчилгээ нээгдсэнгүй → DSM-ээс гаргасан загвар руу шилжинэ", e));
      L.orthoHi = new MapImageLayer({ id: "orthoHi", url: SVC.ortho, imageFormat: "png32", minScale: 1300, visible: false });   // хавтан z19 (~0.2 м) бүдгэрэх зайнаас дотогш
      L.khoroo = new FeatureLayer({ id: "khoroo", url: `${SVC.base}/1`, outFields: ["name"], popupEnabled: false, elevationInfo: { mode: "on-the-ground" },
        renderer: { type: "simple", symbol: { type: "simple-fill", color: [0, 0, 0, 0], outline: { color: [245, 197, 66, 1], width: 1.6, style: "dash" } } } });
      mods.current.scene = { SceneModifications, SceneModification };
      // тохиромжийн үнэлгээний raster (lib/suit) — «Тохиромж» хэсэгт л харагдана
      L.suit = new MediaLayer({ id: "suit", source: [], opacity: 0.82, visible: false });
      mods.current.media = { ImageElement, ExtentGeoref, Extent };
      L.units = gj("units", "units", { renderer: { type: "simple", symbol: fill("#64748b", 0.3) } });
      L.parcels = gj("parcels", "parcels", { visible: false });
      L.green = gj("green", "green", { renderer: { type: "simple", symbol: fill("#2e9e5b", 0.75, "rgba(255,255,255,.7)") } });
      L.hazard = gj("hazard", "hazard", { visible: false, renderer: { type: "unique-value", field: "kind", uniqueValueInfos: [
        { value: "flood", symbol: fill("#38bdf8", 0.45, "#38bdf8", 1) }, { value: "steep", symbol: fill("#ef4444", 0.32, "#ef4444", 0.8) }] } });
      L.flow = gj("flow", "flow", { visible: false, renderer: { type: "unique-value", field: "cls", uniqueValueInfos: [1, 2, 3].map((c) => ({ value: c, symbol: { type: "simple-line", color: [37, 99, 235, 0.95], width: c * 1.4 } })) } });
      L.buildings = gj("buildings", "buildings", { renderer: bldRenderer("3d") });
      // Холоос нэг пикселээс жижиг гэрийг тусад нь зурахгүй.
      L.gers = gj("gers", "gers", { renderer: gerRenderer("3d"), minScale: 20000 });
      // Давхардсан координатыг зөвхөн дүрслэлээс хасна. Өрхийн тоо өөрчлөгдөхгүй.
      L.gers.queryFeatures({ where: "1=1", outFields: ["gid"], returnGeometry: true, outSpatialReference: { wkid: 3857 } })
        .then(({ features }: { features: Any[] }) => {
          if (dead) return;
          const points = new Set<string>(), duplicates: number[] = [];
          for (const f of features) {
            const { x, y } = f.geometry;
            const key = `${x},${y}`;
            if (points.has(key)) duplicates.push(f.attributes.gid);
            else points.add(key);
          }
          setGerDuplicates(duplicates);
        }).catch((e: unknown) => console.warn("[gers]", e));
      L.scenGreen = gj("scenGreen", "scen", { visible: false, renderer: { type: "unique-value", field: "role", defaultSymbol: fill("#93cd7b", 0.9, "rgba(255,255,255,.4)", 0.4),
        uniqueValueInfos: Object.entries(GREEN).map(([k, c]) => ({ value: k, symbol: fill(c, 0.92, "rgba(255,255,255,.4)", 0.4) })) } });
      L.scenLot = gj("scenLot", "scen", { visible: false, renderer: { type: "simple", symbol: fill("#d9d4c8", 0.55, "rgba(30,40,55,.8)", 0.7) } });
      L.scenStreet = gj("scenStreet", "scen_streets", { visible: false, renderer: { type: "unique-value", field: "cls", uniqueValueInfos: [
        { value: "perimeter", symbol: { type: "simple-line", color: [40, 48, 60, 0.95], width: 5 } }, { value: "collector", symbol: { type: "simple-line", color: [60, 68, 80, 0.95], width: 3.6 } },
        { value: "local", symbol: { type: "simple-line", color: [110, 118, 130, 0.9], width: 2.2 } }, { value: "inner", symbol: { type: "simple-line", color: [134, 197, 109, 0.95], width: 2.2, style: "short-dash" } }] } });
      L.scenBld = gj("scenBld", "scen", { visible: false });
      // ── бодит горимын хувилбар: цэвэрлэсэн бүсийн суурь, бодит өргөнтэй зам, мод, фасадтай барилга ──
      L.scenGround = gj("scenGround", "scen_ground", { visible: false, renderer: { type: "simple", symbol: fill("#b7ae9c", 1, "rgba(0,0,0,0)", 0) } });
      L.scenRoad = gj("scenRoad", "scen_roads", { visible: false, renderer: { type: "unique-value", field: "kind", uniqueValueInfos: [
        { value: "road", symbol: fill("#4b4f55", 1, "rgba(230,230,230,.55)", 0.5) }, { value: "shared", symbol: fill("#a59f93", 1, "rgba(0,0,0,0)", 0) }, { value: "walk", symbol: fill("#c9c3b6", 1, "rgba(0,0,0,0)", 0) }] } });
      L.scenTrees = gj("scenTrees", "scen_trees", { visible: false, renderer: tree2d });
      L.scenMesh = new GraphicsLayer({ id: "scenMesh", elevationInfo: { mode: "absolute-height" }, visible: false });
      treeSymbols().then((sy) => { if (dead) return; R.current.treeR = { type: "unique-value", field: "sp", defaultSymbol: sy.dec, uniqueValueInfos: Object.entries(sy).map(([k, symbol]) => ({ value: k, symbol })),
        visualVariables: [{ type: "size", field: "h", axis: "height", valueUnit: "meters" }, { type: "size", axis: "width-and-depth", useSymbolValue: true }, { type: "rotation", field: "rot" }] }; setTreesOn(true); }).catch((e) => console.warn("[trees]", e));
      // үр өгөөж: шинэ сургууль, цэцэрлэгийн байршил ба хүртээмжийн тойрог
      L.fx = new GraphicsLayer({ id: "fx", elevationInfo: { mode: "on-the-ground" } });
      // замын хөдөлгөөний симуляци: гудамжны дундаж хурд + хөдөлж буй машин
      L.trafRoads = new GraphicsLayer({ id: "trafRoads", elevationInfo: { mode: "on-the-ground" }, visible: false });
      L.trafCars = new GraphicsLayer({ id: "trafCars", elevationInfo: { mode: "on-the-ground" }, visible: false });
      mods.current.Graphic = Graphic;
      L.bmesh = new GraphicsLayer({ id: "bmesh", elevationInfo: { mode: "absolute-height" }, visible: false });
      L.boundary = gj("boundary", "boundary", { renderer: { type: "simple", symbol: { type: "simple-fill", color: [0, 0, 0, 0], outline: { color: [79, 140, 255, 1], width: 2.4 } } } });
      L.facilities = gj("facilities", "facilities", { elevationInfo: { mode: "relative-to-scene" },
        renderer: facRenderer("3d", "project"), orderBy: [{ field: "inside", order: "ascending" }] });
      // Esri-ийн суурь зургийн цомог — API түлхүүр шаарддаггүй суурь зургууд; хоёр view нэг жагсаалтыг хуваалцана
      const basemaps = BASEMAPS.map((id) => Basemap.fromId(id)).filter(Boolean);
      mods.current = { ...mods.current, BasemapGallery, LocalBasemapsSource, Measurement, watch, basemaps };
      const map = new ArcGISMap({ basemap: basemaps[0], ground: "world-elevation",
        layers: [L.ortho, L.orthoHi, L.imesh, L.suit, L.units, L.green, L.parcels, L.hazard, L.scenGround, L.scenLot, L.scenGreen, L.scenRoad, L.scenStreet, L.flow, L.buildings, L.bmesh, L.scenBld, L.scenMesh, L.scenTrees, L.gers, L.khoroo, L.boundary, L.trafRoads, L.trafCars, L.fx, L.facilities] });
      R.current.map = map;
      const make = (m: Mode, vp?: Any) => {
        const base = { container: el.current!, map, popupEnabled: false, ui: { components: ["attribution"] } };   // хэрэгсэл — MapTools (өөрийн шилэн капсул)
        const v = m === "3d"
          ? new SceneView({ ...base, qualityProfile: "high",
              ...(vp ? { viewpoint: vp } : { camera: { position: { longitude: (x0 + x1) / 2, latitude: y0 - 0.0165, z: 3700 }, tilt: 52, heading: 0 } }),
              environment: { atmosphereEnabled: true, atmosphere: { quality: "high" }, starsEnabled: false, // нар: ортофото авсан өдөр, цаг орчим (2026-04-23 ~11:00 УБ) → загварын сүүдэр зурган дээрх сүүдэртэй нэг зүгт
              lighting: { type: "sun", date: new Date("2026-04-23T03:00:00Z"), directShadowsEnabled: true, ambientOcclusionEnabled: true, cameraTrackingEnabled: false } } } as Any)
          : new MapView({ ...base, viewpoint: vp, constraints: { snapToZoom: false }, background: { color: [5, 7, 13, 1] } } as Any);
        v.theme = { accentColor: [79, 140, 255, 1] };
        v.on("click", async (e: Any) => {
          if (measuring.current) return;      // хэмжилтийн үед хэсэг сонгохгүй
          const hit = await v.hitTest(e, { include: [L.units] });
          const g = hit.results.find((r: Any) => r.graphic?.layer === L.units)?.graphic;
          setSelected(g ? g.attributes.blk : null);
        });
        return v;
      };
      const view = make("3d");
      R.current.view = view; R.current.views = { "3d": view }; R.current.make = make;
      if (process.env.NODE_ENV !== "production") (window as Any).__view = view;
      await view.when(); await L.units.when();
      await view.goTo({ target: home.current, tilt: 50, heading: 0 }, { animate: false }).catch(() => {});
      const fs = await L.units.queryFeatures({ where: "1=1", outFields: ["blk", L.units.objectIdField], returnGeometry: false });
      for (const f of fs.features) R.current.oid.set(f.attributes.blk, f.attributes[L.units.objectIdField]);
      R.current.unitsView = await view.whenLayerView(L.units);
      if (!dead) setReady(true);
      // барилгын 3D загвар (28 МБ) — зураг гарсны дараа ар талд ачаална
      loadBuildingMeshes().then((bm) => { if (dead || !bm) return; R.current.bm = bm; L.bmesh.addMany(Object.values(bm)); setBmOn(true); }).catch((e) => console.warn("[bmesh]", e));
    })().catch((e) => console.error("[map]", e));
    return () => { dead = true; for (const v of Object.values(R.current.views)) { try { v?.destroy(); } catch {} } R.current = { views: {}, L: {}, oid: new Map() }; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // ── хэсгийн будалт + давхаргын ил байдал ──
  useEffect(() => {
    const L = R.current.L; if (!ready) return;
    const sc = section === "scenario";
    const ground = mode === "3d" && surfOn;
    const im = ground && imUse;                  // серверийн бодит 3D mesh харагдаж байгаа
    const real = ground && (im || (layers.bmesh && bmOn));      // бодит харагдац: серверийн mesh эсвэл DSM-ээс гаргасан барилгын загвар
    const benOn = section === "prep" && prepView === "benefit" && !!ben && benefit !== "traffic";
    const ramp = BENEFITS.find((b) => b.id === benefit)!.ramp, breaks = benOn ? benefitBreaks(ben, benefit) : [];
    const color = (r: (typeof rows)[number]): [string, number, string?, number?] => {
      if (section === "suit") return [NO_DATA, 0.01];      // raster харагдахын тулд хэсгийг зөвхөн хүрээгээр
      if (section === "overview") return [UTYPE[r.utype]?.color ?? NO_DATA, layers.ortho && !real ? 0.34 : 0.5];
      if (section === "prep" && prepView === "site") return r.site != null ? [PHASE_COLOR[r.phase], 0.01, PHASE_COLOR[r.phase], 2.4] : ["#334155", 0.1];   // тохиромжийн raster дээр ээлжийг хүрээгээр
      if (section === "prep" && prepView === "benefit") {
        const u = benOn ? ben.units.get(r.blk) : undefined, v = u ? benefitValue(u, benefit) : null;
        return v == null ? ["#334155", 0.06] : [ramp[benefitClass(v, breaks)], benefit === "green" ? 0.5 : 0.8];
      }
      if (section === "prep") return [r.redev ? "#c97d55" : "#334155", r.redev ? 0.4 : 0.1];
      const s = metricScore(r, metric); return [scoreColor(s), s == null ? 0.25 : 0.66];
    };
    // газрын зурагт тоогоор: талбай сонголт — тохиромжийн оноо; үр өгөөж — хэсгийн утга
    const lab: Record<string, string> = {};
    if (section === "prep" && prepView === "site") for (const r of rows) { if (r.site != null) lab[r.blk] = String(Math.round(r.site)); }
    else if (benOn) for (const u of ben.units.values()) { const v = benefitValue(u, benefit); if (v != null) lab[u.blk] = benefitText(v, benefit); }
    const hasLab = Object.keys(lab).length > 0;
    L.units.renderer = { type: "unique-value", field: "blk", defaultSymbol: fill(NO_DATA, 0.2),
      uniqueValueInfos: rows.map((r) => { const [c, a, o, w] = color(r); return { value: r.blk, symbol: fill(c, a * (real && !o ? 0.62 : 1), o ?? "rgba(255,255,255,.45)", w ?? 0.5) }; }) };   // бодит горимд доорх бодит гадарга тодорхой харагдана
    L.units.visible = !sc && layers.units;
    L.parcels.visible = section === "prep" && (prepView === "reloc" || prepView === "cost") && layers.parcels;
    L.parcels.renderer = { type: "unique-value", valueExpression: "IIf($feature.redev == 1, IIf($feature.right == 'өмчлөх', 'own', 'poss'), 'no')", uniqueValueInfos: [
      { value: "own", symbol: fill("#e09a5e", 0.55, "rgba(255,255,255,.8)", 0.5) }, { value: "poss", symbol: fill("#958ad6", 0.6, "rgba(255,255,255,.8)", 0.5) },
      { value: "no", symbol: fill("#94a3b8", 0.06, "rgba(255,255,255,.3)", 0.4) }] };
    const where = `scen = '${scen.id}' AND ((zone = 'ger' AND phase <= ${scen.maxPhase})${scen.useVacant ? " OR zone = 'vacant'" : ""})`;
    for (const [k, kind] of [["scenBld", "bld"], ["scenLot", "lot"], ["scenGreen", "green"]] as const) { L[k].visible = sc || (k === "scenGreen" && benOn && benefit === "green"); L[k].definitionExpression = `${where} AND kind = '${kind}'`; }
    L.scenStreet.visible = sc && !real; L.scenStreet.definitionExpression = where;
    // бодит горим: суурь + зам + мод + фасадтай барилга; энгийн горим: өнгөт блок
    const zwhere = `(zone = 'ger' AND phase <= ${scen.maxPhase})${scen.useVacant ? " OR zone = 'vacant'" : ""}`;
    L.scenGround.visible = sc && real; L.scenGround.definitionExpression = zwhere;
    L.scenRoad.visible = sc && real; L.scenRoad.definitionExpression = `scen = '${scen.id}' AND (${zwhere})`;
    L.scenTrees.visible = sc && real && treesOn && layers.green; L.scenTrees.definitionExpression = where;
    // ArcGIS нь renderer-ийг өөрийн объект болгон хөрвүүлдэг тул төрлөөр нь шалгана.
    if (real && R.current.treeR && L.scenTrees.renderer.type !== "unique-value") L.scenTrees.renderer = R.current.treeR;
    else if (!real && L.scenTrees.renderer.type !== "simple") L.scenTrees.renderer = tree2d;
    L.scenMesh.visible = sc && real;
    L.scenBld.visible = sc && !real && layers.buildings;
    L.scenLot.renderer = { type: "simple", symbol: real ? fill("#cbc4b6", 1, "rgba(60,60,60,.25)", 0.4) : fill("#d9d4c8", 0.55, "rgba(30,40,55,.8)", 0.7) };
    const sym = mode === "3d" ? extrude : flat;
    L.buildings.renderer = bldRenderer(mode, layers.ortho || showDsm);
    L.bmesh.visible = real && !im;
    L.imesh.visible = im;
    for (const [g, gr] of Object.entries(R.current.bm ?? {})) gr.visible = !(sc && ((+g >= 1 && +g <= 3 && +g <= scen.maxPhase) || (+g === 4 && scen.useVacant)));
    L.scenBld.renderer = { type: "unique-value", field: "role", defaultSymbol: sym(SCEN_ROLE.res.color),
      uniqueValueInfos: Object.entries(SCEN_ROLE).map(([k, v]) => ({ value: k, symbol: sym(v.color) })),
      ...(mode === "3d" ? { visualVariables: [{ type: "size", valueExpression: `IIf($feature.role == 'res', Max(2, $feature.floors + (${scen.floorDelta})), $feature.floors) * ${FLOOR_H}`, valueUnit: "meters" }] } : {}) };
    L.buildings.visible = layers.buildings && !real && section !== "suit" && !(section === "prep" && (prepView === "site" || prepView === "benefit"));
    L.buildings.minScale = mode === "2d" && layers.ortho && section === "overview" ? 25000 : 0;
    // хувилбарт: буулгах гэр хорооллын барилгыг нууж, үлдэхийг саарлаар
    const gone = `blk IN (${rows.filter((r) => r.redev && r.phase <= scen.maxPhase).map((r) => r.blk).join(",") || 0})`;
    L.buildings.definitionExpression = sc ? `NOT (redev = 1 AND ${gone})` : "";
    L.gers.definitionExpression = [sc && `NOT (redev = 1 AND ${gone})`,
      gerDuplicates.length && `gid NOT IN (${gerDuplicates.join(",")})`].filter(Boolean).join(" AND ");
    const symKey = `${mode}${im ? "+mesh" : ""}`;
    if (R.current.symMode !== symKey) {      // тэмдгийг зөвхөн 2D ⇄ 3D солигдоход шинэчилнэ (3D тэмдэг MapView-д зурагддаггүй)
      R.current.symMode = symKey;
      // бодит mesh дээр гэр өөрөө байгаа → загварын оронд дээр нь жижиг тэмдэг
      L.gers.renderer = gerRenderer(mode, home.current.center.latitude, im);
      L.gers.elevationInfo = im ? { mode: "relative-to-scene", offset: 1.2 } : { mode: "on-the-ground" };
      L.facilities.featureReduction = mode === "3d" ? { type: "selection" } : null;
      L.facilities.labelingInfo = facilityLabels(mode);
      L.facilities.renderer = facRenderer(mode, facilityLevel(R.current.view.scale));
    }
    L.gers.minScale = im ? 5000 : 20000;      // mesh дээрх тэмдэг дэлгэцийн тогтмол хэмжээтэй → холоос нуухгүй бол бөөгнөрнө
    L.gers.visible = layers.gers;
    L.green.visible = !sc && layers.green && section !== "suit";
    const hz = layers.hazard || (section === "current" && (metric === "cat:hazard" || metric === "slope" || metric === "flood"));
    L.hazard.visible = hz; L.flow.visible = hz;
    L.facilities.visible = layers.facilities;
    L.ortho.visible = layers.ortho;
    L.orthoHi.visible = layers.ortho && !im;
    L.khoroo.visible = layers.khoroo;
    L.khoroo.labelingInfo = [{ labelExpressionInfo: { expression: "$feature.name" }, symbol: mode === "3d"
      ? { type: "label-3d", symbolLayers: [{ type: "text", material: { color: [255, 226, 140, 1] }, halo: { color: [8, 12, 24, 0.9], size: 1.4 }, font: { weight: "bold" }, size: 11 }] }
      : { type: "text", color: [255, 226, 140, 1], haloColor: [8, 12, 24, 0.9], haloSize: 1.6, font: { size: 11, weight: "bold" } } }];
    L.boundary.visible = layers.boundary;
    for (const [k, ids] of Object.entries(OPACITY_OF)) for (const id of ids) L[id].opacity = (opacity[k] ?? 1) * (id === "buildings" && sc ? 0.55 : 1);
    // Хэсгийн дугаар (A-01 …) — хэрэгслийн «Aa» товч
    const lsize = hasLab ? 10.5 : 9;
    L.units.labelingInfo = [{ labelExpressionInfo: { expression: hasLab ? `var d = ${JSON.stringify(lab)}; var k = Text($feature.blk); IIf(HasKey(d, k), d[k], "")` : "$feature.name" }, labelPlacement: "always-horizontal", symbol: mode === "3d"
      ? { type: "label-3d", symbolLayers: [{ type: "text", material: { color: [255, 255, 255, 1] }, halo: { color: [8, 17, 34, 0.9], size: 1.2 }, font: { weight: "bold" }, size: lsize }] }
      : { type: "text", color: [255, 255, 255, 1], haloColor: [8, 17, 34, 0.9], haloSize: 1.4, font: { size: lsize, weight: "bold" } } }];
    L.units.labelsVisible = labels || hasLab;
    const facOnly = activeFacility ?? (benOn && (benefit === "kinder" || benefit === "school") ? benefit : null);
    L.facilities.definitionExpression = facOnly ? `ftype = '${facOnly}'` : "";
    // шинэ сургууль / цэцэрлэг: тэмдэг + хүртээмжийн тойрог (шулуун зайгаар = радиус / тойрох коэффициент)
    const fx = L.fx, G = mods.current.Graphic; fx.removeAll();
    if (benOn && G && (benefit === "kinder" || benefit === "school")) {
      const rad = ben.radius[benefit] / DETOUR, col = hex(ramp[4], 1), href = FAC_ICON[benefit];
      for (const f of ben.fac) { if (f.type !== benefit) continue;
        const ring = Array.from({ length: 49 }, (_, i) => { const t = (i / 48) * 2 * Math.PI; return [f.c[0] + (rad * Math.cos(t)) / (111320 * Math.cos((f.c[1] * Math.PI) / 180)), f.c[1] + (rad * Math.sin(t)) / 110540]; });
        fx.add(new G({ geometry: { type: "polygon", rings: [ring], spatialReference: { wkid: 4326 } }, symbol: { type: "simple-fill", color: [col[0], col[1], col[2], 0.05], outline: { color: col, width: 1.5, style: "dash" } } }));
        fx.add(new G({ geometry: { type: "point", longitude: f.c[0], latitude: f.c[1] }, symbol: mode === "3d"
          ? { type: "point-3d", symbolLayers: [{ type: "icon", resource: { href }, size: "26px", outline: { color: [255, 255, 255, 1], size: 1 } }], verticalOffset: { screenLength: 22, maxWorldLength: 40, minWorldLength: 2 }, callout: { type: "line", size: 0.8, color: [255, 255, 255, 0.95] } }
          : { type: "picture-marker", url: href, width: "28px", height: "28px" } }));
      }
    }
  }, [ready, rows, section, metric, activeFacility, scen, layers, prepView, benefit, ben, mode, opacity, labels, surfOn, bmOn, imUse, treesOn, gerDuplicates, showDsm]);

  // Масштабын зааг давахад зөвхөн цэгэн тэмдгээ солино. 2D-д хамгийн ойрын
  // харагдаж буй цэг хүртэлх зайгаар диаметрийг хязгаарлана.
  useEffect(() => {
    const { view, L } = R.current;
    const watch = mods.current.watch;
    if (!ready || !view || !watch || view.type !== mode) return;
    let dead = false;
    let spacing: ReturnType<typeof facilitySpacing> | undefined, lastScale = 0;
    const render = () => {
      L.facilities.renderer = facRenderer(mode, facilityLevel(view.scale), spacing, view.resolution);
      lastScale = view.scale;
    };
    if (mode === "2d") L.facilities.queryFeatures({ where: L.facilities.definitionExpression || "1=1", outFields: ["fac_id", "ftype", "inside"],
      returnGeometry: true, outSpatialReference: { wkid: 3857 } }).then(({ features }: { features: Any[] }) => {
        if (dead) return;
        spacing = facilitySpacing(features);
        render();
      }).catch((e: unknown) => console.warn("[facilities]", e));
    const handle = watch(() => mode === "2d" ? (view.stationary ? view.scale : null) : facilityLevel(view.scale),
      (value: number | string | null) => { if (value != null && view.scale !== lastScale) render(); }, { initial: true });
    return () => { dead = true; handle.remove(); };
  }, [ready, mode, tick, activeFacility]);

  // Нэг Map хуваалцдаг тул DSM-ийг 3D-д шилжихийн өмнө бүрэн салгана.
  useEffect(() => {
    const { view, map, L } = R.current;
    if (!ready || !showDsm || view?.type !== "2d") return;
    let stopped = false;
    let image: ImageryLayer | undefined;
    import("@/lib/dsm2d").then(({ createDsmImage }) => {
      if (stopped) return;
      image = createDsmImage();
      map.add(image, map.layers.indexOf(L.suit));
      setDsmImage(image);
    }).catch((e) => console.warn("[dsmimg]", e));
    return () => {
      stopped = true;
      if (!image) return;
      map.remove(image);
      image.destroy();
      setDsmImage(null);
    };
  }, [ready, showDsm, tick]);

  useEffect(() => {
    if (dsmImage) dsmImage.opacity = opacity.dsmimg ?? 1;
  }, [dsmImage, opacity.dsmimg]);

  // 3D загварын суурь нь нүцгэн газрын өндөр (DTM).
  const scOn = section === "scenario";
  useEffect(() => {
    const r = R.current; if (!ready || !r.map) return;
    let dead = false;
    const drop = () => { if (r.surf) { r.map.ground.layers.remove(r.surf); r.surf.destroy?.(); r.surf = undefined; } };
    if (!layers.bmesh && !imUse) { drop(); setSurfOn(false); return; }
    const mesh = imUse && meshRings ? { ext: MESH_EXT, rings: meshRings, drop: 1.2 } : undefined;
    createTerrainLayer(mesh, mesh && scOn ? { maxPhase: scen.maxPhase, vacant: scen.useVacant } : null).then((lyr) => {
      if (dead || !lyr) { lyr?.destroy?.(); return; }
      drop(); r.surf = lyr; r.map.ground.layers.add(lyr); setSurfOn(true);
    }).catch((e) => console.error("[dtm]", e));
    return () => { dead = true; };
  }, [ready, layers.bmesh, imUse, meshRings, scOn, scen.maxPhase, scen.useVacant]);

  // ── хувилбар: дахин төлөвлөх бүсэд серверийн mesh-ийг тайрч (clip), шинэ барилгыг цэвэр газарт суулгана ──
  useEffect(() => {
    const { L } = R.current, S = mods.current.scene; if (!ready || !imOn || !S) return;
    if (!scOn) { L.imesh.modifications = null; return; }
    let dead = false;
    L.scenGround.queryFeatures({ where: `(zone = 'ger' AND phase <= ${scen.maxPhase})${scen.useVacant ? " OR zone = 'vacant'" : ""}`, returnGeometry: true, outSpatialReference: { wkid: 3857 } })
      .then(({ features }: { features: Any[] }) => { if (!dead) L.imesh.modifications = new S.SceneModifications(features.map((f) => new S.SceneModification({ geometry: f.geometry, type: "clip" }))); })
      .catch((e: unknown) => console.warn("[imesh] clip", e));
    return () => { dead = true; };
  }, [ready, imOn, scOn, scen.maxPhase, scen.useVacant]);

  // ── замын хөдөлгөөн: хэмжсэн дундаж хурдаар гудамжийг будна ──
  const trafRes = trafOn ? traf.results[traf.view] : undefined;
  useEffect(() => {
    const L = R.current.L, G = mods.current.Graphic; if (!ready || !G || !L.trafRoads) return;
    L.trafRoads.visible = L.trafCars.visible = trafOn;
    L.trafRoads.removeAll();
    if (!trafRes) return;
    L.trafRoads.addMany(trafRes.edge.map((e) => new G({ geometry: { type: "polyline", paths: [e.p], spatialReference: { wkid: 102100 } },
      symbol: { type: "simple-line", cap: "round", width: e.c <= 3 ? 3.4 : e.c >= 6 ? 2.6 : 1.7, color: hex(e.kmh == null ? IDLE_COLOR : SPEED_COLOR[speedClass(e.kmh / e.lim)], e.kmh == null ? 0.7 : 0.95) } })));
  }, [ready, trafOn, trafRes]);
  // ── замын хөдөлгөөн: «Тоглуулах» үед симуляцийг бодит цагт урагшлуулж машинуудыг зурна ──
  const trafPlay = trafOn && traf.playing && !!trafRes;
  useEffect(() => {
    const lyr = R.current.L.trafCars, G = mods.current.Graphic; if (!ready || !lyr || !G) return;
    if (!trafPlay || !traf.scen) { lyr.removeAll(); return; }
    let dead = false, raf = 0, sim: Sim | null = null, last = 0, drawn = 0, told = 0;
    const pool: Any[] = [], sym = SPEED_COLOR.map((c) => ({ type: "simple-marker", style: "circle", size: 5.5, color: hex(c, 1), outline: { color: [10, 16, 28, 0.9], width: 0.6 } }));
    const loop = (now: number) => {
      if (dead || !sim) return;
      sim.step(Math.min(0.12, (now - (last || now)) / 1000) * getTraffic().speed); last = now;
      if (now - drawn > 90) { drawn = now;
        const ps = sim.poses();
        for (let i = 0; i < ps.length; i++) { const p = ps[i], geometry = { type: "point", x: p.x, y: p.y, spatialReference: { wkid: 102100 } };
          if (pool[i]) { pool[i].geometry = geometry; if (pool[i].attributes.k !== p.k) { pool[i].attributes.k = p.k; pool[i].symbol = sym[p.k]; } }
          else { pool[i] = new G({ geometry, symbol: sym[p.k], attributes: { k: p.k } }); lyr.add(pool[i]); } }
        if (pool.length > ps.length) lyr.removeMany(pool.splice(ps.length));
      }
      if (now - told > 800) { told = now; setTraffic({ live: { ...sim.stats(), t: sim.t } }); }
      raf = requestAnimationFrame(loop);
    };
    makeSim(traf.view, traf.scen, 11).then((s) => { if (dead) return; s.step(300); s.resetStats(); sim = s; raf = requestAnimationFrame(loop); }).catch((e) => console.warn("[traffic]", e));
    return () => { dead = true; cancelAnimationFrame(raf); lyr.removeAll(); };
  }, [ready, trafPlay, traf.view, traf.scen]);

  // ── тохиромжийн raster: зураг солигдох бүрд MediaLayer-ийн элементийг шинэчилнэ ──
  useEffect(() => {
    const lyr = R.current.L.suit, M = mods.current.media; if (!ready || !lyr || !M) return;
    lyr.visible = (section === "suit" || (section === "prep" && prepView === "site")) && !!suitImg;
    if (!suitImg || R.current.suitCanvas === suitImg.canvas) return;
    R.current.suitCanvas = suitImg.canvas;
    const [xmin, ymin, xmax, ymax] = suitImg.ext;
    lyr.source.elements.removeAll();
    lyr.source.elements.add(new M.ImageElement({ image: suitImg.canvas, georeference: new M.ExtentGeoref({ extent: new M.Extent({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 3857 } }) }) }));
  }, [ready, suitImg, section, prepView]);

  // ── хувилбарын шинэ барилгын 3D загвар: сонголт өөрчлөгдөх бүрд дахин угсарна ──
  const realScen = scOn && mode === "3d" && surfOn && (imUse || (layers.bmesh && bmOn));
  useEffect(() => {
    const lyr = R.current.L.scenMesh; if (!ready || !lyr || !realScen) return;
    let dead = false;
    buildScenMesh({ id: scen.id, maxPhase: scen.maxPhase, useVacant: scen.useVacant, floorDelta: scen.floorDelta }).then((g) => { if (dead) return; lyr.removeAll(); if (g) lyr.add(g); }).catch((e) => console.warn("[scen3d]", e));
    return () => { dead = true; };
  }, [ready, realScen, scen.id, scen.maxPhase, scen.useVacant, scen.floorDelta]);

  // ── 2D ⇄ 3D: идэвхтэй view-ийн container-ийг чөлөөлж, нөгөөг нь ижил харагдацаар (viewpoint) залгана ──
  useEffect(() => {
    const r = R.current, old = r.view;
    if (!ready || !old || !r.make || old.type === mode || !el.current) return;
    let dead = false;
    (async () => {
      setBusy(true);
      const vp = old.viewpoint.clone(), center = old.center.clone();
      const tilt = mode === "3d" ? (r.views["3d"]?.camera.tilt ?? 52) : old.camera.tilt;
      const heading = mode === "3d" ? -old.rotation : old.camera.heading;
      // Хазайсан 3D харагдац газрын илүү их хэсгийг хамардаг — 2D-д ижил хүрээ харагдуулахын тулд масштабыг тэгшитгэнэ (буцахдаа эсрэгээр)
      const k = 1 / Math.cos(Math.min(70, tilt) * Math.PI / 180);
      const scale = old.type === "3d" ? old.scale * k : old.scale / k;
      vp.scale = scale;
      r.hl?.remove(); r.hl = undefined; r.unitsView = undefined;
      // IntegratedMesh нь MapView-д дэмжигддэггүй → 2D-д газрын зургаас түр авч, 3D-д буцааж нэмнэ
      if (mode === "2d") r.map.remove(r.L.imesh); else if (!r.map.layers.includes(r.L.imesh)) r.map.add(r.L.imesh, r.map.layers.indexOf(r.L.units));
      old.container = null;
      let v = r.views[mode];
      if (v) { v.viewpoint = vp; v.container = el.current; } else v = r.views[mode] = r.make!(mode, vp);
      r.view = v;
      if (process.env.NODE_ENV !== "production") (window as Any).__view = v;
      await v.when();
      r.unitsView = await v.whenLayerView(r.L.units);
      if (dead) return;
      // Хадгалсан камерын хуучин өндрийг ашиглавал газрын төв нь зөрдөг.
      const target = [center.longitude, center.latitude];
      await v.goTo(mode === "3d" ? { center: target, scale, tilt, heading } : { center: target, scale, rotation: -heading },
        { animate: false }).catch(() => {});
      if (dead) return;
      setTick((t) => t + 1); setBusy(false);
    })().catch((e) => { console.error("[map] view switch", e); setBusy(false); });
    return () => { dead = true; };
  }, [mode, ready]);

  // ── сонголт ──
  useEffect(() => {
    const r = R.current; if (!ready) return;
    r.hl?.remove(); r.hl = undefined;
    const oid = selected != null ? r.oid.get(selected) : undefined;
    if (oid != null && r.unitsView) r.hl = r.unitsView.highlight([oid]);
  }, [ready, selected, tick]);

  return (
    <div className="mapWrap" ref={wrap}>
      <div ref={el} className="mapView" />
      <MapTools getView={() => R.current.view} wrap={wrap} mods={mods} ready={ready} busy={busy} tick={tick} mode={mode} setMode={setMode} defs={LAYER_DEFS.filter((d) => !d.mode || d.mode === mode)}
        layers={layers} setLayers={setLayers} opacity={opacity} setOpacity={setOpacity} labels={labels} setLabels={setLabels} measuring={measuring}
        onHome={() => { const v = R.current.view; if (v && home.current) v.goTo(v.type === "3d" ? { target: home.current, tilt: 50, heading: 0 } : { target: home.current, rotation: 0 }, { duration: 700 }).catch(() => {}); }} />
      {!ready && <div className="mapLoad">Газрын зураг ачаалж байна…</div>}
    </div>
  );
}
