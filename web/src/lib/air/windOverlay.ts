import type MapView from "@arcgis/core/views/MapView";
import type SceneView from "@arcgis/core/views/SceneView";
import { watch } from "@arcgis/core/core/reactiveUtils";
import { AIR_SCALE } from "./appearance";
import type { WindFlow } from "./airStore";
import { createWindField } from "./windField";
import type { WindBuilding } from "./windBuildings";
import { withBuildingWind } from "./windWake";
import { wallIntersections, wallMask } from "./windWalls";
import { traceWind, paintWind, type Position, type Trail } from "./streamlines";

type View = MapView | SceneView;
type Seed = Position & { metresPerPixel: number; opacity: number };

function projections(view: View, height: number) {
  const { width: w, height: h, resolution } = view;
  if (view.type === "2d") {
    const a = Math.cos(view.rotation * Math.PI / 180), b = Math.sin(view.rotation * Math.PI / 180);
    const { x: cx, y: cy } = view.center;
    return {
      seed: (x: number, y: number): Seed => ({
        x: cx + resolution * (a * (x-w/2) + b * (y-h/2)),
        y: cy + resolution * (b * (x-w/2) - a * (y-h/2)),
        metresPerPixel: resolution * AIR_SCALE, opacity: .84,
      }),
      project: (x: number, y: number) => ({
        x: w/2 + (a * (x-cx) + b * (y-cy)) / resolution,
        y: h/2 + (b * (x-cx) - a * (y-cy)) / resolution,
      }),
    };
  }
  const ground = view.groundView?.elevationSampler;
  if (!ground) return;
  const eye = view.camera.position, pt = eye.clone();
  const f = Math.hypot(w, h) / (2 * Math.tan(view.camera.fov * Math.PI / 360));
  const tilt = view.camera.tilt * Math.PI / 180, heading = view.camera.heading * Math.PI / 180;
  const ex = Math.sin(heading) * Math.sin(tilt) * AIR_SCALE;
  const ny = Math.cos(heading) * Math.sin(tilt) * AIR_SCALE;
  const vertical = Math.cos(tilt);
  const depth = (x: number, y: number, z: number) =>
    (x-eye.x) * ex + (y-eye.y) * ny + (eye.z! - z) * vertical;
  return {
    seed(x: number, y: number): Seed | null {
      const p = view.toMap({ x, y });
      if (!p || p.z == null) return null;
      const d = depth(p.x, p.y, p.z + height);
      if (!(d > 2 && d < 18000)) return null;
      const mpp = d / f;
      // Retain foreshortening rather than normalising distant paths to screen space.
      return { x: p.x, y: p.y, metresPerPixel: Math.sqrt(mpp * resolution),
        opacity: Math.min(.94, .86 * Math.sqrt(resolution / mpp)) };
    },
    project(x: number, y: number, above = height): Position | null {
      const z = ground.elevationAt(x, y);
      if (!Number.isFinite(z) || z === ground.noDataValue || depth(x, y, z + above) <= 1) return null;
      pt.x = x; pt.y = y; pt.z = z + above;
      return view.toScreen(pt);
    },
  };
}

function buildPaths(view: View, projection: ReturnType<typeof projections>,
  field: ReturnType<typeof createWindField>, blocked: ReturnType<typeof wallIntersections>) {
  const paths: Trail[] = [];
  if (!projection) return paths;
  const { width, height: h } = view;
  const spacing = Math.max(34, Math.sqrt(width * h / 900));
  // A stable, jittered lattice prevents both rows of arrows and frame-to-frame flicker.
  let n = 1307;
  const next = () => (n = n * 16807 % 2147483647) / 2147483647;
  for (let j = 0; j < h; j += spacing) for (let i = 0; i < width; i += spacing) {
    const sx = i + spacing * next(), sy = j + spacing * next(), phase = next();
    const seed = projection.seed(sx, sy);
    if (!seed) continue;
    const path = traceWind(field, seed, seed.metresPerPixel, projection.project, phase, seed.opacity, blocked);
    if (path) paths.push(path);
  }
  return paths;
}

export function drawWind(canvas: HTMLCanvasElement, view: View, flow: WindFlow,
  buildings: readonly WindBuilding[], visible: (building: WindBuilding) => boolean) {
  const ctx = canvas.getContext("2d")!;
  const terrain = createWindField(flow.wind, flow.height, flow.dem);
  const field = withBuildingWind(terrain, buildings, flow.height);
  const solids = buildings.filter(b => b.height >= flow.height);
  const blocked = wallIntersections(solids);
  const foreground = view.type === "3d" ? solids.filter(visible) : [];
  let mask: HTMLCanvasElement | null = null;
  let paths: Trail[] = [], pending = 0, last = 0, dirty = true;
  function refresh() {
    dirty = true;
    if (!pending) pending = requestAnimationFrame(draw);
  }
  function draw(now: number) {
    pending = 0;
    if (!view.ready || !view.container || !view.width || !view.height) return;
    if (!view.stationary) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    if (flow.pausedAt == null) pending = requestAnimationFrame(draw);
    if (!dirty && now - last < 1000 / 32) return;
    last = now;
    if (dirty) {
      dirty = false;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.round(view.width*dpr); canvas.height = Math.round(view.height*dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const projection = projections(view, flow.height);
      paths = buildPaths(view, projection, field, blocked);
      mask = projection && foreground.length
        ? wallMask(view.width, view.height, foreground, projection.project) : null;
    }
    ctx.clearRect(0, 0, view.width, view.height);
    paintWind(ctx, paths, Math.max(0, (flow.pausedAt ?? now) - flow.start) / 1000);
    if (mask) {
      ctx.globalCompositeOperation = "destination-out";
      ctx.drawImage(mask, 0, 0);
      ctx.globalCompositeOperation = "source-over";
    }
  }
  const camera = watch(() => view.type === "2d"
    ? [view.stationary, view.center?.x, view.center?.y, view.rotation, view.resolution, view.width, view.height]
    : [view.stationary, view.camera, view.width, view.height, view.updating], refresh);
  let elevation: { remove(): void } | undefined;
  const sampler = view.type === "3d" ? watch(() => view.groundView?.elevationSampler, ground => {
    elevation?.remove();
    elevation = ground?.on("changed", refresh);
    refresh();
  }, { initial: true }) : undefined;
  refresh();
  return () => {
    camera.remove(); sampler?.remove(); elevation?.remove();
    cancelAnimationFrame(pending);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  };
}
