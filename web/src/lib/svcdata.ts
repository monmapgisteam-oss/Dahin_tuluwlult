// Барилга, гэр, нэгж талбар: геометрийг нийтэлсэн FeatureServer-ээс уншиж, шинжилгээний атрибутыг (давхар, хэсэг, ээлж …)
// svc_join.json-оор (analysis/11_svcjoin.py) fid-ээр нь залгана. Шинжилгээнд ороогүй мөрийг (газар дээр байхгүй барилга, хилийн гаднах талбар) харуулахгүй.
// Parcel-аас зөвхөн fid + геометр асууна — хувь хүний талбар (нэр, регистр, утас) хөтөч рүү ирэхгүй.
// Сервер нээгдэхгүй бол null → MapCanvas локал GeoJSON руу шилжинэ.
import { SVC, SVC_ON } from "./services";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Join = Record<"b" | "g" | "p", Record<string, Record<string, unknown>>>;
export type BaseUrls = { buildings: string; gers: string; parcels: string };
const LAYER = { parcels: 0, gers: 2, buildings: 3 } as const, PAGE = 1000;

async function features(idx: number, signal: AbortSignal): Promise<Any[]> {
  const out: Any[] = [];
  for (let off = 0; ; off += PAGE) {
    const q = new URLSearchParams({ where: "1=1", outFields: "fid", returnZ: "false", outSR: "4326", geometryPrecision: "7", orderByFields: "fid", resultOffset: String(off), resultRecordCount: String(PAGE), f: "geojson" });
    const r = await fetch(`${SVC.base}/${idx}/query?${q}`, { signal }); if (!r.ok) throw new Error(`FeatureServer/${idx} ${r.status}`);
    const d = await r.json(); if (d.error) throw new Error(d.error.message ?? "query error");
    out.push(...d.features);
    if (d.features.length < PAGE) return out;
  }
}
/** гадна цагирагийн талбайгаар жинлэсэн төв (гэрийн илрүүлэлтийн хайрцаг → цэг) */
function centroid(geom: Any): [number, number] {
  const ring: number[][] = geom.type === "Polygon" ? geom.coordinates[0] : geom.coordinates[0][0];
  const [ox, oy] = ring[0]; let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = ring.length - 1; i < n; i++) {
    const x1 = ring[i][0] - ox, y1 = ring[i][1] - oy, x2 = ring[i + 1][0] - ox, y2 = ring[i + 1][1] - oy, w = x1 * y2 - x2 * y1;
    a += w; cx += (x1 + x2) * w; cy += (y1 + y2) * w;
  }
  return a ? [ox + cx / (3 * a), oy + cy / (3 * a)] : [ox, oy];
}
const blob = (fs: Any[]) => URL.createObjectURL(new Blob([JSON.stringify({ type: "FeatureCollection", features: fs })], { type: "application/geo+json" }));

export async function loadBaseLayers(): Promise<BaseUrls | null> {
  if (!SVC_ON) return null;   // серверийн хаяг тохируулаагүй → локал GeoJSON
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 20000);
  try {
    const [join, b, g, p] = await Promise.all([
      fetch("/data/svc_join.json", { signal: ac.signal }).then((r) => { if (!r.ok) throw new Error(`svc_join ${r.status}`); return r.json() as Promise<Join>; }),
      features(LAYER.buildings, ac.signal), features(LAYER.gers, ac.signal), features(LAYER.parcels, ac.signal),
    ]);
    const merge = (fs: Any[], j: Join["b"], point = false) => fs.flatMap((f) => {
      const props = j[String(f.properties?.fid)]; if (!props || !f.geometry) return [];
      return [{ type: "Feature", properties: props, geometry: point ? { type: "Point", coordinates: centroid(f.geometry) } : f.geometry }];
    });
    const out = { buildings: merge(b, join.b), gers: merge(g, join.g, true), parcels: merge(p, join.p) };
    // холбоос хуучирсан (сервер шинэчлэгдсэн) бол локал хуулбар руу буцна
    if (out.buildings.length !== Object.keys(join.b).length || out.gers.length !== Object.keys(join.g).length || out.parcels.length !== Object.keys(join.p).length)
      throw new Error(`холбоос таарсангүй: барилга ${out.buildings.length}/${Object.keys(join.b).length}, гэр ${out.gers.length}/${Object.keys(join.g).length}, талбар ${out.parcels.length}/${Object.keys(join.p).length} — analysis/11_svcjoin.py-г дахин ажиллуулна`);
    return { buildings: blob(out.buildings), gers: blob(out.gers), parcels: blob(out.parcels) };
  } catch (e) {
    console.warn("[svc] суурь өгөгдлийг серверээс уншсангүй → локал GeoJSON", e);
    return null;
  } finally { clearTimeout(timer); }
}
