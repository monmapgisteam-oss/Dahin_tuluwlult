"use client";
// Газрын зураг — ArcGIS Maps SDK: 3D = SceneView, 2D = MapView (нэг Map-ийг хуваалцана; идэвхтэй view л container-тай).
// Давхаргууд статик GeoJSON; хэсгийн будалт React-ийн төлөвөөс. 3D тэмдэг (extrude) MapView-д зурагддаггүй тул барилгын renderer горимоор солигдоно.
import { MapAssetCard } from "./sections/SiteObjects";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import "@arcgis/core/assets/esri/themes/dark/main.css";
import { useApp, metricScore } from "@/lib/store";
import { STATES, lotMatch } from "@/lib/screening";
import { CLEARANCE } from "@/lib/clearance";
import master from "@/config/master.json";
import { SCORE_LEVELS, BLD_USE, BUILDING_COLORS, FAC, UTYPE, NO_DATA, type BuildingGroup, type BuildingStyle } from "@/lib/config";
import { currentGrade, scoreColor } from "@/lib/score";
import MapTools, { type LayerDef, type MapMods, type Mode } from "./MapTools";
import type ImageryLayer from "@arcgis/core/layers/ImageryLayer";
import { createTerrainLayer } from "@/lib/surface";
import { loadBuildingMeshes } from "@/lib/bmesh";
import PlanZones from "./PlanZones";
import PlanRoads from "./PlanRoads";
import { buildScenMesh, propRenderer, treeSymbols } from "@/lib/scen3d";
import { PLAN_IDS } from "@/lib/plans";
import { SVC, SVC_ON, MESH_EXT } from "@/lib/services";
import { loadBaseLayers, type BaseUrls } from "@/lib/svcdata";
import { useFloodMap } from "@/lib/flood/map";
import { onMainView, setMainView } from "@/lib/mainView";
import { HOUSE_STOVE, useAir, useWindFlow } from "@/lib/air/airStore";
import { drawWind } from "@/lib/air/windOverlay";
import { windBuildings } from "@/lib/air/windBuildings";
import { airFootprintFilter, houseOutlets, stoveHouseRenderer, type HouseSite } from "@/lib/air/stoveHouses";
import { drawAir, observeAir } from "@/lib/air/overlay";
import { AIR_SCALE, makeRaster, sampleAir, type AirMapScene } from "@/lib/air/appearance";
import { useSoil } from "@/lib/soil/soilStore";
import { SOIL_SCALE, type Field as SoilField } from "@/lib/soil/model";
import { makeSoilRaster, observeSoil, sampleSoil, type SoilScene } from "@/lib/soil/appearance";
import { syncViews } from "@/lib/compareViews";
import { onCompareCursor, setCompareCursor } from "@/lib/compare";
import type MapView from "@arcgis/core/views/MapView";
import { useCurrentBy, useZoneSel, setZoneSel, ZONES_URL } from "@/lib/zoneStore";
import { useFloodView, useSuitImage } from "@/lib/suitStore";
import { FAC_ICON, GER_ICON, facilityLevel, facilityLabels, facRenderer, facilitySpacing, gerRenderer } from "@/lib/symbols";
import { CAR_COLORS, subscribeReplay, useTraffic } from "@/lib/trafficStore";
import { drawVehicles } from "@/lib/traffic/vehicleCanvas";
import { mainHeads, onSignalFocus, signalIcon } from "@/lib/traffic/signalDisplay";
import { IDLE_COLOR, SPEED_COLOR, speedClass } from "@/lib/traffic/sim";
import { DETOUR, useBenefit, useBenefitMap } from "@/lib/benefit";
import { FLOOR_BREAKS, GREEN, RETAINED, SCEN_ROLE, STREET_ROLE, STREET_TYPE } from "@/lib/planSymbols";
import { agentKey, useAgentFile, useAgents, type AgentResult } from "@/lib/agentStore";
import { PLAN_LAND } from "@/lib/planLand";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const FLOOR_H = 3.2;
const wmX = (lon: number) => lon * 20037508.342789244 / 180, wmY = (lat: number) => Math.log(Math.tan((90 + lat) * Math.PI / 360)) * 6378137;   // градус → Web Mercator
const fill = (color: string, a = 0.6, outline = "rgba(255,255,255,.55)", w = 0.6) => ({ type: "simple-fill", color: hex(color, a), outline: { color: outline, width: w } });
const hex = (h: string, a: number) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255, a]; };
const extrude = (color: string, a = 1) => ({ type: "polygon-3d", symbolLayers: [{ type: "extrude", material: { color: hex(color, a) }, edges: { type: "solid", color: [20, 30, 45, 0.55], size: 0.6 } }] });
const BORDER = { project: "#296196", district: "#94a3b1", parcel: "#3b5a77", building: "#2a5071" };
/** Давхаргын самбарын мөрүүд: түлхүүр → газрын зургийн давхарга(ууд) */
const LAYER_DEFS: (LayerDef & { mode?: Mode })[] = [
  { k: "imesh", mode: "3d", label: "3D mesh — бодит зураглал (3D)", color: "#9fb6d8" },
  { k: "bmesh", mode: "3d", label: "Барилгын загвар (3D)", color: "#d8cfc0" },
  { k: "dsmimg", mode: "2d", label: "DSM өндрийн зураг (2D)", color: "#c2874a" },
  { k: "ortho", label: "Ортофото (2026, 3 см)", color: "#8a9aa8" }, { k: "units", label: "Квартал (шинжилгээний нэгж)", color: UTYPE.ger.color },
  { k: "buildings", label: "Барилга", color: BUILDING_COLORS["2d"].base }, { k: "gers", label: "Гэр", color: "#f1f5f9", shape: "dot" },
  { k: "parcels", label: "Нэгж талбар", color: BORDER.parcel },
  { k: "osm", label: "Суурь дата", detail: "Сургууль, цэцэрлэг, эрүүл мэндийн байгууллага, нийтийн тээврийн буудал, зам, ногоон байгууламж", color: "#60a5fa", shape: "dot" },
  { k: "scenGreen", label: "Төлөвлөсөн ногоон байгууламж", color: GREEN.park.color },
  { k: "hazard", label: "Үерийн зам, эгц налуу", color: "#38bdf8" }, { k: "boundary", label: "Төслийн хил", color: BORDER.project, shape: "line" }, { k: "khoroo", label: "Хорооны хил", color: BORDER.district, shape: "line" },
];
const OPACITY_OF: Record<string, string[]> = { imesh: ["imesh"], khoroo: ["khoroo"], ortho: ["ortho", "orthoHi"], units: ["units"], buildings: ["buildings", "scenBld"], gers: ["gers"], bmesh: ["bmesh", "scenMesh"], parcels: ["parcels"],
  osm: ["facilities", "roads", "roadBridges", "roadMarks", "green"], scenGreen: ["scenGreen", "scenTrees"], hazard: ["hazard", "flow"], boundary: ["boundary"] };
export const GREEN_COLORS = { park: "#267300", forest: "#267300", grass: "#267300", village_green: "#267300", cadastre: "#267300", playground: "#a6ad76" };
export const ROAD_COLORS = { main: "#686868", local: "#828282", bridge: "#cccccc" };
function surfaceRenderer(colors: Record<string, string>, fallback: string) {
  return { type: "unique-value", field: "kind", defaultSymbol: fill(fallback, 1, fallback, 0),
    uniqueValueInfos: Object.entries(colors).map(([value, color]) => ({
      value, symbol: fill(color, 1, color, .4),
    })) };
}
const BASEMAPS = ["topo-vector", "satellite", "hybrid", "streets-vector", "streets-navigation-vector", "osm", "gray-vector", "dark-gray-vector", "streets-night-vector", "terrain"];
const ROAD_DETAIL_SCALE = 3800;
const contextFade = (far: string) => [
  { scale: ROAD_DETAIL_SCALE, value: "grayscale(0%) brightness(1) opacity(100%)" },
  { scale: 12000, value: far },
];
/** 05 · 3D: үлдэх барилга — цайвар, ирмэггүй */
const ghost = { type: "polygon-3d", symbolLayers: [{ type: "extrude", material: { color: [255, 255, 255, .4] }, castShadows: false }] };
const flat = (color: string) => fill(color, .98, "rgba(31,60,87,.82)", .52);
const streetSymbol = (role: keyof typeof STREET_ROLE, width: number) =>
  ({ type: "simple-line", color: STREET_ROLE[role].color, width, cap: "round", join: "round" });
const planStreets = { type: "unique-value", field: "cls", uniqueValueInfos: [
  { value: "perimeter", symbol: streetSymbol("main", 4) },
  { value: "collector", symbol: streetSymbol("main", 3.5) },
  { value: "local", symbol: streetSymbol("local", 2.5) },
  { value: "inner", symbol: streetSymbol("local", 2.5) },
  { value: "link", symbol: streetSymbol("local", 2.5) },
  { value: "access", symbol: streetSymbol("local", 2.5) },
  { value: "existing", symbol: streetSymbol("existing", 1.6) },
] };
// Keep the hierarchy at every zoom without covering small lots at the project extent.
const streets2d = { ...planStreets, visualVariables: [{
  type: "size", valueExpression: "Decode($feature.cls, 'existing', 0.45, 'perimeter', 1, 'collector', 1, 0.72) * Constrain(18000 / $view.scale, 1.6, 6)",
  stops: [{ value: 0, size: 0 }, { value: 6, size: 6 }],
}] };
// «Гудамж» харагдац: одоогийн зам саарал, шинэ гудамж төрлөөрөө (гол, дотоод, холбоос, нэвтрэх) өнгөтэй.
const streetTypes = { type: "unique-value", field: "cls", uniqueValueInfos: Object.values(STREET_TYPE).flatMap(({ color, cls }) => cls.map(value => ({
  value, symbol: { type: "simple-line", color, width: value === "existing" ? 1.6 : value === "perimeter" || value === "collector" ? 3.8 : 2.8, cap: "round", join: "round" },
}))) };
// Гудамжид төвлөрсөн харагдац тул бүтэн талбайн масштабт ч шинэ гудамж тод үлдэнэ.
const streetTypes2d = { ...streetTypes, visualVariables: [{
  type: "size", valueExpression: "Decode($feature.cls, 'existing', 0.5, 'perimeter', 1.5, 'collector', 1.5, 1.15) * Constrain(18000 / $view.scale, 1.6, 6)",
  stops: [{ value: 0, size: 0 }, { value: 9, size: 9 }],
}] };
export const COMPARISON = { building: "#a3b4c2", home: "#5c94ce", street: "#56677a", green: "#79ae78" };
// Keep street widths legible at half the usual map width.
const comparisonStreets = {
  ...planStreets,
  uniqueValueInfos: planStreets.uniqueValueInfos.map(({value, symbol}) => ({ value, symbol: {
    ...symbol, color: value === "existing" ? [105, 113, 125, .72] : hex(COMPARISON.street, .94),
  } })),
  visualVariables: [{ type: "size", valueExpression: "$view.scale",
    stops: [{ value: 3500, size: 3.1 }, { value: 12500, size: 1.65 }, { value: 27000, size: .85 }] }],
};
const tree2d = { type: "simple", symbol: { type: "simple-marker", size: 3.4,
  color: [43, 131, 99, .68], outline: { color: [245, 255, 249, .8], width: .45 } } };
// Keep the white roofs legible against the topo layer without merging nearby roofs.
const BUILDING_EDGE = {
  type: "size", target: "outline", valueExpression: "$view.scale",
  stops: [{ value: 2500, size: .56 }, { value: 12000, size: .16 }],
};
/** Одоо байгаа барилга: 3D-д давхраар өргөнө, 2D-д хавтгай полигон */
const bldRenderer = (mode: Mode, style: BuildingStyle = "all", transparent = false) => {
  const palette = BUILDING_COLORS[mode];
  const sym = (group?: BuildingGroup) => {
    const active = group === style;
    const dim = style !== "all" && style !== "outline" && !active;
    const color = active ? palette.active : dim ? palette.dim : palette.base;
    if (mode === "3d") return extrude(color);
    if (style === "outline") return fill(color, .08, "rgba(225,237,244,.93)", 1.24);
    if (active) return fill(color, .99, "rgba(3,52,72,1)", 1.15);
    if (style === "all") {
      const rgba = hex(color, transparent ? .7 : 1);
      return { type: "simple-fill", color: rgba, outline: { color: hex(BORDER.building, .7), width: BUILDING_EDGE.stops[0].size } };
    }
    if (transparent) return fill(color, dim ? .12 : .23, "rgba(242,246,250,.55)", .55);
    return fill(color, dim ? .55 : .90, "rgba(22,35,44,.84)", .76);
  };
  const visualVariables = mode === "3d"
    ? [{ type: "size", valueExpression: `Max(1, $feature.floors) * ${FLOOR_H}`, valueUnit: "meters" }]
    : style === "all" ? [BUILDING_EDGE] : [];
  return { type: "unique-value", field: "ug", defaultSymbol: sym(), visualVariables,
    uniqueValueInfos: Object.entries(BLD_USE).map(([value, use]) => ({ value, symbol: sym(use.group) })) };
};
export const DEFAULT_LAYERS: Record<string, boolean> = { imesh: false, dsmimg: false, khoroo: true, bmesh: false, ortho: false, units: false, buildings: true, gers: true, parcels: true, osm: true, scenGreen: true, hazard: false, boundary: true };
export const isSansarView = () => new URLSearchParams(window.location.search).get("view") === "sansar";

