import type SceneView from "@arcgis/core/views/SceneView";
import type MapView from "@arcgis/core/views/MapView";
import { watch } from "@arcgis/core/core/reactiveUtils";
import { AIR_SCALE, makeRaster, makeWisps, visibleStacks, type AirMapScene, type AirScene, type StoveLayers } from "./appearance";
import type { CalmScene } from "./calm";
import { downwind, windAt } from "./dispersion";
import { gerLocator, paintVolume, projectVolume, type HouseCenters } from "./volume";
import type { When } from "./fields";
import type { AirState } from "./airStore";

type Frame = Record<When, AirMapScene | null> & { air: AirState };
type Listener = (scene: AirMapScene | null, air?: AirState) => void;
let frame: Frame | null = null;
const listeners = new Set<() => void>();

export function publishAir(next: Frame | null) {
  frame = next;
  listeners.forEach(f => f());
}

// Share calculated fields across synchronized map views. Each view only draws its own period.
export function observeAir(side: When | undefined, draw: Listener) {
  const notify = () => draw(frame?.[side ?? frame.air.when] ?? null, frame?.air);
  listeners.add(notify);
  notify();
  return () => { listeners.delete(notify); };
}

type View = MapView | SceneView;
type Stack = { sx: number; sy: number; len: number; heading: number; seed: number; q: number };

// Anchor the peak marker to the same cell centre as the map and hover value.
function markPeak(ctx: CanvasRenderingContext2D, view: View, { field, hotspot }: CalmScene, dpr: number) {
  if (!hotspot || !view.center) return;
  const p = view.center.clone();
  p.x = hotspot.x;
  p.y = hotspot.y;
  if (view.type === "3d") {
    const ground = view.groundView?.elevationSampler;
    if (!ground) return;
    const z = ground.elevationAt(p.x, p.y);
    if (!Number.isFinite(z) || z === ground.noDataValue) return;
    p.z = z;
  }
  const pt = view.toScreen(p);
  if (!pt || pt.x < 0 || pt.x > view.width || pt.y < 0 || pt.y > view.height) return;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.translate(pt.x, pt.y);
  ctx.fillStyle = "#161f33";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, 6, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, 2, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill();
  ctx.font = "600 12px system-ui";
  const label = ["Оргил", hotspot.unit, field.max.toFixed(1)].filter(Boolean).join(" · ");
  const half = Math.ceil(ctx.measureText(label).width / 2) + 10;
  const dx = Math.max(half + 4 - pt.x, Math.min(0, view.width - half - 4 - pt.x));
  const dy = pt.y > 41 ? -25 : 25;
  ctx.beginPath(); ctx.roundRect(dx - half, dy - 12, half * 2, 24, 8);
  ctx.fillStyle = "#141d30f2"; ctx.fill();
  ctx.lineWidth = 1; ctx.stroke();
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = "#fff";
  ctx.fillText(label, dx, dy);
  ctx.restore();
}

function projectStacks(view: MapView, scene: AirScene) {
  const { wind, sources } = scene;
  const [dx, dy] = downwind(wind.sector);
  const speed = windAt(wind.u10, wind.wake.H, wind.cls);
  const stacks: Stack[] = [];
  const { center, width, height } = view;
  const px = 1 / (view.resolution * AIR_SCALE);
  const angle = view.rotation * Math.PI / 180;
  const a = px * Math.cos(angle), b = px * Math.sin(angle);
  const cx = center.x * AIR_SCALE, cy = center.y * AIR_SCALE;
  const bearing = Math.atan2(b * dx - a * dy, a * dx + b * dy);
  for (const s of sources) {
    const seed = Math.abs(Math.floor(s.x * 13 + s.y * 37));
    const length = 43 + Math.min(48, speed * 16) + seed % 53;
    const spread = ((seed % 101) / 100 - .5) * .24;
    const sx = width / 2 + a * (s.x - cx) + b * (s.y - cy);
    const sy = height / 2 + b * (s.x - cx) - a * (s.y - cy);
    const heading = bearing + spread;
    const len = px * length;
    if (sx < -len || sx > width + len || sy < -len || sy > height + len) continue;
    stacks.push({ sx, sy, len, heading, seed, q: s.q });
  }
  return { stacks, speed };
}

