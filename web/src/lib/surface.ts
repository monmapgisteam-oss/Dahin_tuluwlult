// SceneView-д зөвхөн DTM газрын өндрийг ашиглана. 3D загварын доор түүнийг
// бага зэрэг доошлуулж, захыг дэлхийн өндрийн загвартай уусгана.
type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Хувилбарын горим: сонгосон талбайн (zone.bin: 1-ийн бит = A, 2-ын бит = B) төлөвлөх газарт хуучин барилгын өндрийг хасна. null = одоогийн байдал. */
export type SurfaceClear = "A" | "B" | null;
/** Серверийн 3D mesh-ийн хамрах талбай: хүрээ + хилийн полигон (EPSG:3857), газрыг доошлуулах хэмжээ (м) */
export type MeshHole = { ext: number[]; rings: number[][][]; drop: number };
let holeMask: { key: string; mask: Uint8Array } | null = null;
/** Полигоныг бүсийн торд (1.5 м) буулгана: мөр бүрд огтлолцлын хос хооронд 1; захаас нэг нүд дотогш агшаана. */
function rasterHole(h: MeshHole, m: Meta, w: number, ht: number) {
  const key = `${h.ext.join()}|${h.rings.length}|${h.rings[0]?.length}`;
  if (holeMask?.key === key) return holeMask.mask;
  const a = new Uint8Array(w * ht);
  const j0 = Math.max(0, Math.floor((m.y1 - h.ext[3]) / m.mid)), j1 = Math.min(ht - 1, Math.ceil((m.y1 - h.ext[1]) / m.mid));
  for (let j = j0; j <= j1; j++) {
    const y = m.y1 - (j + .5) * m.mid, xs: number[] = [];
    for (const r of h.rings) for (let i = 0, n = r.length, k = n - 1; i < n; k = i++) {
      const [x1, y1] = r[i], [x2, y2] = r[k];
      if ((y1 > y) !== (y2 > y)) xs.push(x1 + (y - y1) / (y2 - y1) * (x2 - x1));
    }
    xs.sort((p, q) => p - q);
    for (let s = 0; s + 1 < xs.length; s += 2) {
      const i0 = Math.max(0, Math.ceil((Math.max(xs[s], h.ext[0]) - m.x0) / m.mid - .5)), i1 = Math.min(w - 1, Math.floor((Math.min(xs[s + 1], h.ext[2]) - m.x0) / m.mid - .5));
      for (let i = i0; i <= i1; i++) a[j * w + i] = 1;
    }
  }
  const mask = new Uint8Array(w * ht);
  for (let j = 1; j < ht - 1; j++) for (let i = 1, k = j * w + 1; i < w - 1; i++, k++) mask[k] = a[k] & a[k - 1] & a[k + 1] & a[k - w] & a[k + w];
  holeMask = { key, mask };
  return mask;
}
type Meta = { x0: number; y1: number; lo: number; nx: number; ny: number; mid: number; ext: number[] };
type Data = { m: Meta; base: Float32Array; w: Uint8Array };

const WORLD = "https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer";
const N = 257;
let dataP: Promise<Data | null> | null = null;
let zoneP: Promise<Uint8Array> | null = null;