// Одоогийн зам, ногоон байгууламжийг төлөвлөлт болон шинжилгээний зураг дээр давхарлахгүй.
export function osmDisplay(on: boolean, { section, metric, prepView, benefit, vacantMap }: ReturnType<typeof useApp>, before = false) {
  const benefitView = section === "prep" && prepView === "benefit";
  const facOnly = section === "current" && FAC[metric] ? metric :
    benefitView && (benefit === "kinder" || benefit === "school" || benefit === "bus" || benefit === "health") ? benefit : null;
  const showContext = on && !(benefitView && facOnly);
  return { green: showContext && !(benefitView && benefit === "green" && !before), roads: showContext && !(benefitView && benefit === "traffic"), facOnly };
}

export default function MapCanvas({ layers, setLayers, buildingStyle, compareSide, children }: {
  compareSide?: "before" | "after";
  layers: Record<string, boolean>; setLayers: (layers: Record<string, boolean>) => void;
  buildingStyle: BuildingStyle; children: (buildingsShown: boolean, mode: Mode, textured: boolean) => ReactNode;
}) {
  const el = useRef<HTMLDivElement>(null), wrap = useRef<HTMLDivElement>(null);
  const secondary = compareSide === "after";
  const split = useRef(!!compareSide);
  const mods = useRef<MapMods>({}), measuring = useRef(false), home = useRef<Any>(null);
  const [opacity, setOpacity] = useState<Record<string, number>>({});
  const [labels, setLabels] = useState(false);
  const [gerDuplicates, setGerDuplicates] = useState<number[]>([]);
  const gerCenters = useRef<{ x: number; y: number }[]>([]);
  const [houseSites, setHouseSites] = useState<HouseSite[] | null>(null);
  const [dsmImage, setDsmImage] = useState<ImageryLayer | null>(null);
  const R = useRef<{ view?: Any; map?: Any; initialLayers?: Any[]; surf?: Any; suitCanvas?: HTMLCanvasElement; symMode?: string; bm?: Record<string, Any>; treeR?: Any; views: Partial<Record<Mode, Any>>; makeScene?: (vp: Any) => Promise<Any>; L: Record<string, Any>; oid: Map<number, number>; hl?: Any; zhl?: Any; unitsView?: Any }>({ views: {}, L: {}, oid: new Map() });
  const [ready, setReady] = useState(false);
  const [hasPavement, setHasPavement] = useState(false);
  const [requestedMode, setMode] = useState<Mode>("2d");
  const [activeMode, setActiveMode] = useState<Mode>("2d");
  // MapView must never receive SceneView-only symbols, even during a switch.
  const mode = requestedMode === "2d" ? "2d" : activeMode;
  const [busy, setBusy] = useState(false);
  const [surfOn, setSurfOn] = useState(false);
  const [treesOn, setTreesOn] = useState(false); // модны 3D тэмдэг ачаалагдсан эсэх
  const [meshRings, setMeshRings] = useState<number[][][] | null>(null);   // mesh-ийн хамрах талбай = төслийн хил (EPSG:3857)
  const buildingLoad = useRef<ReturnType<typeof loadBuildingMeshes> | null>(null);
  const [bmOn, setBmOn] = useState(false);
  const [tick, setTick] = useState(0);      // view солигдсоны дараа сонголтын тодруулгыг сэргээнэ
  const app = useApp();
  const { data, section, metric, rows, visibleRows, selected, selectOnMap, focusRequest, setParcelCounts, scen, prepView, benefit } = app;
  const {screen, suitFilter, focus, setFocus, vacantMap, cleared, scenView, scenExisting, scenMask} = app;
  const air = useAir(), soil = useSoil();
  const soilOn = soil.on && section === "prep" && prepView === "benefit" && app.benefitPage === "soil";
  const soilHistory = soilOn && soil.period === "history";
  const airOn = air.on && section === "prep" && prepView === "benefit" && app.benefitPage === "air";
  const showWhiteBuildings = !airOn || air.whiteBuildings;
  const airCanvas = useRef<HTMLCanvasElement>(null);
  const windCanvas = useRef<HTMLCanvasElement>(null);
  const [windError, setWindError] = useState(false);
  const flow = useWindFlow();
  const wind = air.display === "calm" ? null : flow;
  const pollutionProbe = useRef<HTMLDivElement>(null);
  const pollutionDot = useRef<HTMLDivElement>(null);
  const relocView = section === "prep" && (prepView === "reloc" || prepView === "cost");
  const floodView = useFloodView(section);
  const [currentBy] = useCurrentBy();
  const [zoneSel] = useZoneSel();
  const zoneMode = useRef(false);
  // Үерийн симуляци үндсэн 2D газрын зураг дээр зурагдана
  useEffect(() => { if (floodView || compareSide) setMode("2d"); }, [floodView, compareSide]);
  const suitView = (section === "suit" && !floodView) || (section === "prep" && prepView === "site");
  const inspectAssets = useRef(false);
  useEffect(() => { inspectAssets.current = relocView || suitView; }, [relocView, suitView]);
  const activeSuit = suitView ? suitFilter : null;
  const matchBuildings = activeSuit?.kind === "b" || activeSuit?.kind === "house";
  const filtering = visibleRows !== rows;
  const blockWhere = filtering ? (visibleRows.length ? `blk IN (${visibleRows.map((r) => r.blk).join(",")})` : "1=0") : "";
  const ben = useBenefit();
  const benefitLayer = useBenefitMap(ben, benefit, compareSide);
  const overviewPair = !!compareSide && app.benefitPage === "overview";
  const plannedOverview = overviewPair && secondary;
  const before = benefitLayer?.period === "before";
  const traf = useTraffic();
  const vehicles = useRef<HTMLCanvasElement>(null);
  const trafOn = section === "prep" && prepView === "benefit" && benefit === "traffic";
  const trafficCase = compareSide === "before" ? "now" : secondary ? "plan" : traf.view;
  const currentTraffic = trafOn && trafficCase === "now";
  const planRoads = trafOn && trafficCase === "plan";
  // The right side of a historical comparison is 2026, before redevelopment.
  const showProposal = planRoads || (!soilHistory && (airOn || soilOn
    ? (compareSide ?? (airOn ? air.when : soil.when)) === "after" : benefitLayer?.period === "after"));
  const { green: osmGreen, roads: contextRoads, facOnly } = osmDisplay(layers.osm, app, before);
  const osmRoads = currentTraffic || contextRoads || airOn || soilOn;
  const facilityType = app.pubOnly && benefitLayer && (facOnly === "school" || facOnly === "health")
    ? " AND sub = '" + (facOnly === "school" ? "төрийн" : "өрхийн") + "'" : "";
  const facilityFilter = overviewPair ? "inside = 1 AND ftype IN ('school','kinder')" : facOnly ? "ftype = '" + facOnly + "'" + facilityType : "";
  // Зэрэгцүүлэхэд баруун зурагт сонгосон төлөвлөлтийн барилга, гудамж, ногоон бүдэг өнгөөр харагдана.
  const pairPlan = !!compareSide && (airOn || soilOn || trafOn || overviewPair) && !soilHistory;
  const planSide = pairPlan && secondary;
  const showPlannedGreen = section === "scenario" || plannedOverview || (!!benefitLayer && benefit === "green" && !before);
  const floodImage = useFloodMap();
  const floodSelection = floodView ? selected : null;
  const probe = useRef<HTMLDivElement>(null);
  const suitImg = useSuitImage();
  const siteMean = suitImg?.siteMean;
  // Нэгтгэсэн mesh-д хэсгийн дугаар байхгүй тул шүүлтүүртэй үед хэсэгтэй холбогдсон дүрслэлийг ашиглана.
  const highlightGers = buildingStyle === "ger";
  const highlightStructures = section === "overview" && buildingStyle !== "all" && buildingStyle !== "outline";
  const allowMesh = mode === "3d" && section !== "scenario" && !filtering && !highlightStructures && !relocView && !suitView && !floodView && !soilHistory && !airOn;
  const showMesh = allowMesh && layers.imesh;
  const showBuildings3d = allowMesh && layers.bmesh;
  const imUse = showMesh && meshRings !== null;
  const scOn = section === "scenario";
  const agent = useAgents();
  const result = useAgentFile<AgentResult>(scOn && agent.open ? `${agentKey(scen)}/${agent.domain}.json` : null);
  const overlay = scOn && agent.open && Object.keys(result?.layers ?? {}).some(k => !agent.hidden.includes(k));
  const showDsm = mode === "2d" && layers.dsmimg;
  const im = surfOn && imUse;
  const real = im || (surfOn && showBuildings3d && bmOn);
  // 05: зурмал ерөнхий төлөвлөгөө — 2D-д бүтэн зураг, 3D-д газар нь + барилгын загвар. Үлдэх барилга бүдэг.
  const scene3d = scOn && mode === "3d";
  const textured = scene3d && surfOn;
  const sheet = scOn && mode === "2d" && scenView === "plan";
  // Талбай сонгох хүснэгтийн шүүлт идэвхтэй үед л сонгосон объектын давхаргыг түр харуулна.
  const showBuildings = (layers.buildings || (section === "prep" && matchBuildings)) && !real;
  const modelHouses = airOn && mode === "3d" && showBuildings;
  const outlets = useMemo(() => modelHouses ? houseOutlets(houseSites ?? [],
    filtering ? new Set(visibleRows.map(row => row.blk)) : null, showProposal ? new Set(PLAN_LAND.sites[scen.site].gone.b) : undefined) : undefined,
    [modelHouses, houseSites, filtering, visibleRows, showProposal, scen.site]);
  const buildingLegend = showBuildings && !airOn && !soilOn && !floodView && section !== "scenario" && !relocView && !suitView;
  const neutral = section === "overview" && buildingLegend;
  const currentMap = section === "current" && !floodView;
  const lightMap = (currentMap || overviewPair || currentTraffic || airOn || soilOn) && mode === "2d" && !layers.ortho && !showDsm;

  // ── нэг удаа: view + давхарга ──
  useEffect(() => {
    if (!data || !el.current) return;
    let dead = false;
    (async () => {
      const baseP = loadBaseLayers();      // барилга, гэр, нэгж талбар — серверээс (ар талд, модулиудтай зэрэг)
      const [ArcGISMap, MapView, GeoJSONLayer, WebTileLayer, TileInfo, Basemap, Extent, BasemapGallery, LocalBasemapsSource, Measurement, GraphicsLayer] = (await Promise.all([
        import("@arcgis/core/Map"), import("@arcgis/core/views/MapView"), import("@arcgis/core/layers/GeoJSONLayer"), import("@arcgis/core/layers/WebTileLayer"),
        import("@arcgis/core/layers/support/TileInfo"), import("@arcgis/core/Basemap"), import("@arcgis/core/geometry/Extent"),
        import("@arcgis/core/widgets/BasemapGallery"), import("@arcgis/core/widgets/BasemapGallery/support/LocalBasemapsSource"), import("@arcgis/core/widgets/Measurement"), import("@arcgis/core/layers/GraphicsLayer"),
      ])).map((m) => m.default) as Any[];
      const { watch } = await import("@arcgis/core/core/reactiveUtils");
      const [IntegratedMeshLayer, MapImageLayer, SceneModifications, SceneModification, MediaLayer, ImageElement, ExtentGeoref] = (await Promise.all([
        import("@arcgis/core/layers/IntegratedMeshLayer"), import("@arcgis/core/layers/MapImageLayer"),
        import("@arcgis/core/layers/support/SceneModifications"), import("@arcgis/core/layers/support/SceneModification"),
          import("@arcgis/core/layers/MediaLayer"), import("@arcgis/core/layers/support/ImageElement"), import("@arcgis/core/layers/support/ExtentAndRotationGeoreference"),
      ])).map((m) => m.default) as Any[];
      const Graphic = (await import("@arcgis/core/Graphic")).default;
      const svc: Partial<BaseUrls> = (await baseP) ?? {};
      if (dead) return;
      (window as Any).__baseSrc = svc.buildings ? "service" : "local";
      const [x0, y0, x1, y1] = data.meta.extent;
      home.current = new Extent({ xmin: x0, ymin: y0, xmax: x1, ymax: y1, spatialReference: { wkid: 4326 } }).expand(1.12);
      const gj = (id: string, url: string, o: Any = {}) => new GeoJSONLayer({ id, visible: false, url: (svc as Record<string, string>)[url] ?? `/data/${url}.geojson`, outFields: ["*"], popupEnabled: false, elevationInfo: { mode: "on-the-ground" }, ...o });
      const L = R.current.L;
      // хавтан z7–19-д л бий → доод түвшнийг LOD-оос хасна (эс бөгөөс SceneView байхгүй хавтан асууж 404 алдаа гаргана)
      const orthoTiles = TileInfo.create({ numLODs: 20 }); orthoTiles.lods = orthoTiles.lods.filter((l: Any) => l.level >= 7);
      L.ortho = new WebTileLayer({ id: "ortho", visible: false, urlTemplate: `${location.origin}/tiles/{level}/{col}/{row}.webp`, tileInfo: orthoTiles,
        // хүрээ нь давхаргын координатын системд (Web Mercator) байх ёстой — градусаар өгвөл MapView хавтан огт асуухгүй
        fullExtent: new Extent({ xmin: wmX(x0), ymin: wmY(y0), xmax: wmX(x1), ymax: wmY(y1), spatialReference: { wkid: 3857 } }) });
      // Ерөнхий төлөвлөгөөний зураг (planning/master_art.py): p — модтой, барилгатай; g — зөвхөн газар
      const masterTiles = TileInfo.create({ numLODs: 20 }); masterTiles.lods = masterTiles.lods.filter((l: Any) => l.level >= 14);
      for (const id of PLAN_IDS) for (const kind of ["p", "g"]) L[`master_${kind}_${id}`] = new WebTileLayer({ id: `master_${kind}_${id}`, visible: false,
        urlTemplate: `${location.origin}/master/${id}/${kind}/{level}/{col}/{row}.webp?v=${master.v}`, tileInfo: masterTiles,
        fullExtent: new Extent({ xmin: wmX(x0), ymin: wmY(y0), xmax: wmX(x1), ymax: wmY(y1), spatialReference: { wkid: 3857 } }) });
      // ── нийтэлсэн үйлчилгээ: бодит 3D mesh, 3 см ортофото (ойртоход), хорооны хил ──
      L.imesh = new IntegratedMeshLayer({ id: "imesh", url: SVC.mesh, visible: false });
      L.orthoHi = new MapImageLayer({ id: "orthoHi", url: SVC.ortho, imageFormat: "png32", minScale: 1300, visible: false });   // хавтан z19 (~0.2 м) бүдгэрэх зайнаас дотогш
      // Request the district outlines once instead of fetching them again for every view tile.
      const districtQuery = new URLSearchParams({ where: "1=1", outFields: "name", returnGeometry: "true", outSR: "4326", f: "geojson" });
      L.khoroo = new GeoJSONLayer({ id: "khoroo", visible: false, url: `${SVC.base}/1/query?${districtQuery}`, outFields: ["name"], popupEnabled: false, elevationInfo: { mode: "on-the-ground" },
        renderer: { type: "simple", symbol: { type: "simple-fill", color: [0, 0, 0, 0], outline: { color: hex(BORDER.district, .85), width: 1.05, style: "dash" } } } });
      mods.current.scene = { SceneModifications, SceneModification };
      // тохиромжийн үнэлгээний raster (lib/suit) — «Тохиромж» хэсэгт л харагдана
      L.suit = new MediaLayer({ id: "suit", source: [], opacity: 0.82, visible: false });
      L.inundation = new MediaLayer({ id: "inundation", source: [], opacity: 0.91, visible: false });
      L.air = new MediaLayer({ id: "air", source: [], visible: false });
      L.soil = new MediaLayer({ id: "soil", source: [], visible: false });
      L.soilSources = new GraphicsLayer({ id: "soilSources", visible: false });
      mods.current.media = { ImageElement, ExtentGeoref, Extent };
      L.units = gj("units", "units", { renderer: { type: "simple", symbol: fill("#64748b", 0.3) } });
      L.parcels = gj("parcels", "parcels", { visible: false });
      // 2040 ерөнхий төлөвлөгөөний бүс — одоогийн байдлыг бүсээр үнэлсэн оноо (analysis/22_zones2040.py)
      L.zones = new GeoJSONLayer({ id: "zones", visible: false, url: ZONES_URL, outFields: ["*"], popupEnabled: false, elevationInfo: { mode: "on-the-ground" },
        renderer: { type: "class-breaks", field: "score", defaultSymbol: fill(NO_DATA, .3),
          classBreakInfos: SCORE_LEVELS.map((l) => ({ minValue: l.min, maxValue: l.max - 0.001, symbol: fill(l.color, .72, "rgba(30,41,59,.85)", .9) })) },
        labelingInfo: [{ labelExpressionInfo: { expression: "Split($feature.code, '-')[1] + ' · ' + Text($feature.score)" }, minScale: 20000,
          symbol: { type: "text", color: "#1e293b", haloColor: "rgba(255,255,255,.9)", haloSize: 1.2, font: { size: 10, weight: "bold" } } }] });
      // чөлөөлсөн газрын хувилбар (A: сул + боломжтой, B: + нягтлах) — 20_cleared.py
      L.cleared = new GeoJSONLayer({ id: "cleared", visible: false, url: "/data/cleared.geojson", outFields: ["key", "kind", "name", "area_ha"], popupEnabled: false, elevationInfo: { mode: "on-the-ground" },
        renderer: { type: "unique-value", field: "kind", uniqueValueInfos: [
          { value: "free", symbol: fill(CLEARANCE.baseColor, .62, "#0f766e", 1.1) },
          { value: "review", symbol: fill(CLEARANCE.reviewColor, .82, "#986411", .8) },
        ] } });
      L.clearedHatch = new GeoJSONLayer({ id: "clearedHatch", visible: false, url: "/data/cleared.geojson", outFields: ["key", "kind"], popupEnabled: false, elevationInfo: { mode: "on-the-ground" },
        renderer: { type: "simple", symbol: { type: "simple-fill", color: [255, 255, 255, 0.92], style: "solid", outline: { color: [0, 0, 0, 0], width: 0 } } } });   // чөлөөлөхгүй газар — цагаан
      // n_parcel нь нүүлгэх талбаруудыг тоолдог. Тоймд бүх талбарыг хэсгээр нь тоолно.
      if (!secondary) L.parcels.queryFeatures({ where: "1=1", outFields: ["blk", "status"], returnGeometry: false })
        .then(({ features }: { features: Any[] }) => {
          if (dead) return;
          const counts = new Map<number, { count: number; valid: number }>();
          for (const { attributes: a } of features) {
            const item = counts.get(a.blk) ?? { count: 0, valid: 0 };
            item.count++;
            if (a.status === "Хүчинтэй") item.valid++;
            counts.set(a.blk, item);
          }
          setParcelCounts(counts);
        }).catch((e: unknown) => console.warn("[parcels]", e));
      L.green = gj("green", "green", { renderer: surfaceRenderer(GREEN_COLORS, GREEN_COLORS.park) });
      const { roadLayer } = await import("@/lib/ubhub-roads");
      if (dead) return;
      L.roads = roadLayer("roads", 1, 0, () => { if (!dead) setHasPavement(true); });
      L.roadBridges = roadLayer("roadBridges", 2);
      L.roadMarks = roadLayer("roadMarks", 0, ROAD_DETAIL_SCALE);
      // Neighbouring roofs only provide context. Keep them out of project
      // feature queries, hit testing, analysis and building totals.
      L.roadContext = gj("roadContext", "road_context", { minScale: 4800 });
      L.hazard = gj("hazard", "hazard", { visible: false, renderer: { type: "unique-value", field: "kind", uniqueValueInfos: [
        { value: "flood", symbol: fill("#38bdf8", 0.45, "#38bdf8", 1) }, { value: "steep", symbol: fill("#ef4444", 0.32, "#ef4444", 0.8) }] } });
      L.flow = gj("flow", "flow", { visible: false, renderer: { type: "unique-value", field: "cls", uniqueValueInfos: [1, 2, 3].map((c) => ({ value: c, symbol: { type: "simple-line", color: [37, 99, 235, 0.95], width: c * 1.4 } })) } });
      L.buildings = gj("buildings", "buildings", { renderer: bldRenderer("2d") });
      L.stoveHouses = gj("stoveHouses", "stove_houses", { renderer: stoveHouseRenderer() });
      // Холоос нэг пикселээс жижиг гэрийг тусад нь зурахгүй.
      L.gers = gj("gers", "gers", { renderer: gerRenderer("2d", home.current.center.latitude), minScale: 20000 });
      // Давхардсан координатыг зөвхөн дүрслэлээс хасна. Өрхийн тоо өөрчлөгдөхгүй.
      const dedupeGers = L.gers.queryFeatures({ where: "1=1", outFields: ["gid"], returnGeometry: true, outSpatialReference: { wkid: 3857 } })
        .then(({ features }: { features: Any[] }) => {
          if (dead) return;
          const points = new Set<string>(), duplicates: number[] = [];
          gerCenters.current = [];
          for (const f of features) {
            const { x, y } = f.geometry;
            const key = `${x},${y}`;
            if (points.has(key)) duplicates.push(f.attributes.gid);
            else {
              points.add(key);
              gerCenters.current.push({ x, y });
            }
          }
          setGerDuplicates(duplicates);
        }).catch((e: unknown) => console.warn("[gers]", e));
      L.scenGreen = gj("scenGreen", "plans", { visible: false, renderer: { type: "unique-value", field: "role", defaultSymbol: fill("#93cd7b", 0.9, "rgba(255,255,255,.4)", 0.4),
        uniqueValueInfos: Object.entries(GREEN).map(([k, role]) => ({ value: k, symbol: fill(role.color, .95, "rgba(255,255,255,.65)", .3) })) } });
      L.scenLot = gj("scenLot", "plans", { visible: false, renderer: { type: "simple", symbol: fill("#d9d4c8", 0.55, "rgba(30,40,55,.8)", 0.7) } });
      L.scenStreet = gj("scenStreet", "plan_streets", { visible: false, renderer: planStreets });
      L.scenBld = gj("scenBld", "plans", { visible: false });
      // ── бодит горимын хувилбар: цэвэрлэсэн бүсийн суурь, бодит өргөнтэй зам, мод, фасадтай барилга ──
      L.scenGround = gj("scenGround", "scen_ground", { visible: false, renderer: { type: "simple", symbol: fill("#b7ae9c", 1, "rgba(0,0,0,0)", 0) } });
      L.scenRoad = gj("scenRoad", "plan_roads", { visible: false, renderer: { type: "unique-value", field: "kind", uniqueValueInfos: [
        { value: "road", symbol: fill("#4b4f55", 1, "rgba(230,230,230,.55)", 0.5) }, { value: "shared", symbol: fill("#a59f93", 1, "rgba(0,0,0,0)", 0) }, { value: "walk", symbol: fill("#c9c3b6", 1, "rgba(0,0,0,0)", 0) }] } });
      L.scenTrees = gj("scenTrees", "plan_trees", { visible: false, renderer: tree2d });
      L.scenProps = gj("scenProps", "plan_props", { visible: false, renderer: tree2d });      // гэр асар, машин, гэрэлтүүлэг: зөвхөн 3D
      L.scenMesh = new GraphicsLayer({ id: "scenMesh", elevationInfo: { mode: "absolute-height" }, visible: false });
      // үр өгөөж: шинэ сургууль, цэцэрлэгийн байршил ба хүртээмжийн тойрог
      L.fx = new GraphicsLayer({ id: "fx", elevationInfo: { mode: "on-the-ground" } });
      // замын хөдөлгөөний симуляци: гудамжны дундаж хурд + хөдөлж буй машин
      L.trafRoads = new GraphicsLayer({ id: "trafRoads", elevationInfo: { mode: "on-the-ground" }, visible: false });
      L.trafCars = new GraphicsLayer({ id: "trafCars", elevationInfo: { mode: "on-the-ground" }, visible: false });
      mods.current.Graphic = Graphic;
      L.bmesh = new GraphicsLayer({ id: "bmesh", elevationInfo: { mode: "absolute-height" }, visible: false });
      L.boundary = gj("boundary", "boundary", { renderer: { type: "simple", symbol: fill(BORDER.project, 0, BORDER.project, 1.9) } });
      L.facilities = gj("facilities", "facilities", { elevationInfo: { mode: "relative-to-scene" },
        renderer: facRenderer("2d", "project"), orderBy: [{ field: "inside", order: "ascending" }] });
      // Esri-ийн суурь зургийн цомог — API түлхүүр шаарддаггүй суурь зургууд; хоёр view нэг жагсаалтыг хуваалцана
      const basemaps = BASEMAPS.map((id) => Basemap.fromId(id)).filter(Boolean);
      mods.current = { ...mods.current, BasemapGallery, LocalBasemapsSource, Measurement, watch, basemaps };
      const map = new ArcGISMap({ basemap: basemaps[0] });
      R.current.initialLayers = [L.suit, L.units, L.zones, L.green, L.soil, L.roads, L.roadBridges, L.roadMarks, L.roadContext, L.clearedHatch, L.cleared, L.parcels, L.hazard, ...PLAN_IDS.flatMap((id) => [L[`master_g_${id}`], L[`master_p_${id}`]]), L.scenGround, L.scenLot, L.scenGreen, L.scenRoad, L.scenStreet, L.flow, L.buildings, L.bmesh, L.scenBld, L.scenMesh, L.scenTrees, L.scenProps, L.gers, L.inundation, ...(SVC_ON ? [L.air, L.soilSources, L.khoroo] : []), L.boundary, L.trafRoads, L.trafCars, L.fx, L.facilities];
      R.current.map = map;
      const base = { map, popupEnabled: false, ui: { components: ["attribution"] } };
      const configure = (v: Any) => {
        v.theme = { accentColor: [79, 140, 255, 1] };
        v.on("click", async (e: Any) => {
          if (measuring.current) return;      // хэмжилтийн үед хэсэг сонгохгүй
          if (map.findLayerById("districts")) return;      // бүсчилсэн зургийн товшилтыг DistrictLayers өөрөө хариуцна
          const overlayGroup = map.findLayerById("agents");
          if (overlayGroup) {
            const picked = await v.hitTest(e, { include: overlayGroup.layers.toArray() });
            if (dead || v !== R.current.view || picked.results.some((r: Any) => r.graphic?.attributes?.k)) return;
          }
          if (zoneMode.current) {      // 2040 бүсээр харж байхад бүс сонгоно → самбарт дэлгэрэнгүй
            const zh = await v.hitTest(e, { include: [L.zones] });
            if (dead || v !== R.current.view) return;
            const zg = zh.results.map((r: Any) => r.graphic).find((g: Any) => g?.attributes?.zid != null);
            setZoneSel(zg ? { zid: Number(zg.attributes.zid), from: "map" } : null);
            return;
          }
          const hit = await v.hitTest(e, { include: [L.units, L.buildings, L.stoveHouses, L.gers, L.parcels, L.scenBld, L.scenLot, L.scenGreen] });
          if (dead || v !== R.current.view) return;
          const features = hit.results.map((r: Any) => r.graphic).filter((g: Any) => g?.attributes?.blk != null);
          const g = features.find((x: Any) => x.layer === L.gers || x.layer === L.buildings || x.layer === L.stoveHouses)
            ?? features.find((x: Any) => x.layer === L.parcels) ?? features[0];
          const k = g?.layer === L.gers ? "g" : g?.layer === L.buildings || g?.layer === L.stoveHouses ? "b" : g?.layer === L.parcels ? "p" : null;
          setFocus(k ? {k, id: Number(g.attributes[k+"id"])} : null);
          selectOnMap(g ? Number(g.attributes.blk) : null, !!k && inspectAssets.current);
        });
        return v;
      };
      const start = isSansarView() ? { center: [106.94127, 47.92704], scale: 2360 } : { extent: home.current };
      split.current = !!wrap.current?.closest(".mapCompare");
      const view = configure(new MapView({ ...base, container: el.current, ...start,
        spatialReference: { wkid: 3857 }, constraints: { snapToZoom: false }, background: { color: [5, 7, 13, 1] } }));
      R.current.view = view; R.current.views = { "2d": view };
      // SceneView болон 3D загваруудыг анх 3D рүү шилжихэд л ачаална.
      R.current.makeScene = async (vp) => {
        map.ground = "world-elevation";
        const SceneView = (await import("@arcgis/core/views/SceneView")).default;
        if (dead) return;
        { const sy = treeSymbols(); R.current.treeR = { type: "unique-value", field: "sp", defaultSymbol: sy.dec, uniqueValueInfos: Object.entries(sy).map(([k, symbol]) => ({ value: k, symbol })),
          visualVariables: [{ type: "size", field: "h", axis: "height", valueUnit: "meters" }, { type: "size", axis: "width-and-depth", valueExpression: "$feature.h * Decode($feature.sp, 'dec', .78, 'pop', .36, .46)", valueUnit: "meters" }, { type: "rotation", field: "rot" }] }; setTreesOn(true); }
        return configure(new SceneView({ ...base, viewpoint: vp, qualityProfile: "high",
          environment: { atmosphereEnabled: true, atmosphere: { quality: "high" }, starsEnabled: false,
            lighting: { type: "sun", date: new Date("2026-04-23T03:00:00Z"), directShadowsEnabled: true, ambientOcclusionEnabled: true, cameraTrackingEnabled: false } } } as Any));
      };
      if (process.env.NODE_ENV !== "production") (window as Any)[secondary ? "__comparisonView" : "__view"] = view;
      if (!secondary) setMainView(view);
      await Promise.all([view.when(), L.units.load(), dedupeGers]);
      if (dead) return;
      const fs = await L.units.queryFeatures({ where: "1=1", outFields: ["blk", L.units.objectIdField], returnGeometry: false });
      if (dead) return;
      for (const f of fs.features) R.current.oid.set(f.attributes.blk, f.attributes[L.units.objectIdField]);
      setReady(true);

    })().catch((e) => { if (!dead) console.error("[map]", e); });
    return () => {
      dead = true;
      if (!secondary) setMainView(null);
      else if (process.env.NODE_ENV !== "production") delete (window as Any).__comparisonView;
      for (const v of Object.values(R.current.views)) { try { v?.destroy(); } catch {} }
      R.current = { views: {}, L: {}, oid: new Map() };
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, secondary]);

  // Харьцуулахад үндсэн зургийн өргөн хагас болно. Харагдаж байсан
  // талбайг хадгалаад буцахад томруулалтыг нь буцаан тохируулна.
  useEffect(() => {
    const v = R.current.view;
    if (!ready || busy || secondary || v?.type !== "2d" || split.current === !!compareSide) return;
    split.current = !!compareSide;
    v.scale *= compareSide ? 2 : 0.5;
  }, [ready, busy, secondary, compareSide, tick]);

  useEffect(() => {
    if (!secondary || !ready) return;
    const other = R.current.view as MapView;
    let unlink: (() => void) | undefined;
    let generation = 0;
    const off = onMainView(primary => {
      unlink?.();
      const id = ++generation;
      if (!primary) return;
      const main = primary as MapView;
      void Promise.all([main.when(), import("@arcgis/core/core/reactiveUtils")]).then(([, { watch }]) => {
        if (id !== generation || main.destroyed || other.destroyed) return;
        const views = syncViews(main, other, watch);
        // Баруун зургийн хэрэгслийг нуусан тул суурь зургийг зүүн талынхаас дагуулна.
        const base = watch(() => main.map?.basemap, b => {
          if (b && other.map && other.map.basemap?.id !== b.id) other.map.basemap = mods.current.basemaps?.find(x => x.id === b.id) ?? b.clone();
        }, { initial: true });
        unlink = () => { views(); base.remove(); };
      }).catch(e => { if (id === generation) console.warn("[compare]", e); });
    });
    return () => { generation++; off(); unlink?.(); };
  }, [ready, secondary]);

  // ── хэсгийн будалт + давхаргын ил байдал ──
  useEffect(() => {
    const L = R.current.L; if (!ready) return;
    const sc = section === "scenario";
    const overview = section === "overview" && !showDsm && !layers.ortho && !real;
    const color = (r: (typeof rows)[number]): [string, number, string?, number?] => {
      if (overviewPair) return ["#a2b8ca", .13, filtering ? "#7cb4ff" : "transparent", filtering ? 1 : 0];
      if (sc) return filtering ? [NO_DATA, .08, "#7cb4ff", 1] : [NO_DATA, .001, "transparent", 0];
      if (floodView) return r.blk === floodSelection
        ? ["#536678", .001, "#b9581f", 1.9]
        : ["#536678", .025, "rgba(67,91,115,.42)", .5];
      if (section === "suit") return [NO_DATA, 0.01];      // raster харагдахын тулд хэсгийг зөвхөн хүрээгээр
      if (section === "overview") {
        if (overview) return [UTYPE[r.utype]?.color ?? NO_DATA, r.utype === "vacant" ? .57 : .52, "rgba(255,255,255,.75)", .58];
        const alpha = showDsm ? .08 : layers.ortho && !real ? .34 : .5;
        return [UTYPE[r.utype]?.color ?? NO_DATA, alpha];
      }
      if (section === "prep" && prepView === "site" && cleared) return [NO_DATA, 0, "rgba(51,65,85,.55)", 0.6];   // чөлөөлсөн газрын горимд хэсгийг нимгэн хүрээгээр
      if (section === "prep" && prepView === "site") return siteMean?.has(r.blk) ? ["#f8fafc", 0.01, "rgba(248,250,252,.9)", 1.6] : ["#334155", 0.1];   // тохиромжийн raster дээр хэсгийг хүрээгээр
      if (section === "prep" && prepView === "benefit") {
        const c = benefitLayer?.colors.get(r.blk);
        // утааны симуляцийн үед хэсгийн өнгийг бүдгэрүүлж, концентрацийн зургийг тод харуулна
        return !c ? ["#334155", 0.06] : [c, benefit === "green" && benefitLayer?.period === "change" ? 0.5 : 0.8];
      }
      if (section === "prep") return [NO_DATA, 0.035, "rgba(255,255,255,.24)", 0.35];
      const s = metricScore(r, metric, vacantMap);
      if (currentMap) return [currentGrade(s).color, s == null ? .92 : .96, "rgba(255,255,255,.76)", .48];
      return [scoreColor(s), s == null ? .25 : .66];
    };
    // газрын зурагт тоогоор: талбай сонголт — тохиромжийн оноо; үр өгөөж — хэсгийн утга
    const lab: Record<string, string> = {};
    if (section === "prep" && prepView === "site" && !cleared) for (const r of rows) { const score = siteMean?.get(r.blk); if (score != null) lab[r.blk] = String(Math.round(score)); }
    else if (benefitLayer && !overviewPair) Object.assign(lab, benefitLayer.labels);
    const hasLab = Object.keys(lab).length > 0;
    // онооны зураг: нэгж талбарыг хэсгийнхээ өнгөөр тод, хэсгийн талбаргүй хэсгийг (гудамж, сул зай) бүдэг
    const zoneView = section === "current" && currentBy === "zone";   // одоогийн байдал · 2040 бүсээр
    zoneMode.current = zoneView;
    L.zones.visible = zoneView;
    const paintLots = layers.parcels && !zoneView && !floodView && !sc && (section === "overview" || section === "current" || section === "assume");
    L.units.renderer = { type: "unique-value", field: "blk", defaultSymbol: fill(NO_DATA, 0.2),
      uniqueValueInfos: rows.map((r) => {
        const [c, a, o, w] = color(r);
        const alpha = a * (real && !o ? .62 : 1) * (paintLots && !overview ? .22 : 1);
        return { value: r.blk, symbol: fill(c, alpha, o ?? "rgba(255,255,255,.45)", w ?? .5) };
      }) };
    L.units.visible = (layers.units || (sc && labels)) && !zoneView && !(airOn && benefit === "stove") && !(soilOn && benefit === "latrine");   // агаарын симуляцид хэсгийн будалт, дугаар нуугдана
    const field = "clr";   // нүүлгэлтийн өнгө — давхраар
    const showCleared = section === "prep" && prepView === "site" && !!cleared;
    L.parcels.visible = layers.parcels && !zoneView;   // бүсээр харахад нэгж талбар нуугдана
    L.cleared.visible = showCleared;
    // Хувилбар: «Чөлөөлөхгүй газрыг саарлаар» — сонгосон талбайн гадна талыг далдална
    const scenMasked = section === "scenario" && scenMask;
    L.clearedHatch.visible = showCleared || scenMasked;
    if (scenMasked) L.clearedHatch.definitionExpression = `key = '${scen.site}' AND kind = 'mask'`;
    else if (cleared) {
      const base = "key = 'A' AND kind = 'free'";
      L.cleared.definitionExpression = cleared === "B" ? `(${base}) OR (key = 'B' AND kind = 'review')` : base;
      L.clearedHatch.definitionExpression = `key = '${cleared}' AND kind = 'mask'`;
    }
    L.parcels.renderer = relocView ? { type:"unique-value", field,
      uniqueValueInfos: STATES.map(({c}, i)=>({ value:String(i), symbol:fill(c,.49,"rgba(255,255,255,.7)",.6) })) }
      : paintLots ? { type: "unique-value", field: "blk", defaultSymbol: fill("#3f4650", 0, "rgba(63,70,80,.9)", .8),
          uniqueValueInfos: rows.map((r) => {
            const [c, a, outline, width] = color(r);
            const symbol = currentMap ? fill(c, a, outline, width)
              : overview ? fill(c, .76, "rgba(59,90,119,.6)", .48) : fill(c, Math.min(.88, a * 1.35), "rgba(63,70,80,.75)", .6);
            return { value: r.blk, symbol };
          }) }
      : { type:"simple", symbol:fill("#3f4650",0,"rgba(63,70,80,.9)",.8) };
    L.scenGreen.visible = !sc && !planSide && layers.scenGreen && showPlannedGreen;
    L.scenLot.visible = !planSide && (planRoads || (plannedOverview && layers.buildings));
    for (const id of PLAN_IDS) {
      L[`master_p_${id}`].visible = (sheet || (planSide && mode === "2d")) && id === scen.id;   // үр өгөөжийн баруун зурагт «Хувилбар»-ын зураг
      L[`master_g_${id}`].visible = sc && !sheet && id === scen.id;
    }
    L.scenStreet.visible = overviewPair && layers.osm && !real && !planSide;
    L.scenGround.visible = false;
    L.scenRoad.visible = false;
    // Модны цэгт хэсгийн дугаар байхгүй тул шүүлттэй үед харуулахгүй.
    L.scenTrees.minScale = mode === "2d" ? 5200 : 0;
    L.scenTrees.visible = scene3d && surfOn && treesOn && layers.scenGreen; L.scenProps.visible = textured;
    if (scene3d && L.scenProps.renderer.type !== "unique-value") L.scenProps.renderer = propRenderer();
    else if (!scene3d && L.scenProps.renderer.type !== "simple") L.scenProps.renderer = tree2d;
    if (scene3d && R.current.treeR && L.scenTrees.renderer.type !== "unique-value") L.scenTrees.renderer = R.current.treeR;
    else if (!scene3d && L.scenTrees.renderer.type !== "simple") L.scenTrees.renderer = tree2d;
    L.scenMesh.visible = textured;
    L.scenBld.visible = sc ? !textured : !real && !planSide && showWhiteBuildings && (planRoads || (showProposal && layers.buildings));
    L.scenLot.renderer = { type: "simple", symbol: plannedOverview ? fill("#f0f3f5", .8, "transparent", 0)
      : real ? fill("#cbc4b6", 1, "rgba(60,60,60,.25)", 0.4) : fill("#fcfbf6", .87, "rgba(81,102,123,.5)", .46) };
    const sym = mode === "3d" ? extrude : flat;
    const pollution = airOn || soilOn;
    L.bmesh.visible = real && !im;
    L.imesh.visible = im;
    for (const [g, gr] of Object.entries(R.current.bm ?? {})) gr.visible = !(sc && (+g === 1 || (+g === 2 && scen.site === "B")));      // "1" = A-д, "2" = зөвхөн B-д чөлөөлөх барилга
    const buildingSymbols = pollution ? {
      type: "simple", symbol: mode === "3d" ? extrude("#fafaf9") : fill("#fafaf9", .97, "rgba(82,103,120,.76)", .5),
    } : {
      type: "unique-value", field: "role", defaultSymbol: sym(SCEN_ROLE.res.color),
      uniqueValueInfos: Object.entries(SCEN_ROLE).map(([k, v]) => ({ value: k, symbol: plannedOverview
        ? fill(k === "res" ? COMPARISON.home : v.color, .99, "rgba(32,63,93,.72)", .38) : sym(v.color) })),
    };
    L.scenBld.renderer = { ...buildingSymbols,
      ...(mode === "3d" ? { visualVariables: [{ type: "size", valueExpression: `IIf($feature.role == 'res', Max(2, $feature.floors + (${scen.floorDelta})), $feature.floors) * ${FLOOR_H}`, valueUnit: "meters" }] } : {}) };
    // Харагдац (Бөөрөлжүүтийн FinalCityLayers): давхраар өнгө, эсвэл гудамж/ногоонд анхаарал
    if (sc && scenView === "floors") {
      const floorsExpr = `IIf($feature.role == 'res', Max(2, $feature.floors + (${scen.floorDelta})), $feature.floors)`;
      L.scenBld.renderer = { type: "class-breaks", valueExpression: floorsExpr, defaultSymbol: sym("#c9d6e8"),
        classBreakInfos: FLOOR_BREAKS.map(([lo, hi, c, label]) => ({ minValue: lo, maxValue: hi, symbol: sym(c), label })),
        ...(mode === "3d" ? { visualVariables: [{ type: "size", valueExpression: `${floorsExpr} * ${FLOOR_H}`, valueUnit: "meters" }] } : {}) };
    }
    L.scenLot.opacity = planRoads ? .45 : sc && scenView !== "plan" ? .35 : 1;
    L.scenStreet.opacity = sc && (scenView === "green" || scenView === "floors") ? .38 : 1;
    L.buildings.visible = showBuildings;
    L.stoveHouses.opacity = opacity.buildings ?? 1;
    // 2D төлөвлөгөөнд барилга зурагтаа бий: давхарга нь зөвхөн товшилтод
    if (sheet) L.scenBld.renderer = { type: "simple", symbol: fill("#ffffff", .004, "transparent", 0) };
    if (sheet || (planSide && mode === "2d")) L.buildings.visible = false;   // мастер зурагт үлдэх барилга ч бий
    // хувилбарт: буулгах гэр хорооллын барилгыг нууж, үлдэхийг саарлаар
    const symKey = `${mode}${im ? "+mesh" : ""}-${relocView ? field : highlightGers ? "highlight-ger" : overviewPair ? "comparison" : activeSuit?.kind ?? "base"}`;
    if (R.current.symMode !== symKey) {      // тэмдгийг зөвхөн 2D ⇄ 3D солигдоход шинэчилнэ (3D тэмдэг MapView-д зурагддаггүй)
      R.current.symMode = symKey;
      // бодит mesh дээр гэр өөрөө байгаа → загварын оронд дээр нь жижиг тэмдэг
      const marker = (c:string) => ({type:"simple-marker",style:"circle",size:6,color:c,outline:{color:"#f8fafc",width:.85}});
      L.gers.renderer = relocView ? { type:"unique-value",field,
        uniqueValueInfos: STATES.map(({c},i)=>({value:String(i),symbol:marker(c)})) }
        : highlightGers ? { type: "simple", symbol: marker(BUILDING_COLORS[mode].active) }
        : overviewPair ? { type: "simple", symbol: { type: "picture-marker", url: GER_ICON, width: 12, height: 12 },
          visualVariables: [{ type: "size", valueExpression: "Max(3.2, 26000 / $view.scale)" }] }
        : activeSuit?.kind==="g" ? {type:"simple",symbol:marker("#126de3")} : gerRenderer(mode, home.current.center.latitude, im);
      L.gers.elevationInfo = im ? { mode: "relative-to-scene", offset: 1.2 } : { mode: "on-the-ground" };
      L.facilities.featureReduction = mode === "3d" ? { type: "selection" } : null;
      L.facilities.labelingInfo = facilityLabels(mode);
      if (mode === "3d") L.facilities.renderer = facRenderer(mode, facilityLevel(R.current.view.scale));
    }
    L.gers.minScale = highlightGers || activeSuit?.kind==="g" || relocView || overviewPair || airOn || soilHistory ? 0 : im ? 5000 : 20000;
    L.gers.visible = layers.gers || (section === "prep" && activeSuit?.kind === "g");
    L.green.visible = osmGreen;
    L.roads.visible = osmRoads;
    L.roadBridges.visible = osmRoads;
    L.roadMarks.visible = osmRoads;
    const hz = layers.hazard || (!floodView && section === "current" && (metric === "cat:hazard" || metric === "slope" || metric === "flood"));
    L.hazard.visible = hz; L.flow.visible = hz;
    if (!layers.osm || mode === "3d") L.facilities.visible = layers.osm;
    L.ortho.visible = layers.ortho;
    L.orthoHi.visible = layers.ortho && !im;
    L.khoroo.visible = layers.khoroo;
    L.khoroo.labelingInfo = [{ labelExpressionInfo: { expression: "$feature.name" }, symbol: mode === "3d"
      ? { type: "label-3d", symbolLayers: [{ type: "text", material: { color: [255, 226, 140, 1] }, halo: { color: [8, 12, 24, 0.9], size: 1.4 }, font: { weight: "bold" }, size: 11 }] }
      : { type: "text", color: lightMap ? hex("#52667a", .95) : [255, 226, 140, 1],
          haloColor: lightMap ? [255, 255, 255, .94] : [8, 12, 24, .9], haloSize: 1.65, font: { size: 11, weight: "bold" } } }];
    L.boundary.visible = layers.boundary;
    for (const [k, ids] of Object.entries(OPACITY_OF)) for (const id of ids) L[id].opacity = opacity[k] ?? 1;
    // Эхлээд хэрэглэгчийн тохиргоог сэргээж, дараа нь туслах давхаргыг бүдгэрүүлнэ.
    if (sc) {
      // «Үлдэх барилга» тохиргоо шинэ барилгын өнгийг өөрчлөхгүй.
      L.scenBld.opacity = 1;
      if (mode === "2d") L.buildings.opacity *= .5;      // 3D-д бүдэг нь ghost тэмдэгтээ бий: ирмэгтэй давхаргын opacity-г солиход SceneView алдаа өгдөг
      if (scenView === "streets" || scenView === "green") L.scenBld.opacity = .22;
      if (scenView === "streets" || scenView === "floors") L.scenGreen.opacity *= .22;
      if (overlay) {
        L.scenLot.opacity *= .45;
        L.scenGreen.opacity *= .32;
        L.scenTrees.opacity *= .22;
        L.scenStreet.opacity *= .36;
        L.scenBld.opacity *= .44;
        L.scenMesh.opacity *= .55;
        L.buildings.opacity *= .54;
      }
    } else if (planRoads) L.scenBld.opacity *= .55;
    L.roadContext.opacity = L.roads.opacity * L.buildings.opacity;
    if (pollution) {
      for (const layer of [L.roads, L.roadBridges, L.roadMarks]) layer.opacity *= airOn ? .36 : .62;
      // Keep extrusions opaque. Changing their opacity while a scenario unloads
      // can leave SceneView trying to update edges that no longer exist.
      if (mode === "2d") {
        for (const layer of [L.buildings, L.scenBld]) layer.opacity *= airOn ? .6 : .74;
        if (soilOn) L.gers.opacity *= .74;
      }
    }
    const imagery = showDsm || im || layers.ortho;
    if (suitView || floodView || imagery) L.green.opacity *= .38;
    if (imagery) {
      for (const layer of [L.roads, L.roadBridges, L.roadMarks]) layer.opacity *= .38;
    }
    // Хэсгийн дугаар (A-01 …) — хэрэгслийн «Aa» товч
    const lsize = hasLab ? 10.5 : 9;
    if (floodView) {
      L.parcels.opacity *= .38;
      L.buildings.opacity *= .65;
      L.gers.opacity *= .68;
    }
    L.units.labelingInfo = [{ labelExpressionInfo: { expression: hasLab ? `var d = ${JSON.stringify(lab)}; var k = Text($feature.blk); IIf(HasKey(d, k), d[k], "")` : "$feature.name" }, labelPlacement: "always-horizontal", symbol: mode === "3d"
      ? { type: "label-3d", symbolLayers: [{ type: "text", material: { color: [255, 255, 255, 1] }, halo: { color: [8, 17, 34, 0.9], size: 1.2 }, font: { weight: "bold" }, size: lsize }] }
      : { type: "text", color: [255, 255, 255, 1], haloColor: [8, 17, 34, 0.9], haloSize: 1.4, font: { size: lsize, weight: "bold" } } }];
    L.units.labelsVisible = labels || (hasLab && !compareSide);
    // шинэ сургууль / цэцэрлэг: тэмдэг + хүртээмжийн тойрог (шулуун зайгаар = радиус / тойрох коэффициент)
    const fx = L.fx, G = mods.current.Graphic; fx.removeAll();
    if (plannedOverview && layers.buildings && layers.osm && ben && G) {
      const visible = new Set(visibleRows.map(r => r.blk));
      for (const f of ben.fac) {
        if (!visible.has(f.blk)) continue;
        fx.add(new G({ geometry: { type: "point", longitude: f.c[0], latitude: f.c[1] },
          symbol: { type: "picture-marker", url: FAC_ICON[f.type], width: "16px", height: "16px" } }));
      }
    }
    if (ben && benefitLayer && benefitLayer.period !== "before" && G && (benefit === "kinder" || benefit === "school")) {
      const rad = ben.radius[benefit] / DETOUR, col = hex(benefitLayer.ramp[4], 1), href = FAC_ICON[benefit];
      for (const f of ben.fac) { if (f.type !== benefit) continue;
        const ring = Array.from({ length: 49 }, (_, i) => { const t = (i / 48) * 2 * Math.PI; return [f.c[0] + (rad * Math.cos(t)) / (111320 * Math.cos((f.c[1] * Math.PI) / 180)), f.c[1] + (rad * Math.sin(t)) / 110540]; });
        fx.add(new G({ geometry: { type: "polygon", rings: [ring], spatialReference: { wkid: 4326 } }, symbol: { type: "simple-fill", color: [col[0], col[1], col[2], 0.05], outline: { color: col, width: 1.5, style: "dash" } } }));
        fx.add(new G({ geometry: { type: "point", longitude: f.c[0], latitude: f.c[1] }, symbol: mode === "3d"
          ? { type: "point-3d", symbolLayers: [{ type: "icon", resource: { href }, size: "26px", outline: { color: [255, 255, 255, 1], size: 1 } }], verticalOffset: { screenLength: 22, maxWorldLength: 40, minWorldLength: 2 }, callout: { type: "line", size: 0.8, color: [255, 255, 255, 0.95] } }
          : { type: "picture-marker", url: href, width: "28px", height: "28px" } }));
      }
    }
  }, [ready, currentBy, cleared, rows, visibleRows, blockWhere, filtering, vacantMap, floodView, floodSelection, siteMean, screen, relocView, matchBuildings, suitView, activeSuit, section, metric, facOnly, osmGreen, osmRoads, showPlannedGreen, scen, layers, prepView, benefit, ben, benefitLayer, mode, opacity, labels, im, real, showBuildings, treesOn, gerDuplicates, showDsm, highlightGers, currentMap, lightMap, textured, sheet, scene3d, surfOn, planRoads, overviewPair, plannedOverview, showProposal, compareSide, scenView, scenMask, airOn, overlay, soilOn, soilHistory, showWhiteBuildings, planSide]);

  // Төрөл сонгоход хэсгийн шүүлтүүр, тооцоог өөрчлөхгүй, зөвхөн тэмдгийг солино.
  useEffect(() => {
    if (!ready) return;
    const base = bldRenderer(mode, buildingLegend ? buildingStyle : "all", showDsm || (layers.ortho && !neutral));
    const symbol = (c:string) => mode==="3d" ? extrude(c) : fill(c,.97,"rgba(82,90,100,.8)",.6);
    const thematic = mode === "3d" ? base : { ...base, visualVariables: [] };
    R.current.L.buildings.renderer = section === "scenario" ? {
      type: "simple", symbol: mode === "3d" ? ghost : fill(RETAINED.color, .96, "rgba(77,99,125,.48)", .34),
      visualVariables: base.visualVariables,
    } : airOn && mode === "2d" ? {   // агаарын бохирдол: яндантай (зуухтай) байшинг тодруулна
      type: "unique-value", field: "bid", defaultSymbol: fill("#fafaf9", .9, "rgba(82,103,120,.6)", .4),
      uniqueValueInfos: (app.data?.stoveBid ?? []).map(bid => ({ value: bid, symbol: fill(HOUSE_STOVE, .95, "#5a2f17", .7) })),
    } : overviewPair && buildingStyle === "all" ? {
      type: "simple", symbol: fill(COMPARISON.building, .98, "rgba(49,70,88,.75)", .35)
    } : relocView ? {...thematic,field:"clr",
      uniqueValueInfos:STATES.map(({c},i)=>({value:String(i),symbol:symbol(c)})) }
      : matchBuildings && activeSuit ? {...thematic,field:"bid",uniqueValueInfos:[],defaultSymbol:symbol(SCORE_LEVELS[activeSuit.level].color)}
      : base;
  }, [ready, section, mode, buildingLegend, buildingStyle, neutral, showDsm, layers.ortho, screen.cap, relocView, activeSuit, matchBuildings, overviewPair, airOn, app.data]);

  useEffect(() => {
    const byType = section === "scenario" && scenView === "streets";
    if (ready) R.current.L.scenStreet.renderer = overviewPair ? comparisonStreets : byType ? (mode === "2d" ? streetTypes2d : streetTypes) : mode === "2d" ? streets2d : planStreets;
  }, [ready, overviewPair, mode, section, scenView]);

  // Share the same road contrast across sections, independently of parcel visibility.
  useEffect(() => {
    if (!ready) return;
    const { roads, roadBridges } = R.current.L;
    roads.effect = roadBridges.effect = !currentTraffic && mode === "2d" && !layers.ortho && !showDsm
      ? contextFade("grayscale(95%) brightness(2.3) opacity(26%)")
      : null;
  }, [ready, mode, layers.ortho, showDsm, currentTraffic]);
  // Хувилбарын самбарын «Ойртох» — төлөвлөх талбай (төслийн хил) руу
  useEffect(() => {
    if (!ready) return;
    const go = (e: Event) => {
      const { view, L } = R.current;
      if ((e as CustomEvent).detail === "heart") {      // шинэ төв талбай
        const center = [106.9573, 47.9254];
        view?.goTo(view.type === "3d" ? { center, scale: 1500, tilt: 58, heading: 350 } : { center, scale: 2200 }, { duration: 900 }).catch(() => {});
        return;
      }
      L?.boundary?.queryExtent().then((r: Any) => { if (r?.extent) view?.goTo(r.extent.expand(1.08), { duration: 700 }).catch(() => {}); }).catch(() => {});
    };
    window.addEventListener("scen-focus", go);
    return () => window.removeEventListener("scen-focus", go);
  }, [ready]);

  useEffect(() => {
    if (!ready) return;
    const overview = section === "overview" && mode === "2d" && !layers.ortho && !showDsm;
    const { L } = R.current;
    L.parcels.effect = lightMap ? "drop-shadow(0px,1px,1.1px,rgba(49,78,98,.2))" : null;
    // Хил дагуух замын хөдөлгөөнийг тасархай шугамын цаана ч харуулна.
    const boundary = fill(BORDER.project, 0, BORDER.project, 1.9);
    L.boundary.renderer = { type: "simple", symbol: currentTraffic ? {
      ...boundary, outline: { color: hex("#b84448", .86), width: 1.35, style: "dash" }
    } : boundary };
    L.khoroo.renderer = { type: "simple", symbol: { type: "simple-fill", color: [0, 0, 0, 0],
      outline: { color: lightMap ? hex("#607877", .37) : hex(BORDER.district, .85), width: lightMap ? .82 : 1.05, style: "dash" } } };
    L.green.effect = overview && (layers.units || layers.parcels)
      ? contextFade("grayscale(41%) brightness(1.45) opacity(45%)")
      : null;
    const detail = overview && buildingStyle === "all" && !filtering;
    const shadow = "drop-shadow(1.6px,2.4px,2px,rgba(60,55,50,0.24))";
    L.buildings.effect = detail ? [
      { scale: 3200, value: shadow },
      { scale: 5200, value: "drop-shadow(0px,0px,0px,rgba(60,55,50,0))" },
    ] : null;
    L.roadContext.visible = section === "overview" && osmRoads && showBuildings && !filtering
      && buildingStyle === "all" && !layers.ortho && !showDsm;
    L.roadContext.effect = detail ? shadow : null;
    const planning = section === "scenario" && mode === "2d";
    L.scenBld.effect = planning && !overlay && scenView === "floors"
      ? "drop-shadow(1.4px,2px,1.3px,rgba(31,57,83,.38))" : null;
    L.scenStreet.effect = planning ? "drop-shadow(0px,0px,1.2px,rgba(255,255,255,.95))" : null;
    L.boundary.effect = mode === "2d" ? "drop-shadow(0px,0px,1.8px,rgba(255,255,255,.95))" : null;
    const topo = mods.current.basemaps?.find(b => b.id === "topo-vector");
    for (const layer of topo?.baseLayers ?? []) {
      layer.effect = planning ? "grayscale(88%) contrast(93%) brightness(1.03)" : lightMap ? "grayscale(56%) contrast(92%) brightness(1.03)" : overview ? [
        { scale: 3200, value: "grayscale(38%) brightness(96%) contrast(100%) sepia(6%)" },
        { scale: 6500, value: "grayscale(93%) brightness(1.01) contrast(98%) sepia(0%)" },
      ] : null;
    }
  }, [ready, section, scenView, mode, overlay, layers.units, layers.parcels, layers.ortho, showDsm, buildingStyle, filtering, osmRoads, showBuildings, lightMap, currentTraffic]);

  useEffect(() => {
    if (!ready) return;
    const { L } = R.current;
    L.roadContext.renderer = mode === "3d"
      ? { type: "simple", symbol: extrude("#fafaf9"), visualVariables: [{ type: "size", field: "height_m", valueUnit: "meters" }] }
      : { type: "simple", symbol: fill("#fcfcfc", 1, "rgba(98,101,106,.34)", .48) };
    const effect = neutral && mode === "2d" ? "grayscale(100%)" : null;
    L.ortho.effect = effect;
    L.orthoHi.effect = effect;
  }, [ready, neutral, mode]);

  // Масштабын зааг давахад зөвхөн цэгэн тэмдгээ солино. 2D-д хамгийн ойрын
  // харагдаж буй цэг хүртэлх зайгаар диаметрийг хязгаарлана.
  useEffect(() => {
    const { view, L } = R.current;
    const watch = mods.current.watch;
    if (!ready || !layers.osm || !view || !watch || view.type !== mode) return;
    let dead = false;
    let spacing: ReturnType<typeof facilitySpacing> | undefined, lastScale = 0;
    const render = () => {
      L.facilities.renderer = facRenderer(mode, facilityLevel(view.scale), spacing, view.resolution);
      L.facilities.visible = true;
      lastScale = view.scale;
    };
    if (mode === "2d") L.facilities.queryFeatures({ where: facilityFilter || "1=1", outFields: ["fac_id", "ftype", "inside"],
      returnGeometry: true, outSpatialReference: { wkid: 3857 } }).then(({ features }: { features: Any[] }) => {
        if (dead) return;
        spacing = facilitySpacing(features);
        render();
      }).catch((e: unknown) => {
        if (!dead) { console.warn("[facilities]", e); render(); }
      });
    const handle = watch(() => mode === "2d" ? (view.stationary ? view.scale : null) : facilityLevel(view.scale),
      (value: number | string | null) => { if (value != null && view.scale !== lastScale && (mode === "3d" || spacing)) render(); }, { initial: true });
    return () => { dead = true; handle.remove(); };
  }, [ready, mode, activeMode, facilityFilter, layers.osm]);

  // First install the renderers and filters. Attaching a GeoJSON layer earlier
  // can destroy its running tile query as the display rules are applied.
  useEffect(() => {
    const r = R.current;
    if (!ready || !r.initialLayers) return;
    const view = r.view;
    r.map.addMany(r.initialLayers);
    r.initialLayers = undefined;
    view.whenLayerView(r.L.units).then((unitsView: Any) => {
      if (R.current.view === view) {
        r.unitsView = unitsView;
        setTick(t => t+1);
      }
    }).catch((e: Error) => { if (R.current.view === view) console.warn("[units]", e); });
  }, [ready]);

  // Keep the detailed houses out of MapView and all unrelated scenes. Read
  // their actual projected coordinates once so even irregular roofs align.
  useEffect(() => {
    if (!ready || !modelHouses || houseSites || !data) return;
    let cancelled = false;
    const layer = R.current.L.stoveHouses;
    layer.queryFeatures({ where: "1=1", outFields: ["bid", "blk", "floors"], returnGeometry: true,
      outSpatialReference: { wkid: 3857 } }).then(({ features }: { features: HouseSite[] }) => {
      if (cancelled) return;
      const ids = new Set(features.map(f => f.attributes.bid));
      if (ids.size !== data.stoveBid.length || !data.stoveBid.every(bid => ids.has(bid)))
        throw Error("Stove house inventory out of sync");
      setHouseSites(features);
    }).catch((e: Error) => { if (!cancelled) console.warn("[stove houses]", e); });
    return () => { cancelled = true; };
  }, [ready, modelHouses, houseSites, data]);

  const housesReady = modelHouses && !!houseSites;
  useEffect(() => {
    if (!ready || !housesReady) return;
    const { map, L } = R.current;
    map.add(L.stoveHouses, map.layers.indexOf(L.gers));
    L.stoveHouses.visible = true;
    return () => { L.stoveHouses.visible = false; map.remove(L.stoveHouses); };
  }, [ready, housesReady]);

  // Filter the in-memory view. Changing the GeoJSON source during the
  // simultaneous fit-to-selection can cancel tile requests on the old extent.
  useEffect(() => {
    const { view, L } = R.current;
    if (!ready || !view) return;
    let obsolete = false;
    const blocks = rows.filter(r=>r.phase<=scen.maxPhase && (prepView==="reloc" && !screen.planOnly || r.redev));
    const clearance = relocView ? `blk IN (${blocks.map(r=>r.blk).join(",") || 0})` : "";
    const category = relocView && screen.status!=null ? `clr = ${screen.status}` : "";
    // газрын эрх / талбарын төлөвийн шүүлт: тухайн талбар ба түүн дээрх барилга, гэр
    const lotAssets = relocView && screen.lot && data ? data.inventory.assets : null;
    const lotPid = lotAssets ? new Set(lotAssets.filter(a => a.k === "p" && lotMatch(a, screen.lot!)).map(a => a.id)) : null;
    const lotIn = (k: "p" | "b" | "g", f: string) => !lotPid ? "" : `${f} IN (${lotAssets!.filter(a => a.k === k && (k === "p" ? lotPid.has(a.id) : a.pid != null && lotPid.has(a.pid))).map(a => a.id).join(",") || 0})`;
    // Хувилбар, төлөвлөсний дараах харагдац: сонгосон талбайд чөлөөлөгдөх барилга, гэрийг нууна (planLand.json → sites.<талбай>.gone)
    const retained = (key: "b" | "g", id: string) => section==="scenario" || showProposal ? `${id} NOT IN (${PLAN_LAND.sites[scen.site].gone[key].join(",") || 0})` : "";
    const objectWhere = (id:string) => activeSuit?.ids.length ? `${id} IN (${activeSuit.ids.join(",")})` : "1=0";
    const where = (...parts:string[]) => [blockWhere,...parts].filter(Boolean).join(" AND ");
    const plan = `scen = '${scen.id}' AND site = '${scen.site}'`;
    const filters = [
      [L.scenGreen,where(plan,"kind = 'green'")],
      [L.scenLot,where(plan,"kind = 'lot'")],
      [L.scenBld,where(plan,"kind = 'bld'")],
      [L.scenStreet,where(plan, overviewPair ? (secondary ? "" : "cls = 'existing'") : scenExisting ? "" : "cls <> 'existing'")],
      [L.scenRoad,plan],
      [L.scenTrees,plan],[L.scenProps,plan],
      [L.scenGround,`site = '${scen.site}'`],
      [L.facilities,facilityFilter],
      [L.units,blockWhere],
      [L.parcels,where(clearance,category,lotIn("p","pid"))],
      [L.buildings,where(retained("b","bid"),clearance,category,lotIn("b","bid"),matchBuildings ? objectWhere("bid") : "",
        airFootprintFilter(data?.stoveBid ?? [], housesReady, showWhiteBuildings))],
      [L.gers,where(retained("g","gid"),clearance,category,lotIn("g","gid"),activeSuit?.kind==="g" ? objectWhere("gid") : "",
        gerDuplicates.length ? `gid NOT IN (${gerDuplicates.join(",")})` : "")],
    ];
    if (housesReady && outlets) filters.push([L.stoveHouses,
      outlets.size === houseSites?.length ? "" : outlets.size ? `bid IN (${[...outlets.keys()].join(",")})` : "1=0"]);
    const off: (() => void)[] = [];
    for (const [layer,rule] of filters) {
      view.whenLayerView(layer).then((lv: Any) => {
        if (obsolete || view !== R.current.view) return;
        const apply = (sql: string) => {
          if ((lv.filter?.where ?? "") !== sql) lv.filter = sql ? { where: sql } : null;
        };
        // Only the two structure layers depend on the historical year. Append
        // their exclusions to the existing block and duplicate filters.
        if (!soilHistory || (layer !== L.gers && layer !== L.buildings)) return apply(rule);
        const ger = layer === L.gers;
        off.push(observeSoil(compareSide, scene => {
          if (view !== R.current.view) return;
          const hidden = ger ? scene?.history?.gers : scene?.history?.buildings;
          const exclude = hidden?.length ? `${ger ? "gid" : "bid"} NOT IN (${hidden.join(",")})` : "";
          apply([rule, exclude].filter(Boolean).join(" AND "));
        }));
      }).catch((e: Error) => {
        if (!obsolete && view === R.current.view && e.name !== "AbortError") console.warn("[block filter]", e);
      });
    }
    return () => { obsolete = true; off.forEach(stop => stop()); };
  }, [ready, activeMode, tick, blockWhere, rows, scen.id, scen.site, scenExisting, scen.maxPhase, facilityFilter, prepView, screen, relocView, section, activeSuit, matchBuildings, gerDuplicates, data, showProposal, overviewPair, secondary, soilHistory, compareSide, outlets, houseSites, housesReady, showWhiteBuildings]);

  // Далд давхаргыг ч ArcGIS ачаалдаг тул сонгосон үед нь л зурагт нэмнэ.
  useEffect(() => {
    if (!ready || !layers.ortho) return;
    const { map, L } = R.current;
    const ortho = SVC_ON ? [L.ortho, L.orthoHi] : [L.ortho];
    map.addMany(ortho, 0);
    return () => { map.removeMany(ortho); };
  }, [ready, layers.ortho]);

  useEffect(() => {
    if (!ready || !showMesh || meshRings) return;
    let stopped = false;
    const { L } = R.current;
    L.imesh.load().then(async () => {
      if (stopped) return;
      const { features } = await L.boundary.queryFeatures({ where: "1=1", returnGeometry: true, outSpatialReference: { wkid: 3857 } });
      if (!stopped) setMeshRings(features.flatMap((f: Any) => f.geometry.rings));
    }).catch((e: unknown) => console.warn("[imesh]", e));
    return () => { stopped = true; };
  }, [ready, showMesh, meshRings]);

  // IntegratedMesh нь MapView-д дэмжигддэггүй.
  useEffect(() => {
    const { map, view, L } = R.current;
    if (!ready || !imUse || view?.type !== "3d") return;
    map.add(L.imesh, map.layers.indexOf(L.units));
    return () => { map.remove(L.imesh); };
  }, [ready, imUse, tick]);

  useEffect(() => {
    if (!ready || !showBuildings3d || bmOn) return;
    let stopped = false;
    // Асааж, унтраахад 28 МБ загварыг давхар татахгүй.
    const pending = buildingLoad.current ??= loadBuildingMeshes();
    pending.then((bm) => {
      if (stopped) return;
      if (!bm) { buildingLoad.current = null; return; }
      R.current.bm = bm;
      R.current.L.bmesh.addMany(Object.values(bm));
      setBmOn(true);
    }).catch((e) => { if (!stopped) buildingLoad.current = null; console.warn("[bmesh]", e); });
    return () => { stopped = true; };
  }, [ready, showBuildings3d, bmOn]);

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
  useEffect(() => {
    const r = R.current; if (!ready || !r.map) return;
    let dead = false;
    const drop = () => { if (r.surf) { r.map.ground.layers.remove(r.surf); r.surf.destroy?.(); r.surf = undefined; } };
    if (!showBuildings3d && !imUse && !scene3d) { drop(); setSurfOn(false); return; }
    const mesh = imUse && meshRings ? { ext: MESH_EXT, rings: meshRings, drop: 1.2 } : undefined;
    createTerrainLayer(mesh, mesh && scOn ? scen.site : null).then((lyr) => {
      if (dead || !lyr) { lyr?.destroy?.(); return; }
      drop(); r.surf = lyr; r.map.ground.layers.add(lyr); setSurfOn(true);
    }).catch((e) => console.error("[dtm]", e));
    return () => { dead = true; };
  }, [ready, showBuildings3d, imUse, meshRings, scOn, scene3d, scen.site]);

  // ── хувилбар: дахин төлөвлөх бүсэд серверийн mesh-ийг тайрч (clip), шинэ барилгыг цэвэр газарт суулгана ──
  useEffect(() => {
    const { L } = R.current, S = mods.current.scene; if (!ready || !imUse || !S) return;
    if (!scOn) { L.imesh.modifications = null; return; }
    let dead = false;
    L.scenGround.queryFeatures({ where: `site = '${scen.site}'`, returnGeometry: true, outSpatialReference: { wkid: 3857 } })
      .then(({ features }: { features: Any[] }) => { if (!dead) L.imesh.modifications = new S.SceneModifications(features.map((f) => new S.SceneModification({ geometry: f.geometry, type: "clip" }))); })
      .catch((e: unknown) => console.warn("[imesh] clip", e));
    return () => { dead = true; };
  }, [ready, imUse, scOn, scen.site]);

  // ── замын хөдөлгөөн: хэмжсэн дундаж хурдаар гудамжийг будна ──
  // Одоогийн хөдөлгөөнд UBHub-ийн хучилтыг үзүүлж, хурдыг машин дээр ялгана.
  // Use the same local UBHub axes while the polygon service is unavailable.
  const trafRoads = trafOn && (!currentTraffic || !hasPavement) ? traf.preview[trafficCase] ?? traf.results[trafficCase]?.edge : undefined;
  useEffect(() => {
    const L = R.current.L, G = mods.current.Graphic; if (!ready || !G || !L.trafRoads) return;
    L.trafRoads.visible = !!trafRoads;
    L.trafCars.visible = trafOn;
    L.trafRoads.removeAll();
    if (!trafRoads) return;
    L.trafRoads.addMany(trafRoads.map((e) => new G({ geometry: { type: "polyline", paths: [e.p], spatialReference: { wkid: 102100 } },
      symbol: { type: "simple-line", cap: "round",
        width: compareSide ? e.c <= 3 ? 2.2 : 1.1 : e.c <= 3 ? 3.4 : e.c >= 6 ? 2.6 : 1.7,
        color: compareSide || currentTraffic ? hex("#465360", e.c <= 3 ? .83 : .67)
          : hex(e.kmh == null ? IDLE_COLOR : SPEED_COLOR[speedClass(e.kmh / e.lim)], e.kmh == null ? 0.7 : 0.95) } })));
  }, [ready, trafOn, trafRoads, compareSide, currentTraffic]);
  // Хоёр зураг нэг цагтай. Зураг тус бүр зөвхөн өөрийн сүлжээний машиныг зурна.
  useEffect(() => {
    if (!ready || !currentTraffic) return;
    return onSignalFocus(([x, y]) => {
      const view = R.current.view;
      if (!view?.ready) return;
      const point = view.center.clone();
      point.x = x; point.y = y;
      view.goTo({ center: [point.longitude, point.latitude], scale: view.type === "3d" ? 1250 : 1850 },
        { duration: 460 }).catch((err: Error) => { if (err.name !== "AbortError") console.warn(err); });
    });
  }, [ready, currentTraffic]);

  useEffect(() => {
    const lyr = R.current.L.trafCars, G = mods.current.Graphic; if (!ready || !lyr || !G) return;
    if (!trafOn) return;
    if (mode === "2d" && vehicles.current && R.current.view?.type === "2d") {
      return drawVehicles(vehicles.current, R.current.view, trafficCase);
    }
    const pool: Any[] = [], sym = CAR_COLORS.map(c => ({ type: "simple-marker", style: "circle", size: 5,
      color: hex(c, 1), outline: { color: [10, 16, 28, 0.9], width: 0.6 } }));
    const heads = new Map<string, Any>();
    const stop = subscribeReplay(trafficCase, (poses, lights) => {
      for (const [i, p] of poses.entries()) {
        const geometry = { type: "point", x: p.x, y: p.y, spatialReference: { wkid: 102100 } };
        if (pool[i]) {
          pool[i].geometry = geometry;
          if (pool[i].attributes.k !== p.bin) { pool[i].attributes.k = p.bin; pool[i].symbol = sym[p.bin]; }
        } else {
          pool[i] = new G({ geometry, symbol: sym[p.bin], attributes: { k: p.bin } });
          lyr.add(pool[i]);
        }
      }
      if (pool.length > poses.length) lyr.removeMany(pool.splice(poses.length));
      const active = mainHeads(lights);
      for (const [name, graphic] of heads) {
        if (!active.has(name)) { lyr.remove(graphic); heads.delete(name); }
      }
      for (const [name, light] of active) {
        const old = heads.get(name);
        if (old?.attributes.phase === light.phase) continue;
        const symbol = { type: "picture-marker", url: signalIcon(light.phase), width: 13, height: 30, yoffset: 15 };
        if (old) { old.symbol = symbol; old.attributes.phase = light.phase; continue; }
        const [x, y] = light.hub!;
        const graphic = new G({ geometry: { type: "point", x, y, spatialReference: { wkid: 102100 } },
          attributes: { phase: light.phase }, symbol });
        heads.set(name, graphic);
        lyr.add(graphic);
      }
    });
    return () => { stop(); lyr.removeAll(); };
  }, [ready, trafOn, trafficCase, mode, tick]);

  useEffect(() => {
    const { view, L } = R.current;
    if (!ready || busy || !airOn || !view?.ready || view.type !== mode || !airCanvas.current) return;
    const stop = drawAir(airCanvas.current, view, compareSide, gerCenters.current,
      { gers: layers.gers, buildings: showBuildings || real }, outlets);
    if (mode === "2d") return stop;
    // Both concentration maps follow the ground. Smoke is projected in the air.
    const M = mods.current.media, layer = L.air;
    const clear = () => { layer.visible = false; layer.source.elements.removeAll(); };
    const unsubscribe = observeAir(compareSide, (scene, options) => {
      clear();
      if (!scene || (!scene.calm && options?.display !== "pm")) return;
      const { x0, y0, nx, ny, cell } = scene.grid;
      const extent = new M.Extent({ xmin: x0 / AIR_SCALE, xmax: (x0 + nx * cell) / AIR_SCALE,
        ymin: y0 / AIR_SCALE, ymax: (y0 + ny * cell) / AIR_SCALE, spatialReference: { wkid: 3857 } });
      const raster = makeRaster(scene, !scene.calm);
      layer.source.elements.add(new M.ImageElement({ image: raster.canvas, georeference: new M.ExtentGeoref({ extent }) }));
      layer.visible = true;
    });
    return () => { stop(); unsubscribe(); clear(); };
  }, [ready, busy, airOn, mode, compareSide, tick, layers.gers, showBuildings, real, outlets]);

  useEffect(() => {
    const { view } = R.current, canvas = windCanvas.current;
    if (!ready || busy || !airOn || !wind || !canvas || !view?.ready || view.type !== mode) return;
    let disposed = false, stop: (() => void) | undefined;
    const obstacles = showProposal ? windBuildings(scen.site, scen.id, scen.floorDelta) : windBuildings();
    const blocks = filtering ? new Set(visibleRows.map(row => row.blk)) : null;
    obstacles.then(buildings => {
      if (disposed) return;
      setWindError(false);
      // Hiding symbols only changes occlusion. A physical windbreak remains
      // until the building is actually removed in the selected plan.
      stop = drawWind(canvas, view, wind, buildings, b => showBuildings && (showWhiteBuildings || !!b.stove)
        && (!blocks || b.blk == null || blocks.has(b.blk)));
    }).catch(error => {
      if (!disposed) { setWindError(true); console.warn("[wind buildings]", error); }
    });
    return () => { disposed = true; stop?.(); };
  }, [ready, busy, airOn, wind, mode, tick, showProposal, scen.site, scen.id, scen.floorDelta,
    filtering, visibleRows, showBuildings, showWhiteBuildings]);

  useEffect(() => {
    const { view, L } = R.current;
    if (!ready || busy || !soilOn || !view?.ready || view.type !== mode) return;
    const M = mods.current.media, layer = L.soil;
    let shown: SoilScene["field"] | undefined;
    const clear = () => { shown = undefined; layer.visible = false; layer.source.elements.removeAll(); };
    const unsubscribe = observeSoil(compareSide, scene => {
      if (!scene) return clear();
      // The reference year stays fixed as the historical map plays.
      if (shown === scene.field) return;
      shown = scene.field;
      const { x0, y0, nx, ny, cell } = scene.field.g;
      const extent = new M.Extent({ xmin: x0 / SOIL_SCALE, xmax: (x0 + nx * cell) / SOIL_SCALE,
        ymin: y0 / SOIL_SCALE, ymax: (y0 + ny * cell) / SOIL_SCALE, spatialReference: { wkid: 3857 } });
      const image = makeSoilRaster(scene, soil.display);
      layer.source.elements.removeAll();
      layer.source.elements.add(new M.ImageElement({ image, georeference: new M.ExtentGeoref({ extent }) }));
      layer.visible = true;
    });
    return () => { unsubscribe(); clear(); };
  }, [ready, busy, soilOn, soil.display, mode, compareSide, tick]);

  useEffect(() => {
    if (!ready || busy || !soilOn || !soil.sources) return;
    const layer = R.current.L.soilSources, Graphic = mods.current.Graphic;
    let prev: SoilScene | null = null;
    const clear = () => { layer.visible = false; layer.removeAll(); };
    const unsubscribe = observeSoil(compareSide, scene => {
      if (prev && prev.pits === scene?.pits && prev.when === scene.when) return;
      prev = scene;
      clear();
      if (!scene) return;
      layer.elevationInfo = mode === "3d" ? { mode: "relative-to-scene", offset: 1 } : { mode: "on-the-ground" };
      const active = scene.pits.filter(p => p.weight > 0 && (scene.when === "before" || p.retired < 1));
      layer.addMany(active.map(p => new Graphic({
        geometry: { type: "point", x: p.x / SOIL_SCALE, y: p.y / SOIL_SCALE, spatialReference: { wkid: 3857 } },
        symbol: { type: "simple-marker", size: 4.2, color: "#422211", outline: { width: .85, color: "#fff3ce" } },
      })));
      layer.visible = true;
    });
    return () => { unsubscribe(); clear(); };
  }, [ready, busy, soilOn, soil.sources, mode, compareSide, tick]);

  const probeOn = soilOn || (airOn && (air.display !== "smoke" || !!compareSide));
  useEffect(() => {
    const { view } = R.current, label = pollutionProbe.current, dot = pollutionDot.current;
    if (!ready || busy || !label || !view?.ready || !probeOn) return;
    let scene: AirMapScene | null = null;
    let field: SoilField | null = null;
    // Хулганы цэг газрын зургийн координатаар: зэрэгцүүлэхэд нөгөө зургийн цэгийг ч энд харуулна.
    let point: Any = null, local = false;
    const hide = () => { point = null; label.hidden = true; if (dot) dot.hidden = true; };
    const show = () => {
      if (!point || measuring.current) { label.hidden = true; if (dot) dot.hidden = true; return; }
      const s = view.toScreen(point);
      if (!s || s.x < 0 || s.y < 0 || s.x > view.width || s.y > view.height) { label.hidden = true; if (dot) dot.hidden = true; return; }
      if (dot) { dot.hidden = local || !compareSide; dot.style.left = s.x + "px"; dot.style.top = s.y + "px"; }
      const value = field ? sampleSoil(field, point.x, point.y) : scene ? sampleAir(scene, point.x, point.y) : null;
      if (value == null || (!compareSide && !(value >= (soilOn ? .5 : .1)))) { label.hidden = true; return; }
      label.textContent = soilOn ? `Азот · ${Math.round(value)} кг/га`
        : scene?.calm ? `Утааны төвлөрөл · ${value.toFixed(1)} / 100` : `PM2.5 · ${value.toFixed(1)} мкг/м³`;
      label.hidden = false;
      label.style.left = Math.min(view.width - label.offsetWidth - 6, s.x + 14) + "px";
      label.style.top = Math.max(4, s.y - 34) + "px";
    };
    const unsubscribe = soilOn ? observeSoil(compareSide, next => { field = next?.field ?? null; show(); })
      : observeAir(compareSide, next => { scene = next; show(); });
    const offCursor = compareSide ? onCompareCursor(c => {
      if (!c) { hide(); return; }
      if (c.from === compareSide) return;
      point = c.point; local = false; show();
    }) : () => {};
    const clear = () => { hide(); if (compareSide) setCompareCursor(null); };
    const move = view.on("pointer-move", (e: Any) => {
      const p = view.toMap({ x: e.x, y: e.y });
      point = p; local = true; show();
      if (compareSide) setCompareCursor(p ? { point: p, from: compareSide } : null);
    });
    const leave = view.on("pointer-leave", clear);
    const drag = view.on("drag", clear);
    const wheel = view.on("mouse-wheel", clear);
    return () => { hide(); unsubscribe(); offCursor(); move.remove(); leave.remove(); drag.remove(); wheel.remove(); };
  }, [ready, busy, airOn, soilOn, probeOn, compareSide, mode, tick]);

  // ── тохиромжийн raster: зураг солигдох бүрд MediaLayer-ийн элементийг шинэчилнэ ──
  // Keep the model above the vector context and independent of the suitability map.
  useEffect(() => {
    const { L, view } = R.current, M = mods.current.media;
    if (!ready || !M || !L.inundation) return;
    const layer = L.inundation;
    // Үерийн шинжилгээний табд Бөөрөлжүүтийн симуляци өөрөө энэ газрын зураг дээр зурна — хуучин зургийг давхардуулахгүй
    layer.visible = false;
    layer.source.elements.removeAll();
    if (!floodView || !floodImage || !layer.visible) return;
    const [xmin, ymin, xmax, ymax] = floodImage.ext;
    const extent = new M.Extent({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 3857 } });
    layer.source.elements.add(new M.ImageElement({ image: floodImage.canvas, georeference: new M.ExtentGeoref({ extent }) }));
    const label = probe.current;
    if (!label || !view) return;
    const hide = () => { label.hidden = true; };
    const move = view.on("pointer-move", (e: Any) => {
      const point = view.toMap({ x: e.x, y: e.y });
      const value = point && floodImage.sample(point.x, point.y);
      if (!value || measuring.current) { hide(); return; }
      label.textContent = value;
      label.hidden = false;
      label.style.left = Math.min(view.width - 105, e.x + 14) + "px";
      label.style.top = Math.max(4, e.y - 34) + "px";
    });
    const leave = view.on("pointer-leave", hide);
    return () => { move.remove(); leave.remove(); hide(); };
  }, [ready, floodView, floodImage, activeMode]);

  useEffect(() => {
    const lyr = R.current.L.suit, M = mods.current.media; if (!ready || !lyr || !M) return;
    lyr.visible = suitView && !!suitImg && !(section === "prep" && prepView === "site" && cleared);   // чөлөөлсөн газрын горимд тохиромжийн растерыг нуух
    if (!suitImg || R.current.suitCanvas === suitImg.canvas) return;
    R.current.suitCanvas = suitImg.canvas;
    const [xmin, ymin, xmax, ymax] = suitImg.ext;
    lyr.source.elements.removeAll();
    lyr.source.elements.add(new M.ImageElement({ image: suitImg.canvas, georeference: new M.ExtentGeoref({ extent: new M.Extent({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 3857 } }) }) }));
  }, [ready, suitImg, suitView, section, prepView, cleared]);

  // ── хувилбарын шинэ барилгын 3D загвар: сонголт өөрчлөгдөх бүрд дахин угсарна ──
  useEffect(() => {
    const lyr = R.current.L.scenMesh; if (!ready || !lyr || !textured) return;
    let dead = false;
    buildScenMesh({ id: scen.id, site: scen.site, floorDelta: scen.floorDelta, byFloor: scenView === "floors" }).then((g) => { if (dead) return; lyr.removeAll(); if (g) lyr.add(g); }).catch((e) => console.warn("[scen3d]", e));
    return () => { dead = true; };
  }, [ready, textured, scen.id, scen.site, scen.floorDelta, scenView]);

  // ── 2D ⇄ 3D: идэвхтэй view-ийн container-ийг чөлөөлж, нөгөөг нь ижил харагдацаар (viewpoint) залгана ──
  useEffect(() => {
    const r = R.current, old = r.view, mode = requestedMode;
    if (!ready || !old || !r.makeScene || old.type === mode || !el.current) return;
    let dead = false;
    (async () => {
      setBusy(true);
      const vp = old.viewpoint.clone(), center = old.center.clone();
      const tilt = mode === "3d" ? (r.views["3d"]?.camera.tilt ?? 52) : old.camera.tilt;
      const heading = mode === "3d" ? -old.rotation : old.camera.heading;
      // Хазайсан 3D харагдац газрын илүү их хэсгийг хамардаг — 2D-д ижил хүрээ харагдуулахын тулд масштабыг тэгшитгэнэ (буцахдаа эсрэгээр)
      // Дунд зэргийн засвар нь камерын ойр талын хоёр буланг хүрээнд үлдээнэ.
      const k = 1 / Math.sqrt(Math.cos(Math.min(70, tilt) * Math.PI / 180));
      const scale = old.type === "3d" ? old.scale * k : old.scale / k;
      vp.scale = scale;
      const v = r.views[mode] ?? await r.makeScene!(vp);
      if (dead || !v) return;
      r.views[mode] = v;
      r.hl?.remove(); r.hl = undefined; r.unitsView = undefined;
      old.container = null;
      old.map = null;
      if (v.map !== r.map) v.map = r.map;
      v.viewpoint = vp; v.container = el.current;
      r.view = v;
      setActiveMode(mode);
      if (process.env.NODE_ENV !== "production") (window as Any).__view = v;
      await v.when();
      r.unitsView = await v.whenLayerView(r.L.units);
      if (dead) return;
      // Хадгалсан камерын хуучин өндрийг ашиглавал газрын төв нь зөрдөг.
      const target = [center.longitude, center.latitude];
      // 05: бүтэн талбайгаас 3D рүү шилжвэл төв хүрээлэн, өмнөд хотгорыг ойроос ташуу харуулна
      const hero = mode === "3d" && section === "scenario" && old.scale > 7000;
      await v.goTo(hero ? { center: [106.9563, 47.9262], scale: 2900, tilt: 62, heading: 345 } : mode === "3d" ? { center: target, scale, tilt, heading } : { center: target, scale, rotation: -heading },
        { animate: false }).catch(() => {});
      if (dead) return;
      setTick((t) => t + 1); setBusy(false);
    })().catch((e) => {
      if (dead) return;
      console.error("[map] view switch", e);
      if (r.view !== old) {
        r.view.container = null;
        r.view.map = null;
        old.map = r.map; old.container = el.current;
        r.view = old;
        old.whenLayerView(r.L.units).then((unitsView: Any) => { if (r.view === old) r.unitsView = unitsView; });
      }
      setActiveMode(old.type); setMode(old.type); setBusy(false);
    });
    return () => { dead = true; };
  }, [requestedMode, ready]);

  // ── сонголт ──
  // Самбарын сонголт, шүүлтэд хүрээг тааруулна. Зураг дээр дарахад камер хөдөлгөхгүй.
  const lastFocus = useRef("");
  useEffect(() => {
    if (!ready || busy || secondary) return;
    const target = focusRequest && selected === focusRequest.blk ? `blk = ${selected}` : blockWhere;
    if (target === lastFocus.current) return;
    lastFocus.current = target;
    if ((selected != null && !focusRequest) || target === "1=0") return;
    const { view, L } = R.current;
    let stopped = false;
    const fit = async () => {
      const bounds = target ? await L.units.queryExtent({ where: target, outSpatialReference: view.spatialReference }) : null;
      if (stopped || view !== R.current.view) return;
      const extent = bounds?.extent?.expand(bounds.count === 1 ? 1.8 : 1.12) ?? home.current;
      await view.goTo({ target: extent }, { duration: 450 });
    };
    fit().catch((e: Error) => { if (e.name !== "AbortError") console.warn("[focus]", e); });
    return () => { stopped = true; };
  }, [ready, busy, focusRequest, selected, blockWhere, secondary]);

  useEffect(() => {
    const r = R.current; if (!ready) return;
    r.hl?.remove(); r.hl = undefined;
    if (floodView) return; // Cyan selection fill would make dry cells look flooded.
    if (focus && (relocView || suitView)) {
      let stale = false;
      const view = r.view;
      const layer = focus.k === "p" ? r.L.parcels : focus.k === "g" ? r.L.gers : r.L.buildings;
      Promise.all([view.whenLayerView(layer),layer.queryObjectIds({where:`${focus.k}id = ${focus.id}`})])
        .then(([layerView, ids])=>{
          if (!stale && view===r.view && ids.length) r.hl = layerView.highlight(ids);
        }).catch(e=>{if(!stale && e.name!=="AbortError") console.warn("[selection]",e)});
      return ()=>{stale=true};
    }
    const oid = selected != null ? r.oid.get(selected) : undefined;
    if (oid != null && r.unitsView) r.hl = r.unitsView.highlight([oid]);
  }, [ready, selected, tick, focus, relocView, suitView, floodView]);

  // 2040 бүс: сонгосон бүсийг тодруулж, самбараас сонгосон бол ойртуулна
  useEffect(() => {
    const r = R.current; if (!ready) return;
    r.zhl?.remove(); r.zhl = undefined;
    if (!zoneSel || section !== "current" || currentBy !== "zone") return;
    let stale = false;
    const view = r.view, layer = r.L.zones;
    Promise.all([view.whenLayerView(layer), layer.queryFeatures({ where: `zid = ${zoneSel.zid}`, returnGeometry: true })])
      .then(([lv, fs]: Any) => {
        const g = fs.features[0]; if (stale || view !== r.view || !g) return;
        r.zhl = lv.highlight(g);
        if (zoneSel.from === "panel") view.goTo({ target: g.geometry.extent.clone().expand(2.2) }, { duration: 600 }).catch(() => {});
      }).catch((e: Any) => { if (!stale && e.name !== "AbortError") console.warn("[zone]", e); });
    return () => { stale = true; };
  }, [ready, zoneSel, section, currentBy, tick]);

  return (
    <div className="mapWrap" ref={wrap}>
      <div ref={el} className="mapView" />
      {airOn && <canvas ref={airCanvas} data-air={compareSide ?? air.when} aria-hidden="true"
        style={{ position: "absolute", inset: 0, pointerEvents: "none", width: "100%", height: "100%" }} />}
      {airOn && wind && <canvas ref={windCanvas} data-wind={wind.height} aria-hidden="true"
        style={{ position: "absolute", inset: 0, pointerEvents: "none", width: "100%", height: "100%" }} />}
      {airOn && wind && windError && <div className="mapLoad" role="alert">Салхины загварт барилгын өгөгдөл ачаалж чадсангүй.</div>}
      {probeOn && <div className="floodProbe" ref={pollutionProbe} hidden />}
      {probeOn && compareSide && <div className="compareDot" ref={pollutionDot} hidden aria-hidden="true" />}
      {trafOn && mode === "2d" && <canvas ref={vehicles} aria-hidden="true"
        style={{ position: "absolute", inset: 0, pointerEvents: "none", width: "100%", height: "100%" }} />}
      {floodView && <div ref={probe} hidden className="floodProbe" />}
      {children(buildingLegend, mode, textured)}
      {planSide && mode === "2d" && ready && !busy && <PlanZones getView={() => R.current.view} tick={mode} />}
      {section === "scenario" && !secondary && ready && !busy && <><PlanZones getView={() => R.current.view} tick={mode} /><PlanRoads getView={() => R.current.view} tick={mode} /></>}
      {relocView && <MapAssetCard />}
      <MapTools getView={() => R.current.view} wrap={wrap} mods={mods} ready={ready} busy={busy} tick={tick} mode={mode} setMode={setMode} filtering={filtering}
        showScale={mode === "2d" && (scOn || !!compareSide || (lightMap && (layers.parcels || layers.units)))}
        defs={LAYER_DEFS.filter((d) => (!d.mode || d.mode === mode)
          && (SVC_ON || (d.k !== "khoroo" && d.k !== "imesh"))
          && (d.k !== "scenGreen" || showPlannedGreen)
          && !((soilHistory || airOn) && (d.k === "imesh" || d.k === "bmesh")))
          .map(d => scOn && d.k === "buildings" ? { ...d, ...RETAINED } : d)}
        layers={layers} setLayers={setLayers} opacity={opacity} setOpacity={setOpacity} labels={labels} setLabels={setLabels} measuring={measuring}
        onHome={() => { const v = R.current.view; if (v && home.current) v.goTo(v.type === "3d" ? { target: home.current, tilt: 50, heading: 0 } : { target: home.current, rotation: 0 }, { duration: 700 }).catch(() => {}); }} />
      {(!ready || busy) && <div className="mapLoad" role="status">
        <span>{busy ? requestedMode.toUpperCase() + " харагдац" : "Газрын зураг"} ачаалж байна…</span>
      </div>}
    </div>
  );
}
