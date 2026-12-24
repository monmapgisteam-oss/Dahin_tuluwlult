import { colorOf, sizeOf, styleOf, type LayerStyle, type Props } from "./agentLayers";
import { separateLines } from "./lineLayout";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export type Feature = { properties: Props & { k: string }; geometry: { type: string; coordinates: Any } };

const area = (ring: number[][]) => ring.reduce((s, [x, y], i) => { const [u, v] = ring[(i + 1) % ring.length]; return s + (u - x) * (v + y); }, 0);
/** GeoJSON → ArcGIS геометр. Полигоны гадна цагираг цагийн зүүний дагуу, нүх нь эсрэг байх ёстой. */
export function geometry({ type, coordinates: c }: Feature["geometry"]) {
  const base = { spatialReference: { wkid: 4326 } };
  const rings = (p: number[][][]) => p.map((r, i) => ((area(r) > 0) === (i === 0) ? r : [...r].reverse()));
  if (type === "Point") return { type: "point", x: c[0], y: c[1], ...base };
  if (type === "LineString") return { type: "polyline", paths: [c], ...base };
  if (type === "MultiLineString") return { type: "polyline", paths: c, ...base };
  if (type === "Polygon") return { type: "polygon", rings: rings(c), ...base };
  if (type === "MultiPolygon") return { type: "polygon", rings: c.flatMap(rings), ...base };
  return null;
}
function symbol(s: LayerStyle, p: Props, type: string) {
  const color = colorOf(s, p), size = sizeOf(s, p);
  if (type.endsWith("Point")) return { type: "simple-marker", style: s.shape ?? "circle", color, size, outline: { color: [255, 255, 255, .95], width: size > 6 ? 1.2 : .5 } };
  if (type.endsWith("LineString")) return { type: "simple-line", color, width: size, style: s.dash ? "short-dash" : "solid", cap: "round", join: "round" };
  const n = parseInt(color.slice(1), 16);
  return { type: "simple-fill", color: [n >> 16, (n >> 8) & 255, n & 255, s.fill ?? .45], outline: { color, width: 1.1 } };
}

/** Нэг түлхүүртэй одоогийн ба шинэ замын мөрүүдийг хамтад нь тоолно. */
export function layerCounts(features: Feature[]) {
  const result: Record<string, number> = {};
  for (const { properties: { k } } of features) result[k] = (result[k] ?? 0) + 1;
  return result;
}

type Overlay = Record<"area" | "edge" | "line" | "point", Any>;
export type Selection = { view: Any; items: Any[] };
export async function hitOverlay(view: Any, e: Any, layers: Overlay): Promise<Selection | null> {
  const hit = await view.hitTest(e, { include: [layers.point, layers.line, layers.area] });
  const items = [...new Set<Any>(hit.results.map((r: Any) => r.graphic).filter((g: Any) => g?.attributes?.k))];
  return items.length ? { view, items } : null;
}

/** 05, 08 дээр ижил масштаб, өнгө, зураасны ирмэг хэрэглэнэ. */
export function drawOverlay(layers: Overlay, Graphic: Any, features: Feature[], scale: number, highlighted: string[]) {
  const selected = new Set(highlighted);
  const focus = features.some(f => selected.has(f.properties.k));
  const dim = (f: Feature) => focus && !selected.has(f.properties.k);
  const far = scale > 6200;
  const lines: { key: string; path: [number, number][]; f: Feature }[] = [];
  const add: Record<keyof Overlay, Any[]> = { area: [], edge: [], line: [], point: [] };
  for (const f of features) {
    const { type, coordinates } = f.geometry, key = f.properties.k, st = styleOf(key);
    if (type.endsWith("LineString")) {
      for (const path of type === "LineString" ? [coordinates] : coordinates) {
        if (path.length > 1) lines.push({ key, path, f });
      }
      continue;
    }
    const marker = type.endsWith("Point"), sym = symbol(st, f.properties, type) as Any;
    if (marker) {
      const dense = key === "light" || key === "inlet";
      sym.size *= (far ? dense ? .64 : .78 : 1) * (dim(f) ? .75 : 1);
      if (dim(f)) { sym.color = [100, 116, 139, .32]; sym.outline.width = 0; }
    } else {
      sym.color[3] *= dim(f) ? .14 : focus ? 1 : .74;
      sym.outline.width = dim(f) ? .25 : far ? .65 : 1;
      if (dim(f)) sym.outline.color = [100, 116, 139, .27];
    }
    const target = marker && (key !== "light" || selected.has(key)) ? add.point : add.area;
    target.push(new Graphic({ geometry: geometry(f.geometry), symbol: sym, attributes: f.properties }));
  }
  // Web Mercator, дэлгэцийн пикселийг Улаанбаатарын өргөрөг дээрх метрт шилжүүлнэ.
  const lat = lines[0]?.path[0][1] ?? 48;
  const paths = separateLines(lines, scale * .0254 / 96 * Math.cos(lat * Math.PI / 180));
  const dense = new Set(lines.map(l => l.key)).size >= 3;
  lines.forEach(({ f, key }, i) => {
    const st = styleOf(key), faint = dim(f);
    const g = geometry({ type: "LineString", coordinates: paths[i] });
    const sym = symbol(st, f.properties, "LineString") as Any;
    const cap = dense ? 2.1 : 3.1;
    sym.width = faint ? .85 : Math.min(sym.width, cap) * (far ? .78 : 1) * (focus ? 1.28 : 1);
    if (faint) sym.color = [84, 102, 128, .34];
    else add.edge.push(new Graphic({ geometry: g, symbol: { ...sym, color: [255, 255, 255, .93], width: sym.width + (dense ? 1.05 : 1.55) } }));
    add.line.push(new Graphic({ geometry: g, symbol: sym, attributes: f.properties }));
  });
  layers.area.opacity = !focus && lines.length ? .64 : 1;
  for (const k of Object.keys(add) as (keyof Overlay)[]) {
    if (focus && k !== "edge") add[k].sort((a, b) => Number(selected.has(a.attributes.k)) - Number(selected.has(b.attributes.k)));
    layers[k].removeAll();
    layers[k].addMany(add[k]);
  }
}
