import type SceneView from "@arcgis/core/views/SceneView";
import { AIR_SCALE, type AirScene } from "./appearance";
import { briggsRural, downwind, windAt } from "./dispersion";
import type { Stove } from "./fields";
import { HOUSE_FLUE } from "./stoveHouses";

// analysis/11_ger_model.py, ger.glb: local +X points east, Y is up. The
// skirt goes 0.45 m underground. The nominal 3.75 m symbol height includes it.
const GER_FLUE = { east: .24, height: 3.30, bore: .132 };
type XY = { x: number; y: number };
export type HouseCenters = ReadonlyMap<number, XY & { floors: number }>;

// Service centroids have more precision than the exported household positions.
// Match only the same ger, once per source, and keep the PM coordinates intact.
export function gerLocator(centers: readonly XY[]) {
  const cache = new WeakMap<Stove, XY>();
  return (s: Stove) => {
    const cached = cache.get(s);
    if (cached) return cached;
    const x = s.x / AIR_SCALE, y = s.y / AIR_SCALE;
    let nearest = { x, y }, distance2 = (.5 / AIR_SCALE) ** 2;
    for (const c of centers) {
      const d2 = (c.x - x) ** 2 + (c.y - y) ** 2;
      if (d2 < distance2) { nearest = c; distance2 = d2; }
    }
    cache.set(s, nearest);
    return nearest;
  };
}

// Visual trajectories in local metres. The ground-level PM field and exposure
// statistics are kept separate from this illustrative vertical distribution.
export function plumeRise(age: number, speed: number, lift: number) {
  // Vertical momentum dissipates while horizontal velocity approaches the wind.
  return {
    along: speed * (age - 2 * (1 - Math.exp(-age / 2))),
    up: lift * (1 - Math.exp(-age / 6)) + Math.sqrt(age) * .9,
  };
}

const TILE = 96, COUNT = 12;
let atlas: HTMLCanvasElement | undefined;

// A small, repeatable bank of billows. Vary light and opacity inside every
// translucent volume element so overlapping samples merge into a continuous cloud.
function smokeAtlas() {
  if (atlas) return atlas;
  const canvas = document.createElement("canvas");
  canvas.width = TILE; canvas.height = TILE * COUNT;
  const ctx = canvas.getContext("2d")!, image = ctx.createImageData(canvas.width, canvas.height);
  let seed = 137;
  const noise = Float32Array.from({ length: 256 * 256 }, () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  });
  const at = (x: number, y: number) => noise[(x & 255) + ((y & 255) << 8)];
  const sample = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j;
    const a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
    return (1 - b) * ((1 - a) * at(i, j) + a * at(i + 1, j)) +
      b * ((1 - a) * at(i, j + 1) + a * at(i + 1, j + 1));
  };
  for (let i = 0; i < image.data.length; i += 4) {
    const x = (i / 4) % TILE, y = Math.floor(i / 4 / TILE);
    const u = (x + .5) / TILE - .5, v = (y % TILE + .5) / TILE - .5;
    const envelope = Math.max(0, 1 - 4 * (u * u + v * v));
    if (!envelope) continue;
    const curl = sample(x / 18, y / 20);
    const roll = sample(x / 9 + curl, y / 8 - curl);
    const detail = sample(x / 4 + roll, y / 4 + curl) + .55 * sample(x / 1.8, y / 1.9);
    const density = .63 * curl + .35 * roll + .16 * detail;
    const light = 99 - 43 * density - 92 * v + 13 * detail;
    image.data[i] = light + 10; image.data[i + 1] = light + 4; image.data[i + 2] = light;
    image.data[i + 3] = 247 * envelope ** 2 * Math.max(0, .79 + density);
  }
  ctx.putImageData(image, 0, 0);
  return atlas = canvas;
}

type Origin = { sx: number; sy: number; depth: number; px: number; seed: number };
type Emitter = Origin & { bore: number; length: number; lift: number; width: number; intensity: number; terrainRise: number };
type Haze = Origin & { opacity: number; span: number };

