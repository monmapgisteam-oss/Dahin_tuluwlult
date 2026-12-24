/** Project terrain shared by the soil and wind simulations. North-first EPSG:3857. */
export type Dem = { x0: number; y1: number; res: number; w: number; h: number; z: Float32Array };

let demP: Promise<Dem | null> | undefined;
async function loadDem(): Promise<Dem | null> {
  const [meta, raster] = await Promise.all([fetch("/flood/meta.json"), fetch("/flood/dem.f32")]);
  if (!meta.ok || !raster.ok) throw Error("DEM unavailable");
  const m = await meta.json(), z = new Float32Array(await raster.arrayBuffer());
  const res = m.res * m.demF;
  if (!(res > 0) || !z.length || z.length !== m.demW * m.demH) throw Error("Invalid DEM");
  return { z, x0: m.x0, y1: m.y1, res, w: m.demW, h: m.demH };
}

export function projectDem() {
  return demP ??= loadDem().catch(() => { demP = undefined; return null; });
}
