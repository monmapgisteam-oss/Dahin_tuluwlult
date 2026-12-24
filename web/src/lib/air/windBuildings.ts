import land from "@/config/planLand.json";
import { HOUSE_FLUE } from "./stoveHouses";

/** Each footprint is one Web Mercator polygon (outer ring followed by holes).
 * Height is in physical metres above ground, matching MapCanvas extrusions. */
export type WindBuilding = { rings: number[][][]; height: number; blk?: number; stove?: boolean };
type Site = "A" | "B";
type Geometry = { type: "Polygon"; coordinates: number[][][] } |
  { type: "MultiPolygon"; coordinates: number[][][][] };
type Collection<P> = { features: { properties: P; geometry: Geometry }[] };
type Building = { bid: number; blk: number; floors: number };
type Plan = { kind: string; role: string; blk: number; site: Site; scen: string; floors: number };
type Existing = WindBuilding & { bid: number };
type Planned = { rings: number[][][]; blk: number; floors: number; residential: boolean };

const FLOOR = 3.2;
function mercator([lon, lat]: number[]) {
  return [6378137 * lon * Math.PI / 180, 6378137 * Math.asinh(Math.tan(lat * Math.PI / 180))];
}

function polygons(g: Geometry) {
  const parts = g.type === "Polygon" ? [g.coordinates] : g.coordinates;
  return parts.map(part => part.map(ring => ring.map(mercator)));
}

export function currentWindBuildings(data: Collection<Building>, stoveIds: number[]): Existing[] {
  const stoves = new Set(stoveIds);
  return data.features.flatMap(({ properties: { bid, blk, floors }, geometry }) => {
    const stove = stoves.has(bid);
    const height = stove ? (floors === 2 ? HOUSE_FLUE.double : HOUSE_FLUE.single) : Math.max(1, floors) * FLOOR;
    return polygons(geometry).map(rings => ({ bid, blk, stove, height, rings }));
  });
}

// Drop streets and land-use polygons instead of retaining the full plans file.
export function indexWindPlans(data: Collection<Plan>) {
  const plans = new Map<string, Planned[]>();
  for (const { properties: p, geometry } of data.features) {
    if (p.kind !== "bld") continue;
    const key = p.site + "/" + p.scen;
    const rows = plans.get(key) ?? [];
    for (const rings of polygons(geometry))
      rows.push({ rings, blk: p.blk, floors: p.floors, residential: p.role === "res" });
    plans.set(key, rows);
  }
  return plans;
}

export function plannedWindBuildings(current: Existing[], plans: ReturnType<typeof indexWindPlans>,
  site: Site, plan: string, floorDelta = 0): WindBuilding[] {
  const additions = plans.get(site + "/" + plan);
  if (!additions) throw Error("Unknown wind scenario");
  const removed = new Set(land.sites[site].gone.b);
  const result: WindBuilding[] = current.filter(p => !removed.has(p.bid));
  for (const p of additions) {
    const floors = p.residential ? Math.max(2, p.floors + floorDelta) : p.floors;
    result.push({ rings: p.rings, blk: p.blk, height: FLOOR * floors });
  }
  return result;
}

async function load<T>(file: string): Promise<T> {
  const response = await fetch("/data/" + file);
  if (!response.ok) throw Error("Cannot load " + file);
  return response.json();
}

let current: Promise<Existing[]> | undefined;
let plans: Promise<ReturnType<typeof indexWindPlans>> | undefined;
const scenarios = new Map<string, Promise<WindBuilding[]>>();

// All physical obstacles affect flow even when their map symbols are hidden.
// Keep array identity stable for both views and repeated changes of hour.
export function windBuildings(site?: Site, plan?: string, floorDelta = 0): Promise<WindBuilding[]> {
  if ((site == null) !== (plan == null)) return Promise.reject(Error("Wind site and plan must be paired"));
  current ??= Promise.all([load<Collection<Building>>("buildings.geojson"), load<{ bid: number[] }>("stoves.json")])
    .then(([data, stoves]) => currentWindBuildings(data, stoves.bid))
    .catch(error => { current = undefined; throw error; });
  if (site == null || plan == null) return current;
  const key = site + "/" + plan + "/" + floorDelta;
  const cached = scenarios.get(key);
  if (cached) return cached;
  plans ??= load<Collection<Plan>>("plans.geojson").then(indexWindPlans)
    .catch(error => { plans = undefined; throw error; });
  const result = Promise.all([current, plans])
    .then(([base, index]) => plannedWindBuildings(base, index, site, plan, floorDelta))
    .catch(error => { scenarios.delete(key); throw error; });
  scenarios.set(key, result);
  return result;
}