/** Project anchored emitters once per view change. Keep perspective depth
 * for each one so a leaning plume foreshortens as the camera orbits it. */
export function projectVolume(view: SceneView, scene: AirScene, smoke: boolean,
  locate?: ReturnType<typeof gerLocator>, houseCenters?: HouseCenters) {
  if (!view.ready || !view.container || !view.groundView) return;
  const terrain = view.groundView.elevationSampler;
  if (!terrain) return;
  const { grid, field, wind, rate, sources } = scene;
  const [dx, dy] = downwind(wind.sector), speed = windAt(wind.u10, wind.wake.H, wind.cls);
  const { width, height, camera } = view;
  const pt = camera.position.clone();
  const tilt = camera.tilt * Math.PI / 180, heading = camera.heading * Math.PI / 180;
  const ct = Math.cos(tilt), st = Math.sin(tilt), ch = Math.cos(heading), sh = Math.sin(heading);
  const focal = Math.hypot(width, height) / (2 * Math.tan(camera.fov * Math.PI / 360));
  const eye = camera.position;
  const altitude = eye.z ?? NaN;
  if (!Number.isFinite(altitude)) return;
  const right = dx * ch - dy * sh, forward = dx * sh + dy * ch;
  const emitters: Emitter[] = [], haze: Haze[] = [];

  // At a low camera angle an intervening wall or hillside may hide a stove.
  // Keep its contribution to the neighbourhood haze, but don't paint a jet
  // onto the visible wall. Sample once per projected outlet, never per puff.
  function obscured(o: Origin) {
    if (camera.tilt < 58 || o.px < 2 || o.sx < 0 || o.sx >= width || o.sy < 0 || o.sy >= height) return false;
    const hit = view.toMap({ x: o.sx, y: o.sy });
    if (!hit || hit.z == null || !Number.isFinite(hit.z)) return false;
    const depth = ((hit.x - eye.x) * sh + (hit.y - eye.y) * ch) * AIR_SCALE * st + (altitude - hit.z) * ct;
    return depth > 0 && depth < o.depth - Math.max(.35, o.depth * .002);
  }

  function origin(x: number, y: number, z: number, radius: number, seed: number) {
    const east = (x - eye.x) * AIR_SCALE, north = (y - eye.y) * AIR_SCALE;
    const depth = (east * sh + north * ch) * st + (altitude - z) * ct;
    if (!(depth > 1)) return;
    const px = focal / depth, pad = radius * px;
    pt.x = x; pt.y = y; pt.z = z;
    const screen = view.toScreen(pt);
    if (!screen || screen.x < -pad || screen.x > width + pad || screen.y < -pad || screen.y > height + pad) return;
    return { sx: screen.x, sy: screen.y, depth, px, seed };
  }

  for (const s of sources) {
    const house = !s.ger && s.bid != null ? houseCenters?.get(s.bid) : undefined;
    // A filtered or still-loading roof must not leave a floating jet or pin.
    if (houseCenters && !s.ger && !house) continue;
    const center = house ?? (s.ger && locate ? locate(s) : { x: s.x / AIR_SCALE, y: s.y / AIR_SCALE });
    const ground = terrain.elevationAt(center.x, center.y);
    if (!Number.isFinite(ground) || ground === terrain.noDataValue) continue;
    // SceneView samples elevation at the object's base, not under its offset chimney.
    const y = center.y;
    const x = center.x + (s.ger ? GER_FLUE.east * Math.cosh(y / 6378137) : 0);
    const height = s.ger ? GER_FLUE.height : house
      ? (house.floors === 2 ? HOUSE_FLUE.double : HOUSE_FLUE.single) : wind.wake.H;
    const bore = s.ger ? GER_FLUE.bore : house ? HOUSE_FLUE.bore : 0;
    const seed = Math.abs(Math.floor(s.x * 13 + s.y * 37));
    const length = 48 + Math.min(52, speed * 16) + seed % 47;
    const o = origin(x, y, ground + height, length + 24, seed);
    if (!o || (bore > 0 && obscured(o))) continue;
    const end = smoke ? terrain.elevationAt(x + dx * length / AIR_SCALE, y + dy * length / AIR_SCALE) : ground;
    const terrainRise = Number.isFinite(end) && end !== terrain.noDataValue ? Math.max(0, end - ground) : 0;
    const lift = (15 + seed % 15) / (1 + .12 * speed);
    const intensity = 1 - Math.exp(-s.q * rate / .005);
    emitters.push({ ...o, bore, length, terrainRise, lift, intensity, width: briggsRural(wind.cls, length).sy });
  }

  // The broad advected haze uses mass-weighted horizontal positions from the
  // calculated plume. Vary height to avoid an artificial sheet on the terrain.
  if (smoke && field.max > 0) {
    const { nx, ny, cell, x0, y0 } = grid;
    const stride = 4, span = cell * stride;
    for (let j = 0; j < ny; j += stride) for (let i = 0; i < nx; i += stride) {
      let weight = 0, cx = 0, cy = 0;
      for (let y = j; y < Math.min(ny, j + stride); y++) for (let x = i; x < Math.min(nx, i + stride); x++) {
        const mass = field.values[y * nx + x];
        weight += mass; cx += mass * (x + .5); cy += mass * (y + .5);
      }
      const concentration = weight / (stride * stride);
      if (concentration < 1) continue;
      const x = (x0 + cx / weight * cell) / AIR_SCALE, y = (y0 + cy / weight * cell) / AIR_SCALE;
      const ground = terrain.elevationAt(x, y);
      if (!Number.isFinite(ground) || ground === terrain.noDataValue) continue;
      const seed = (Math.imul(i + 9, 1274126177) ^ Math.imul(j + 3, 374761393)) >>> 0;
      const o = origin(x, y, ground + 17 + seed % 27, span * 3, seed);
      if (o) haze.push({ ...o, span, opacity: 1 - Math.exp(-concentration / 118) });
    }
  }
  emitters.sort((a, b) => b.depth - a.depth);
  haze.sort((a, b) => b.depth - a.depth);
  return { emitters, haze, width, height, speed, ct, st, right, forward };
}

