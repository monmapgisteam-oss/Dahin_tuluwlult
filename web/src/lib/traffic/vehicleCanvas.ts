import type MapView from "@arcgis/core/views/MapView";
import ubhub from "@/config/ubhub.json";
import { CAR_COLORS, subscribeReplay, type Pose } from "../trafficStore";
import type { CaseId, SignalLight } from "./sim";
import { drawSignals } from "./signalDisplay";

// Сэлбэ · TrafficOverlay. Машин бүрийг эгнээнийх нь чиглэлээр эргүүлнэ.
// Зураг холдоход машины дүрс тэмдэглэгээний хамгийн бага хэмжээтэй үлдэнэ.
export function drawVehicles(canvas: HTMLCanvasElement, view: MapView, id: CaseId) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let vehicles: Pose[] = [];
  let lights: SignalLight[] = [];
  function paint() {
    if (!ctx || !view.ready || view.destroyed || !view.center || !view.resolution) return;
    const { width, height, center, resolution, rotation } = view;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * dpr)) canvas.width = Math.round(width * dpr);
    if (canvas.height !== Math.round(height * dpr)) canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const angle = rotation * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    if (id === "now") {
      // Clip the full icon at the same boundary as the road polygons.
      const { frame } = ubhub;
      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.rotate(angle);
      ctx.beginPath();
      ctx.rect((frame.xmin - center.x) / resolution, (center.y - frame.ymax) / resolution,
        (frame.xmax - frame.xmin) / resolution, (frame.ymax - frame.ymin) / resolution);
      ctx.clip();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    for (const p of vehicles) {
      const dx = (p.x - center.x) / resolution, dy = (p.y - center.y) / resolution;
      const x = width / 2 + dx * cos + dy * sin, y = height / 2 + dx * sin - dy * cos;
      const bus = id === "now" && p.bus;
      // Keep queued vehicles legible without drawing across neighbouring
      // marked lanes when the user zooms out from the roundabout.
      const scale = p.guided ? Math.max(.32, Math.min(1, .8 / resolution)) : 1;
      const len = Math.max((bus ? 15 : id === "now" ? 7.5 : 5.2) * scale, p.length / resolution);
      const w = Math.max((bus ? 5.5 : id === "now" ? 3.9 : 3.4) * scale, p.width / resolution);
      if (x < -len || y < -len || x > width + len || y > height + len) continue;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle - Math.atan2(p.uy, p.ux));
      ctx.fillStyle = CAR_COLORS[p.bin];
      ctx.strokeStyle = "rgba(8,18,30,.85)";
      ctx.lineWidth = Math.max(.8 * scale, w * .06);
      ctx.beginPath();
      ctx.roundRect(-len / 2, -w / 2, len, w, w * (bus ? .15 : .31));
      ctx.fill();
      ctx.stroke();
      if (bus) {
        // Keep the speed colour on the body. Window bands and a white
        // rooftop unit distinguish a bus at both overview and street scales.
        ctx.fillStyle = "#11293e";
        ctx.fillRect(.32 * len, -.39 * w, .11 * len, .78 * w);
        for (const y of [-.46, .27]) ctx.fillRect(-.42 * len, y * w, .67 * len, .19 * w);
        ctx.fillStyle = "#f4f8ff";
        ctx.fillRect(-.22 * len, -.2 * w, .31 * len, .4 * w);
        ctx.fillStyle = "#fff4c9";
        ctx.fillRect(.43 * len, -.3 * w, .06 * len, .6 * w);
      } else if (id === "now") {
        // A bright leading edge makes the direction readable even when zoomed out.
        ctx.fillStyle = "#fff4c9";
        ctx.fillRect(.32 * len, -.27 * w, .12 * len, .54 * w);
        if (len >= 10) {
          ctx.fillStyle = "rgba(12,30,46,.85)";
          ctx.fillRect(.1 * len, -.36 * w, .17 * len, .72 * w);
          ctx.fillRect(-.32 * len, -.35 * w, .12 * len, .70 * w);
          ctx.fillStyle = "rgba(255,255,255,.33)";
          ctx.fillRect(-.17 * len, -.36 * w, .24 * len, .12 * w);
          ctx.fillStyle = p.bin === 0 ? "#ff2525" : "#bb3b39";
          for (const y of [-.39, .20]) ctx.fillRect(-.46 * len, y * w, .09 * len, .19 * w);
        }
      } else if (len >= 10) {
        ctx.fillStyle = "rgba(9,27,43,.72)";
        ctx.fillRect(.15 * len, -.38 * w, .16 * len, .76 * w);
        ctx.fillRect(-.35 * len, -.35 * w, .12 * len, .7 * w);
      }
      ctx.restore();
    }
    if (id === "now") {
      drawSignals(ctx, lights, resolution, ([x, y]) => {
        const dx = (x - center.x) / resolution, dy = (y - center.y) / resolution;
        return [width / 2 + dx * cos + dy * sin, height / 2 + dx * sin - dy * cos];
      });
      ctx.restore();
    }
  }
  const stop = subscribeReplay(id, (points, heads) => { vehicles = points; lights = heads; paint(); });
  let closed = false, unwatch: (() => void) | undefined;
  void import("@arcgis/core/core/reactiveUtils").then(({ watch }) => {
    if (closed) return;
    const h = watch(() => [view.center, view.resolution, view.rotation, view.width, view.height], paint, { initial: true });
    unwatch = () => h.remove();
  });
  return () => { closed = true; unwatch?.(); stop(); };
}
