// Одоо байгаа барилгын 3D загвар: дээврийн хэлбэр DSM-ээс, дээврийн зураг ортофотоноос, хана босоо (analysis/09_bmesh.py → /bmesh).
// Бүлэг бүр нэг Mesh график: "0" = үлдэх барилга, "1" = чөлөөлөх барилга (хувилбарт нуугдана; analysis/plan_surface.py).
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Comp = { mat: string; start: number; count: number };
type Meta = { origin: [number, number]; verts: number; groups: Record<string, Comp[]>; pages: number; count: number };

const bin = (u: string) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u} ${r.status}`); return r.arrayBuffer(); });

export async function loadBuildingMeshes(): Promise<Record<string, Any> | null> {
  const r = await fetch("/bmesh/meta.json"); if (!r.ok) return null;
  const m = (await r.json()) as Meta;
  const [pb, ub, cb, ib] = await Promise.all(["pos", "uv", "col", "idx"].map((n) => bin(`/bmesh/${n}.bin`)));
  const pos = new Float32Array(pb), uv = new Float32Array(ub), col = new Uint8Array(cb), idx = new Uint32Array(ib);
  const [Mesh, MeshComponent, MeshMaterial, MeshTexture, Graphic] = (await Promise.all([import("@arcgis/core/geometry/Mesh"), import("@arcgis/core/geometry/support/MeshComponent"),
    import("@arcgis/core/geometry/support/MeshMaterial"), import("@arcgis/core/geometry/support/MeshTexture"), import("@arcgis/core/Graphic")])).map((x) => x.default) as Any[];
  const tex = new Map<string, Any>();
  const material = (mat: string) => {
    if (mat === "flat") { if (!tex.has(mat)) tex.set(mat, new MeshMaterial({ doubleSided: true, color: [255, 255, 255] })); return tex.get(mat); }
    if (!tex.has(mat)) tex.set(mat, new MeshMaterial({ doubleSided: true, colorTexture: mat.startsWith("atlas")
      ? new MeshTexture({ url: `/bmesh/${mat}.webp` }) : new MeshTexture({ url: `/bmesh/${mat}.png`, wrap: "repeat" }) }));
    return tex.get(mat);
  };
  const out: Record<string, Any> = {};
  for (const [g, comps] of Object.entries(m.groups)) {
    // бүлгийн ашигласан оройг шинээр дугаарлана (бүлэг бүр өөрийн оройн массивтай)
    const remap = new Int32Array(m.verts).fill(-1); let n = 0;
    for (const c of comps) for (let i = c.start; i < c.start + c.count; i++) { const v = idx[i]; if (remap[v] < 0) remap[v] = n++; }
    const P = new Float64Array(n * 3), U = new Float32Array(n * 2), C = new Uint8Array(n * 4);
    for (let v = 0; v < m.verts; v++) { const k = remap[v]; if (k < 0) continue;
      P[k * 3] = pos[v * 3] + m.origin[0]; P[k * 3 + 1] = pos[v * 3 + 1] + m.origin[1]; P[k * 3 + 2] = pos[v * 3 + 2];
      U[k * 2] = uv[v * 2]; U[k * 2 + 1] = uv[v * 2 + 1]; C.set(col.subarray(v * 4, v * 4 + 4), k * 4); }
    const mesh = new Mesh({ spatialReference: { wkid: 3857 }, vertexAttributes: { position: P, uv: U, color: C },
      components: comps.map((c) => { const f = new Uint32Array(c.count); for (let i = 0; i < c.count; i++) f[i] = remap[idx[c.start + i]];
        return new MeshComponent({ faces: f, shading: "flat", material: material(c.mat) }); }) });
    out[g] = new Graphic({ geometry: mesh, symbol: { type: "mesh-3d", symbolLayers: [{ type: "fill" }] } as Any });
  }
  return out;
}