export function paintVolume(ctx: CanvasRenderingContext2D, volume: NonNullable<ReturnType<typeof projectVolume>>,
  time: number, haze: CanvasRenderingContext2D) {
  const image = smokeAtlas();
  const { width, height, ct, st, right, forward, speed } = volume;

  // Distances are integrated along wind, across wind and upwards. The local
  // perspective correction is relative to each ArcGIS-projected world anchor.
  function billow(target: CanvasRenderingContext2D, o: Origin, along: number, across: number, up: number,
    size: number, alpha: number, tile: number) {
    const fwd = forward * along - right * across;
    const dz = st * fwd - ct * up;
    const depth = o.depth + dz;
    if (depth < 3 || alpha < .004) return;
    const px = o.px * o.depth / depth;
    const x = o.sx + (right * along + forward * across) * px - (o.sx - width / 2) * dz / depth;
    const y = o.sy - (ct * fwd + st * up) * px - (o.sy - height / 2) * dz / depth;
    const d = px * size;
    if (x < -d || y < -d || x > width + d || y > height + d) return;
    target.globalAlpha = alpha;
    target.drawImage(image, 0, (tile % COUNT) * TILE, TILE, TILE, x - d * .5, y - d * .43, d, d * .86);
  }

  // The broad, soft layer has high overdraw. Composite at half CSS resolution
  // before adding sharp individual plumes and chimney markers at device scale.
  const w = Math.ceil(width / 2), h = Math.ceil(height / 2);
  if (haze.canvas.width !== w || haze.canvas.height !== h) {
    haze.canvas.width = w;
    haze.canvas.height = h;
  }
  haze.setTransform(w / width, 0, 0, h / height, 0, 0);
  haze.clearRect(0, 0, width, height);
  for (const o of volume.haze) {
    const t = (time * speed * .035 + (o.seed % 503) / 503) % 1;
    const opacity = o.opacity * .28 * (.46 + .54 * (1 - st * st)) * Math.min(1, o.depth / 1100);
    // Stagger two overlapping parcels so there is never a synchronized reset.
    for (let layer = 0; layer < 2; layer++) {
      const age = (t + layer * .5) % 1;
      const f = Math.sin(Math.PI * age);
      billow(haze, o, (age - .5) * o.span * 1.25, (o.seed % 37 - 18) * Math.sin(age * 5),
        (age - .5) * 24, o.span * (3.2 + age), opacity * f * f, (o.seed >>> 5) + layer);
    }
  }
  if (volume.haze.length) ctx.drawImage(haze.canvas, 0, 0, width, height);
  for (const o of volume.emitters) {
    const lifetime = o.length / speed + 2;
    const angle = ((o.seed % 101) / 100 - .5) * .23;
    if (o.bore > 0 && o.px > 1) {
      // At street level the flue is only a few pixels wide. Sample densely at
      // its lip, increasing spacing as the smoke entrains air and expands.
      const count = Math.min(96, Math.round(36 + o.px * 3));
      const range = Math.log1p(lifetime / .14);
      const phase = o.seed % 521;
      for (let i = count - 1; i >= 0; i--) {
        const age = .14 * Math.expm1(range * i / count);
        const t = age / lifetime;
        const along = speed * (age - 2 * (1 - Math.exp(-age / 2)));
        const up = o.lift * (1 - Math.exp(-age / 6)) + .9 * (Math.sqrt(age + .25) - .5);
        // Advect the curls with the flow. All displacement is zero at the mouth,
        // including when a frame is paused or the playback rate changes.
        const a = age - time;
        const roll = Math.sin(phase + 2.3 * a) + .48 * Math.sin(phase * .3 + 5.6 * a);
        const curl = Math.sin(phase * .7 + 3.1 * a) + .32 * Math.cos(phase + 8.5 * a);
        const spread = .48 * up + (.18 + .5 * o.width / o.length) * along;
        const size = o.bore * 1.8 + spread * (1 + .16 * roll);
        const sway = Math.min(2.8, .16 * spread) * Math.min(1, age * 2);
        const rise = up + t * o.terrainRise + .45 * sway * roll;
        const across = angle * along + sway * curl;
        const alpha = Math.min(.82, o.intensity * (88 / count) * (.12 + .43 / (1 + .55 * up))
          * (1 - t) ** 1.5 * (1 + .2 * curl));
        billow(ctx, o, along + .65 * sway * roll, across, rise, size, alpha, o.seed + i);
      }
      continue;
    }
    // Extra overlapping samples for close stacks; conserve opacity across LODs.
    const count = Math.min(42, Math.max(15, Math.ceil(o.px * o.length / 8)));
    const phase = time * 6 / lifetime + (o.seed % 503) / 503;
    const start = Math.floor(phase * count), fraction = phase * count - start;
    for (let i = count - 1; i >= 0; i--) {
      const a = (i + fraction) / count;
      const t = a * a;
      const { along, up } = plumeRise(t * lifetime, speed, o.lift);
      const id = o.seed + start - i;
      const swirl = 2.7 * Math.sin(id * .71 + t * 4.5) + 1.4 * Math.cos(id * 1.44 + t * 2.2);
      const across = angle * along + swirl * Math.sqrt(t);
      const rise = up + t * o.terrainRise + swirl * t;
      const size = 4.2 + (34 + o.width * 1.65) * Math.pow(t, .77);
      const alpha = o.intensity * (8 / count) * Math.min(1, a * 17) * (1 - t) ** 1.5;
      billow(ctx, o, along, across, rise, size, alpha, Math.abs(id));
    }
  }
  ctx.globalAlpha = 1;
}
