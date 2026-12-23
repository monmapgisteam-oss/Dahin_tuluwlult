import type MapView from "@arcgis/core/views/MapView";
import { CAR_COLORS, subscribeReplay, type Pose } from "../trafficStore";
import type { CaseId } from "./sim";

// Сэлбэ · TrafficOverlay. Машин бүрийг эгнээнийх нь чиглэлээр эргүүлнэ.
// Зураг холдоход машины дүрс тэмдэглэгээний хамгийн бага хэмжээтэй үлдэнэ.
export function drawVehicles(canvas: HTMLCanvasElement, view: MapView, id: CaseId) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  let vehicles: Pose[] = [];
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
    for (const p of vehicles) {
      const dx = (p.x - center.x) / resolution, dy = (p.y - center.y) / resolution;
      const x = width / 2 + dx * cos + dy * sin, y = height / 2 + dx * sin - dy * cos;
      const len = Math.max(5.2, p.length / resolution), w = Math.max(3.4, p.width / resolution);
      if (x < -len || y < -len || x > width + len || y > height + len) continue;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle - Math.atan2(p.uy, p.ux));
      ctx.fillStyle = CAR_COLORS[p.bin];
      ctx.strokeStyle = "rgba(8,18,30,.85)";
      ctx.lineWidth = Math.max(.8, w * .06);
      ctx.beginPath();
      ctx.roundRect(-len / 2, -w / 2, len, w, w * .31);
      ctx.fill();
      ctx.stroke();
      if (len >= 10) {
        ctx.fillStyle = "rgba(9,27,43,.72)";
        ctx.fillRect(.15 * len, -.38 * w, .16 * len, .76 * w);
        ctx.fillRect(-.35 * len, -.35 * w, .12 * len, .7 * w);
      }
      ctx.restore();
    }
  }
  const stop = subscribeReplay(id, points => { vehicles = points; paint(); });
  let closed = false, unwatch: (() => void) | undefined;
  void import("@arcgis/core/core/reactiveUtils").then(({ watch }) => {
    if (closed) return;
    const h = watch(() => [view.center, view.resolution, view.rotation, view.width, view.height], paint, { initial: true });
    unwatch = () => h.remove();
  });
  return () => { closed = true; unwatch?.(); stop(); };
}