export function drawAir(canvas: HTMLCanvasElement, view: View, side: When | undefined,
  gerCenters: readonly { x: number; y: number }[], layers: StoveLayers, houseCenters?: HouseCenters) {
  const ctx = canvas.getContext("2d")!;
  const locate = view.type === "3d" ? gerLocator(gerCenters) : undefined;
  let current: AirMapScene | null = null, visible: AirScene | null = null, options: AirState | undefined;
  let raster: ReturnType<typeof makeRaster> | undefined;
  let wisps: ReturnType<typeof makeWisps> | undefined;
  let volume: ReturnType<typeof projectVolume>;
  let haze: CanvasRenderingContext2D | undefined;
  let projected: ReturnType<typeof projectStacks> | undefined;
  let prev: HTMLCanvasElement | undefined;
  let fadeStart = 0, time = 0, last = 0, pending = 0, dirty = true;
  function request() {
    if (!pending) pending = requestAnimationFrame(draw);
  }
  function refresh() {
    dirty = true;
    projected = undefined;
    volume = undefined;
    request();
  }
  const camera = watch(() => view.type === "2d"
    ? [view.center?.x, view.center?.y, view.rotation, view.resolution, view.width, view.height]
    : [view.camera, view.width, view.height, view.ready, view.updating], refresh);
  // Finer terrain tiles can shift a modelled building after the camera stops.
  let elevation: { remove(): void } | undefined;
  const ground = view.type === "3d" ? watch(() => view.groundView?.elevationSampler, sampler => {
    elevation?.remove();
    elevation = sampler?.on("changed", refresh);
    refresh();
  }, { initial: true }) : undefined;
  const unsubscribe = observeAir(side, (scene, air) => {
    if (scene?.field !== current?.field || options?.display !== air?.display) {
      // Blend only consecutive hours of the same running scenario.
      const blend = air?.playing && options?.playing && scene && current && !scene.calm && !current.calm &&
        options.display === air.display && current.sources === scene.sources && current.grid === scene.grid &&
        air.hour === (options.hour + 1) % 24;
      prev = blend ? raster?.canvas : undefined;
      fadeStart = performance.now();
      raster = scene && view.type === "2d" ? makeRaster(scene, air?.display === "pm") : undefined;
      if (scene && view.type === "2d" && air?.display === "smoke") wisps ??= makeWisps();
    }
    if (!air?.playing) prev = undefined;
    current = scene;
    visible = scene && !scene.calm ? visibleStacks(scene, layers) : null;
    options = air;
    refresh();
  });

  function draw(now: number) {
    pending = 0;
    const scene = current, air = options;
    const { width, height, center, resolution } = view;
    if (!view.ready || !view.container || !width || !height) return;
    if (view.type === "2d" && (!center || !resolution)) return;
    const animate = !!(air?.playing && air.display === "smoke" && scene?.field.max);
    if (!dirty && now - last < 50) { request(); return; }
    const dt = last ? Math.min(.12, (now - last) / 1000) : 0;
    last = now;
    dirty = false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    ctx.resetTransform();
    ctx.clearRect(0, 0, w, h);
    if (!scene || !air) return;
    if (animate) time += dt * Math.sqrt(air.speed);
    if (raster && view.type === "2d") {
      const { grid } = scene;
      const px = 1 / (resolution * AIR_SCALE), angle = view.rotation * Math.PI / 180;
      const a = px * Math.cos(angle), b = px * Math.sin(angle);
      const cx = center.x * AIR_SCALE, cy = center.y * AIR_SCALE;
      const x = grid.x0 - cx, y = grid.y0 + grid.ny * grid.cell - cy;
      const step = grid.cell * grid.nx / raster.canvas.width;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.transform(a * step, b * step, -b * step, a * step, width / 2 + a * x + b * y, height / 2 + b * x - a * y);
      raster.animate?.(time);
      if (prev) {
        const fade = Math.max(0, (now - fadeStart) / Math.min(480, 2100 / air.speed));
        if (fade < 1) {
          ctx.globalAlpha = 1 - fade;
          ctx.drawImage(prev, 0, 0);
          ctx.globalAlpha = fade;
        } else prev = undefined;
      }
      ctx.drawImage(raster.canvas, 0, 0);
      ctx.restore();
    }
    if (scene.calm) {
      markPeak(ctx, view, scene, dpr);
      return;
    }
    const smoke = air.display === "smoke" && scene.rate > 0 && scene.field.max > 0;
    if (visible && smoke) {
      if (view.type === "2d") projected ??= projectStacks(view, visible);
      else {
        volume ??= projectVolume(view, visible, smoke, locate, houseCenters);
        if (smoke && volume) {
          ctx.save();
          ctx.scale(dpr, dpr);
          haze ??= document.createElement("canvas").getContext("2d")!;
          paintVolume(ctx, volume, time, haze);
          ctx.restore();
        }
      }
    }
    if (smoke && wisps && projected?.stacks.length) {
      ctx.save();
      wisps.update(time * projected.speed * .7);
      ctx.imageSmoothingQuality = "medium";
      for (const { sx, sy, len, heading, seed, q } of projected.stacks) {
        const co = Math.cos(heading) * dpr, si = Math.sin(heading) * dpr;
        ctx.setTransform(co, si, -si, co, sx * dpr, sy * dpr);
        ctx.globalAlpha = (1 - Math.exp(-q * scene.rate / .005)) * Math.min(.66, .34 + len / 450);
        const span = len * wisps.h / wisps.w;
        ctx.drawImage(wisps.canvas, 0, (seed % wisps.count) * wisps.h, wisps.w, wisps.h, 0, -span / 2, len, span);
      }
      ctx.restore();
    }
    if (animate || prev) request();
  }
  return () => { cancelAnimationFrame(pending); camera.remove(); ground?.remove(); elevation?.remove(); unsubscribe(); };
}
