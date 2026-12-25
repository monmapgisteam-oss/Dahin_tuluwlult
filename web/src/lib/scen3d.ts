// Хувилбарын шинэ барилгын 3D загвар: цонхтой фасад, 1-р давхрын үйлчилгээ, хавтгай дээвэр (analysis/10_scen3d.py → /scen3d/bld.json).
// Давхрын тохируулга өөрчлөгдөх бүрд вэб дээр дахин угсарна (суурийн түвшин DTM-ээс).
import master from "@/config/master.json";
import { FLOOR_BREAKS, SCEN_ROLE } from "./planSymbols";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type SB = { s: string; /** талбай: A | B */ t: string; role: string; fl: number; com: number; g0: number; gb: number; rings: { xy: number[]; len: number[] }[]; pts: number[]; tri: number[];
  /** налуу дээврийн цэг бүрийн нэмэлт өндөр, м */ z?: number[]; /** дээврийн өнгө (2D зурагтай ижил) */ col?: number[]; /** хээтэй зурвасын мөр: 0 хөх, 1 улаан, 2 ногоон */ ac?: number; /** дээврийн тоноглол: [төрөл, дөрвөн өнцөг] — 0 шатны гарц, 1 нарны хавтан */ eq?: number[][] };
type Data = { origin: [number, number]; floorH: number; b: SB[] };
export type ScenOpt3 = { id: string; site: string; floorDelta: number; /** давхраар өнгөлөх */ byFloor?: boolean };

const SHOP_H = 4.2;
const TINT: Record<string, number[][]> = {
  res: [[255, 252, 246], [252, 244, 230], [226, 172, 146], [255, 254, 250], [246, 232, 212], [255, 250, 240]],
  school: [[255, 226, 158]], kinder: [[255, 208, 224]],
};
const ROOF = Object.fromEntries(Object.entries(SCEN_ROLE).map(([role, { color }]) => [
  role, [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)),
]));
const rgb = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const BAY: Record<string, number> = { res: 6.8, shop: 5.2, civic: 3.6 };     // нэг зургийн өргөн, м (res: цонх + тагт)
let dataP: Promise<Data | null> | null = null;
const load = () => (dataP ??= fetch(`/scen3d/plans.json?v=${master.v}`).then((r) => (r.ok ? (r.json() as Promise<Data>) : null)).catch(() => null));
let mods: Any[] | null = null, mats: Record<string, Any> | null = null;