const bin = (u: string) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u} ${r.status}`); return r.arrayBuffer(); });
function load(): Promise<Data | null> {
  return (dataP ??= (async () => {
    const r = await fetch("/surface/meta.json"); if (!r.ok) return null;
    const m = (await r.json()) as Meta;
    const [b, w] = await Promise.all([bin("/surface/base.bin"), bin("/surface/w.bin")]);
    return { m, base: new Float32Array(b), w: new Uint8Array(w) };
  })().catch((e) => { console.warn("[surface]", e); return null; }));
}

/** Дахин төлөвлөх бүсэд mesh тайрагддаг тул тэнд газрыг доошлуулахгүй. */
export async function createTerrainLayer(mesh?: MeshHole, clear: SurfaceClear = null): Promise<Any | null> {
  const d = await load(); if (!d) return null;
  const [Base, ElevationLayer, Extent] = (await Promise.all([import("@arcgis/core/layers/BaseElevationLayer"), import("@arcgis/core/layers/ElevationLayer"), import("@arcgis/core/geometry/Extent")])).map((x) => x.default) as Any[];
  const { m, base, w: W8 } = d;
  const zone = mesh && clear ? await (zoneP ??= bin("/surface/zone.bin").then(b => new Uint8Array(b))) : null;
  const kMid = m.lo / m.mid, zw = m.nx * kMid, zh = m.ny * kMid;
  const bit = clear === "B" ? 2 : 1;
  const worldCache = new Map<string, Promise<Any>>();
  const hole = mesh ? rasterHole(mesh, m, zw, zh) : null;
  const inMesh = (x: number, y: number) => {
    if (!hole) return false;
    const i = Math.floor((x - m.x0) / m.mid), j = Math.floor((m.y1 - y) / m.mid);
    return i >= 0 && j >= 0 && i < zw && j < zh && hole[j * zw + i] === 1;
  };
  /** тэгшилсэн (mesh тайрсан) бүс эсвэл түүний захын нүд → газрыг доошлуулахгүй */
  const nearCleared = (zx: number, zy: number) => {
    if (!zone || !clear) return false;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const x = zx + i, y = zy + j;
      if (x < 0 || y < 0 || x >= zw || y >= zh) continue;
      if (zone[y * zw + x] & bit) return true;
    }
    return false;
  };

  const Surface = Base.createSubclass({
    load(this: Any) { this._world = new ElevationLayer({ url: WORLD }); this.addResolvingPromise(this._world.load()); },
    /** Дэлхийн загварын хавтан — энэ түвшинд байхгүй бол дээд түвшнийхээс */
    _worldTile(this: Any, level: number, row: number, col: number, res: number, signal?: AbortSignal) {
      const lods = this._world.tileInfo.lods as { level: number; resolution: number }[];
      let lod = lods[lods.length - 1];
      for (const l of lods) if (l.resolution <= res * 1.01) { lod = l; break; }
      const s = Math.max(0, Math.round(Math.log2(lod.resolution / res)));
      const ar = row >> s, ac = col >> s, id = `${lod.level}/${ar}/${ac}`;
      let p = worldCache.get(id) as Promise<Any> | undefined;
      if (!p) {
        const q: Promise<Any> = this._world.fetchTile(lod.level, ar, ac, { noDataValue: 0, signal });
        worldCache.set(id, q); q.catch(() => worldCache.delete(id)); p = q;
        if (worldCache.size > 80) worldCache.delete(worldCache.keys().next().value as string);
      }
      return (p as Promise<Any>).then((t: Any) => ({ t, s, ox: col - (ac << s), oy: row - (ar << s) }));
    },
    async fetchTile(this: Any, level: number, row: number, col: number, options?: { signal?: AbortSignal }) {
      const [xmin, , xmax, ymax] = this.getTileBounds(level, row, col) as number[];
      const res = (xmax - xmin) / 256, out = new Float32Array(N * N);
      // 1) жин (DTM-ийн хамрах хүрээ) ба DTM — бүдүүн тор, bilinear
      const wt = new Float32Array(N * N); let wmin = 1, wmax = 0;
      for (let j = 0; j < N; j++) {
        const fy = (m.y1 - (ymax - j * res)) / m.lo - 0.5, y0 = Math.floor(fy), ty = fy - y0;
        for (let i = 0; i < N; i++) {
          const fx = (xmin + i * res - m.x0) / m.lo - 0.5, x0 = Math.floor(fx), k = j * N + i;
          if (x0 < 0 || y0 < 0 || x0 >= m.nx - 1 || y0 >= m.ny - 1) { wt[k] = 0; wmin = 0; continue; }
          const tx = fx - x0, a = y0 * m.nx + x0, b = a + m.nx;
          const ww = ((W8[a] * (1 - tx) + W8[a + 1] * tx) * (1 - ty) + (W8[b] * (1 - tx) + W8[b + 1] * tx) * ty) / 255;
          wt[k] = ww; if (ww < wmin) wmin = ww; if (ww > wmax) wmax = ww;
          if (ww > 0) out[k] = (base[a] * (1 - tx) + base[a + 1] * tx) * (1 - ty) + (base[b] * (1 - tx) + base[b + 1] * tx) * ty;
        }
      }
      // 2) серверийн mesh-ийн доор газрыг доошлуулна — газар mesh-ийг цоолж гарахгүй
      if (mesh && wmax > 0 && xmax > mesh.ext[0] && xmin < mesh.ext[2] && ymax > mesh.ext[1] && ymax - 256 * res < mesh.ext[3]) {
        for (let j = 0; j < N; j++) {
          const my = ymax - j * res, zy = Math.floor((m.y1 - my) / m.mid);
          for (let i = 0; i < N; i++) {
            const mx = xmin + i * res; if (!inMesh(mx, my)) continue;
            if (!nearCleared(Math.floor((mx - m.x0) / m.mid), zy)) out[j * N + i] -= mesh.drop;
          }
        }
      }
      // 3) захын уусгалт — дэлхийн өндрийн загвартай
      if (wmin < 0.999) {
        const { t, s, ox, oy } = await this._worldTile(level, row, col, res, options?.signal);
        const f = 1 / (1 << s), v = t.values as Float32Array, tw = t.width as number;
        for (let j = 0; j < N; j++) {
          const gy = Math.min(tw - 1.001, (oy + j / 256) * f * (tw - 1)), y0 = Math.floor(gy), ty = gy - y0;
          for (let i = 0; i < N; i++) {
            const k = j * N + i; if (wt[k] >= 0.999) continue;
            const gx = Math.min(tw - 1.001, (ox + i / 256) * f * (tw - 1)), x0 = Math.floor(gx), tx = gx - x0, a = y0 * tw + x0;
            const wv = (v[a] * (1 - tx) + v[a + 1] * tx) * (1 - ty) + (v[a + tw] * (1 - tx) + v[a + tw + 1] * tx) * ty;
            out[k] = wt[k] * out[k] + (1 - wt[k]) * wv;
          }
        }
      }
      if (options?.signal?.aborted) throw new DOMException("Aborted", "AbortError");     // цуцлагдсан хүсэлтэд хариу буцаахгүй
      return { values: out, width: N, height: N, noDataValue: -9999 };
    },
  });
  return new Surface({ id: "dtm", title: "DTM", fullExtent: new Extent({ xmin: m.ext[0], ymin: m.ext[1], xmax: m.ext[2], ymax: m.ext[3], spatialReference: { wkid: 3857 } }) });
}
