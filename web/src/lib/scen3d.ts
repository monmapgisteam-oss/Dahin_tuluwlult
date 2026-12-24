// Хувилбарын шинэ барилгын 3D загвар: цонхтой фасад, 1-р давхрын үйлчилгээ, хавтгай дээвэр (analysis/10_scen3d.py → /scen3d/bld.json).
// Давхрын тохируулга өөрчлөгдөх бүрд вэб дээр дахин угсарна (суурийн түвшин DTM-ээс).
import { SCEN_ROLE } from "./planSymbols";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type SB = { s: string; /** талбай: A | B */ t: string; role: string; fl: number; com: number; g0: number; gb: number; rings: { xy: number[]; len: number[] }[]; pts: number[]; tri: number[] };
type Data = { origin: [number, number]; floorH: number; b: SB[] };
export type ScenOpt3 = { id: string; site: string; floorDelta: number };

const SHOP_H = 4.2;
const TINT: Record<string, number[][]> = {
  res: [[233, 220, 195], [228, 226, 220], [224, 207, 180], [217, 190, 166], [207, 214, 196], [214, 220, 228]],
  school: [[226, 196, 128]], kinder: [[230, 176, 196]],
};
const ROOF = Object.fromEntries(Object.entries(SCEN_ROLE).map(([role, { color }]) => [
  role, [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)),
]));
const BAY: Record<string, number> = { res: 6.8, shop: 5.2, civic: 3.6 };     // нэг зургийн өргөн, м (res: цонх + тагт)
let dataP: Promise<Data | null> | null = null;
const load = () => (dataP ??= fetch("/scen3d/plans.json").then((r) => (r.ok ? (r.json() as Promise<Data>) : null)).catch(() => null));
let mods: Any[] | null = null, mats: Record<string, Any> | null = null;

export async function buildScenMesh(o: ScenOpt3): Promise<Any | null> {
  const d = await load(); if (!d) return null;
  mods ??= (await Promise.all([import("@arcgis/core/geometry/Mesh"), import("@arcgis/core/geometry/support/MeshComponent"), import("@arcgis/core/geometry/support/MeshMaterial"),
    import("@arcgis/core/geometry/support/MeshTexture"), import("@arcgis/core/Graphic")])).map((x) => x.default) as Any[];
  const [Mesh, MeshComponent, MeshMaterial, MeshTexture, Graphic] = mods;
  mats ??= { flat: new MeshMaterial({ doubleSided: true, color: [255, 255, 255] }),
    res: new MeshMaterial({ doubleSided: true, colorTexture: new MeshTexture({ url: "/scen3d/wall_res.png", wrap: "repeat" }) }),
    shop: new MeshMaterial({ doubleSided: true, colorTexture: new MeshTexture({ url: "/scen3d/wall_shop.png", wrap: "repeat" }) }),
    civic: new MeshMaterial({ doubleSided: true, colorTexture: new MeshTexture({ url: "/bmesh/wall_civic.png", wrap: "repeat" }) }) };
  const P: number[] = [], U: number[] = [], C: number[] = [], F: Record<string, number[]> = { flat: [], res: [], shop: [], civic: [] };
  const [ox, oy] = d.origin; let nv = 0, k = 0;
  const vert = (x: number, y: number, z: number, u: number, v: number, c: number[]) => { P.push(x + ox, y + oy, z); U.push(u, v); C.push(c[0], c[1], c[2], 255); return nv++; };
  for (const b of d.b) {
    if (b.s !== o.id || b.t !== o.site) continue;
    k++;
    const fl = b.role === "res" ? Math.max(2, b.fl + o.floorDelta) : b.fl, com = Math.min(b.com, fl - 1);
    const z1 = b.g0 + com * SHOP_H, top = z1 + (fl - com) * d.floorH + 0.5;
    const tint = TINT[b.role] ?? TINT.res, sh = 0.92 + ((k * 37) % 16) / 100, wc = tint[(k * 7) % tint.length].map((v) => Math.min(255, v * sh)), rc = (ROOF[b.role] ?? ROOF.res).map((v) => Math.min(255, v * sh));
    // дээвэр
    const base = nv; for (let i = 0; i < b.pts.length; i += 2) vert(b.pts[i], b.pts[i + 1], top, 0, 0, rc);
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
      band(upper, x0, y0, x1, y1, z1, top, L, fl - com, false);
    }
  }
  if (!nv) return null;
  const mesh = new Mesh({ spatialReference: { wkid: 3857 }, vertexAttributes: { position: new Float64Array(P), uv: new Float32Array(U), color: new Uint8Array(C) },
    components: Object.entries(F).filter(([, f]) => f.length).map(([m, f]) => new MeshComponent({ faces: new Uint32Array(f), shading: "flat", material: mats![m] })) });
  return new Graphic({ geometry: mesh, symbol: { type: "mesh-3d", symbolLayers: [{ type: "fill" }] } as Any });
}

/** Модны тэмдэг: Esri-ийн low-poly ургамлын загвар; татаж чадахгүй бол энгийн хэлбэр. */
export async function treeSymbols(): Promise<Record<string, Any>> {
  const WebStyleSymbol = (await import("@arcgis/core/symbols/WebStyleSymbol")).default as Any;
  const prim = (primitive: string, color: number[]) => ({ type: "point-3d", symbolLayers: [{ type: "object", resource: { primitive }, material: { color }, width: 4, depth: 4, height: 8, anchor: "bottom" }] });
  const pick = async (names: string[], fb: Any, tint: number[]) => {
    for (const name of names) { try { const s = await new WebStyleSymbol({ name, styleName: "EsriLowPolyVegetationStyle" }).fetchSymbol();
      const l = s.symbolLayers.getItemAt(0); if (l) l.material = { color: tint, colorMixMode: "multiply" };      // цайвар загварыг гүн ногоон болгоно
      return s; } catch { /* дараагийн нэр */ } }
    return fb;
  };
  const [dec, pop, con] = await Promise.all([pick(["Ulmus", "Acer", "Fraxinus", "Tilia", "Quercus"], prim("sphere", [96, 140, 74]), [150, 190, 120]), pick(["Populus", "Betula", "Salix"], prim("sphere", [120, 156, 84]), [165, 195, 125]),
    pick(["Larix", "Picea", "Pinus", "Abies"], prim("cone", [62, 110, 72]), [130, 175, 125])]);
  return { dec, pop, con };
}