export async function buildScenMesh(o: ScenOpt3): Promise<Any | null> {
  const d = await load(); if (!d) return null;
  mods ??= (await Promise.all([import("@arcgis/core/geometry/Mesh"), import("@arcgis/core/geometry/support/MeshComponent"), import("@arcgis/core/geometry/support/MeshMaterial"),
    import("@arcgis/core/geometry/support/MeshTexture"), import("@arcgis/core/Graphic")])).map((x) => x.default) as Any[];
  const [Mesh, MeshComponent, MeshMaterial, MeshTexture, Graphic] = mods;
  mats ??= { flat: new MeshMaterial({ doubleSided: true, color: [255, 255, 255] }),
    res: new MeshMaterial({ doubleSided: true, colorTexture: new MeshTexture({ url: "/scen3d/wall_home.png", wrap: "repeat" }) }),
    shop: new MeshMaterial({ doubleSided: true, colorTexture: new MeshTexture({ url: "/scen3d/wall_front.png", wrap: "repeat" }) }),
    frieze: new MeshMaterial({ doubleSided: true, colorTexture: new MeshTexture({ url: "/scen3d/frieze.png", wrap: "repeat" }) }),
    civic: new MeshMaterial({ doubleSided: true, colorTexture: new MeshTexture({ url: "/bmesh/wall_civic.png", wrap: "repeat" }) }) };
  const P: number[] = [], U: number[] = [], C: number[] = [], F: Record<string, number[]> = { flat: [], res: [], shop: [], civic: [], frieze: [] };
  const [ox, oy] = d.origin; let nv = 0, k = 0;
  const vert = (x: number, y: number, z: number, u: number, v: number, c: number[]) => { P.push(x + ox, y + oy, z); U.push(u, v); C.push(c[0], c[1], c[2], 255); return nv++; };
  for (const b of d.b) {
    if (b.s !== o.id || b.t !== o.site) continue;
    k++;
    const fl = b.role === "res" ? Math.max(2, b.fl + o.floorDelta) : b.fl, com = Math.min(b.com, fl - 1);
    const z1 = b.g0 + com * SHOP_H, top = z1 + (fl - com) * d.floorH + 0.5;
    const tint = TINT[b.role] ?? TINT.res, sh = 0.92 + ((k * 37) % 16) / 100, band0 = o.byFloor ? rgb((FLOOR_BREAKS.find(([a, z]) => fl >= a && fl < z) ?? FLOOR_BREAKS[0])[2]) : null, wc = band0 ?? tint[(k * 7) % tint.length].map((v) => Math.min(255, v * sh)), rc = (ROOF[b.role] ?? ROOF.res).map((v) => Math.min(255, v * sh));
    // дээвэр: налуу бол нуруутай; хавтгай бол хашлагатай, өндөр сууцад ногоон
    const flatRoof = !b.z, wall = flatRoof ? top + .9 : top, col = band0 ?? (!b.col ? rc : flatRoof && b.fl > 8 && b.role === "res" ? [150, 192, 104] : b.col);
    const base = nv; for (let i = 0; i < b.pts.length; i += 2) vert(b.pts[i], b.pts[i + 1], top + (b.z?.[i / 2] ?? 0), 0, 0, col);
    for (const t of b.tri) F.flat.push(base + t);
    // хана: суурь (хавтгай) · үйлчилгээний давхар · дээд давхрууд
    const upper = b.role === "res" ? "res" : "civic";
    const band = (m: string, x0: number, y0: number, x1: number, y1: number, za: number, zb: number, L: number, nfl: number, plain: boolean) => {
      if (zb - za < 0.05) return;
      const n = Math.max(1, Math.round(L / BAY[m])), short = plain || L < 0.6 * BAY[m], u1 = short ? 0.05 : n, v1 = plain ? 0.03 : nfl;
      const a = vert(x0, y0, zb, short ? 0.02 : 0, v1, wc), c = vert(x1, y1, zb, u1, v1, wc), e = vert(x1, y1, za, u1, 0, wc), f = vert(x0, y0, za, short ? 0.02 : 0, 0, wc);
      F[m].push(a, c, e, a, e, f);
    };
    for (const r of b.rings) for (let i = 0; i < r.len.length; i++) {
      const x0 = r.xy[i * 2], y0 = r.xy[i * 2 + 1], x1 = r.xy[i * 2 + 2], y1 = r.xy[i * 2 + 3], L = r.len[i];
      band(upper, x0, y0, x1, y1, b.gb, b.g0, L, 1, true);
      if (com > 0) band("shop", x0, y0, x1, y1, b.g0, z1, L, com, false);
      band(upper, x0, y0, x1, y1, z1, flatRoof ? top - 1.1 : top, L, fl - com, false);
      if (flatRoof) {      // дээврийн өнгөт хашлага
        const c = band0 ?? [255, 255, 255], row = b.role === "res" ? b.ac ?? 0 : 3, v0 = (row + .95) / 4, v1 = (row + .05) / 4, u = Math.max(.25, Math.round(L / 1.8) / 4);
        const p = vert(x0, y0, wall, 0, v1, c), q = vert(x1, y1, wall, u, v1, c), r2 = vert(x1, y1, top - 1.1, u, v0, c), s = vert(x0, y0, top - 1.1, 0, v0, c);
        F[band0 ? "flat" : "frieze"].push(p, q, r2, p, r2, s);
      }
    }
    for (const [kind, ...q] of b.eq ?? []) {
      const box = kind === 0, zs = top + (box ? 0 : .35), zt = box ? top + 2.7 : top + 1.1, c = box ? [240, 236, 226] : [34, 50, 88];
      const v = [0, 1, 2, 3].map(i => vert(q[i * 2], q[i * 2 + 1], box || i > 1 ? zt : zs, 0, 0, c)); F.flat.push(v[0], v[1], v[2], v[0], v[2], v[3]);      // хавтан урагшаа налуу
      if (box) for (let i = 0; i < 4; i++) { const j = (i + 1) % 4, w = [218, 212, 200], p = [vert(q[i * 2], q[i * 2 + 1], zt, 0, 0, w), vert(q[j * 2], q[j * 2 + 1], zt, 0, 0, w), vert(q[j * 2], q[j * 2 + 1], zs, 0, 0, w), vert(q[i * 2], q[i * 2 + 1], zs, 0, 0, w)]; F.flat.push(p[0], p[1], p[2], p[0], p[2], p[3]); }
    }
  }
  if (!nv) return null;
  const mesh = new Mesh({ spatialReference: { wkid: 3857 }, vertexAttributes: { position: new Float64Array(P), uv: new Float32Array(U), color: new Uint8Array(C) },
    components: Object.entries(F).filter(([, f]) => f.length).map(([m, f]) => new MeshComponent({ faces: new Uint32Array(f), shading: "flat", material: mats![m] })) });
  return new Graphic({ geometry: mesh, symbol: { type: "mesh-3d", symbolLayers: [{ type: "fill" }] } as Any });
}

const glb = (href: string, width: number, depth: number, height: number) => ({ type: "point-3d", symbolLayers: [{ type: "object", resource: { href }, width, depth, height, anchor: "origin", castShadows: true }] });
/** Мод: шинэс, улиас, хус (planning/master_models.py). */
export const treeSymbols = (): Record<string, Any> => ({ dec: glb("/scen3d/tree_dec.glb", 5.4, 5.4, 7), pop: glb("/scen3d/tree_pop.glb", 3, 3, 9.6), con: glb("/scen3d/tree_con.glb", 4, 4, 9.5), gold: glb("/scen3d/tree_gold.glb", 4, 4, 9.5) });
/** Гэр асар, зогссон машин, гэрэлтүүлэг. */
export const propRenderer = () => ({ type: "unique-value", field: "k", defaultSymbol: glb("/scen3d/car0.glb", 1.84, 4.58, 1.5),
  uniqueValueInfos: [...[0, 1, 2, 3, 4].map(i => ({ value: `car${i}`, symbol: glb(`/scen3d/car${i}.glb`, 1.84, 4.58, 1.5) })), { value: "lamp", symbol: glb("/scen3d/lamp.glb", 1.84, .32, 7) }, { value: "ger", symbol: glb("/symbols/ger.glb", 6.2, 6.2, 3.75) }],
  visualVariables: [{ type: "size", field: "h", axis: "height", valueUnit: "meters" }, { type: "size", axis: "width", valueUnit: "meters", valueExpression: "Decode($feature.k, 'ger', $feature.h * 1.667, 'lamp', 1.84, 1.84)" }, { type: "size", axis: "depth", valueUnit: "meters", valueExpression: "Decode($feature.k, 'ger', $feature.h * 1.667, 'lamp', .32, 4.58)" }, { type: "rotation", field: "rot" }] });
