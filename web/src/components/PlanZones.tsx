"use client";
// 05: хэсэг бүрийн хүрээ, зураастай нэр. 2D, 3D хоёрт ижил; нэр дээр дарвал тэр хэсэг рүү ойртоно.
import { useEffect, useRef, useState } from "react";
import { useApp } from "@/lib/store";
import { nf } from "@/lib/format";
import { ZONE_COLOR, loadPlanZones, useZoneNames, type PlanZone } from "@/lib/planZones";
import s from "./PlanZones.module.css";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const LIFT = 46, GAP = 6;      // зураасны урт, нэр хоорондын зай (px)

export default function PlanZones({ getView, tick }: { getView: () => Any; tick: string }) {
  const { scen } = useApp(), on = useZoneNames(), [all, setAll] = useState<PlanZone[]>([]), box = useRef<HTMLDivElement>(null);
  useEffect(() => { let dead = false; loadPlanZones().then(z => { if (!dead) setAll(z); }).catch(e => console.warn("[plan zones]", e)); return () => { dead = true; }; }, []);
  const zones = on ? all.filter(z => z.scen === scen.id) : [];

  useEffect(() => {
    const view = getView(), root = box.current, list = all.filter(z => z.scen === scen.id);
    if (!on || !view?.map || !root || !list.length) return;
    let dead = false, frame = 0, layer: Any = null, watcher: Any = null;
    void (async () => {
      const [GraphicsLayer, Graphic, Point, Multipoint, { watch }] = await Promise.all([import("@arcgis/core/layers/GraphicsLayer").then(m => m.default), import("@arcgis/core/Graphic").then(m => m.default),
        import("@arcgis/core/geometry/Point").then(m => m.default), import("@arcgis/core/geometry/Multipoint").then(m => m.default), import("@arcgis/core/core/reactiveUtils")]);
      await view.when(); if (dead) return;
      layer = new GraphicsLayer({ id: "planZones", listMode: "hide", elevationInfo: { mode: "on-the-ground" } } as Any);
      for (const z of list) for (const [color, width, style] of [["#ffffff", 3.6, "solid"], [ZONE_COLOR[z.kind], 1.8, "short-dash"]] as const)
        layer.add(new Graphic({ geometry: { type: "polygon", rings: z.rings, spatialReference: { wkid: 4326 } } as Any, symbol: { type: "simple-fill", color: [0, 0, 0, 0], outline: { color, width, style } } as Any }));
      view.map.add(layer);
      let points: Any[] = list.map(z => new Point({ x: z.ax, y: z.ay, spatialReference: { wkid: 4326 } }));
      const outline: Any[][] = list.map(z => { const r = z.rings.flat(), xs = r.map(p => p[0]), ys = r.map(p => p[1]); return [r[ys.indexOf(Math.min(...ys))], r[ys.indexOf(Math.max(...ys))], r[xs.indexOf(Math.min(...xs))], r[xs.indexOf(Math.max(...xs))]].map(([x, y]) => new Point({ x, y, z: view.type === "3d" ? 1360 : undefined, spatialReference: { wkid: 4326 } })); });
      const place = () => {
        frame = 0; if (dead) return;
        const W = root.clientWidth, H = root.clientHeight;
        const items = list.flatMap((z, i) => {
          const el = root.children[i] as HTMLElement | undefined; if (!el) return [];
          const p = view.toScreen(points[i]), out = !p || !Number.isFinite(p.x) || p.x < 4 || p.y < 4 || p.x > W - 4 || p.y > H - 4;
          el.style.visibility = out ? "hidden" : "visible"; if (out) return [];
          const tag = el.lastElementChild as HTMLElement; return [{ el, tag, px: p.x as number, py: p.y as number, w: tag.offsetWidth, h: tag.offsetHeight, x: 0, y: 0 }];
        });
        // Төлөвлөгөөний хүрээ дэлгэцэнд: дээр, доор нь зай байвал нэрийг гадна нь эгнүүлж, байхгүй бол цэгийнхээ дээр тавина
        const edge = list.flatMap((_, i) => outline[i].map(q => view.toScreen(q))).filter((q: Any) => q && Number.isFinite(q.y) && q.x > -W && q.x < 2 * W), ys = edge.map((q: Any) => q.y as number);
        const top = Math.min(...ys), bottom = Math.max(...ys), mid = (Math.max(top, 0) + Math.min(bottom, H)) / 2, flat = view.type !== "3d", over = flat && top > 150, under = flat && H - bottom > 90;
        const row = (group: typeof items, y: number, x0: number, x1: number, step: number) => {      // зүүнээс баруун тийш, давхцуулахгүй нэг эгнээ; багтахгүй бол хоёр эгнээ
          group.sort((p, q) => p.px - q.px); const rows = group.reduce((m, k) => m + k.w + GAP, 0) > x1 - x0 ? [group.filter((_, i) => i % 2 === 0), group.filter((_, i) => i % 2)] : [group];
          rows.forEach((g, r) => {
            let x = x0; for (const k of g) { k.x = Math.max(x, k.px - k.w / 2); k.y = y + step * r * (k.h + GAP); x = k.x + k.w + GAP; }
            let end = x1; for (const k of [...g].reverse()) { k.x = Math.max(x0, Math.min(k.x, end - k.w)); end = k.x - GAP; }
          });
        };
        const up = over ? items.filter(k => !under || k.py < mid) : [], down = under ? items.filter(k => !up.includes(k)) : [], near = items.filter(k => !up.includes(k) && !down.includes(k));
        if (up.length) row(up, Math.max(112, top - 62), 72, W - 8, -1);
        if (down.length) row(down, bottom + 22, W > 900 ? 404 : 72, W - 8, 1);
        const put: typeof items = [...up, ...down];
        for (const k of near.sort((p, q) => q.py - p.py)) {
          k.x = Math.min(Math.max(k.px - k.w / 2, 72), W - k.w - 8); k.y = Math.max(k.py - LIFT - k.h, 58);
          for (let n = 0; n < 12; n++) { const hit = put.find(q => q.x < k.x + k.w + GAP && k.x < q.x + q.w + GAP && q.y < k.y + k.h + GAP && k.y < q.y + q.h + GAP); if (!hit) break; k.y = hit.y - k.h - GAP - 1; }
          if (k.y < 8) k.el.style.visibility = "hidden"; else put.push(k);
        }
        for (const k of items) {
          k.tag.style.transform = `translate(${k.x}px, ${k.y}px)`;
          const [line, dot] = k.el.firstElementChild!.children, x2 = Math.min(Math.max(k.px, k.x + 12), k.x + k.w - 12), y2 = k.y < k.py ? k.y + k.h : k.y;
          for (const [a, v] of [["x1", k.px], ["y1", k.py], ["x2", x2], ["y2", y2]] as const) line.setAttribute(a, String(v));
          dot.setAttribute("cx", String(k.px)); dot.setAttribute("cy", String(k.py));
        }
      };
      const ask = () => { frame ||= requestAnimationFrame(place); };
      watcher = watch(() => [view.type === "3d" ? view.camera : view.extent, view.width, view.height], ask, { initial: true });
      if (view.type === "3d") view.map.ground.queryElevation(new Multipoint({ points: list.map(z => [z.ax, z.ay]), spatialReference: { wkid: 4326 } }))
        .then((r: Any) => { if (dead) return; points = r.geometry.points.map(([x, y, z]: number[]) => new Point({ x, y, z: z + 4, spatialReference: { wkid: 4326 } })); ask(); }).catch((e: Any) => console.warn("[plan zones] өндөр", e));
    })();
    return () => { dead = true; cancelAnimationFrame(frame); watcher?.remove(); if (layer) { layer.parent?.remove?.(layer); layer.destroy(); } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, on, scen.id, tick]);

  const zoom = (z: PlanZone) => {
    const view = getView(), xs = z.rings.flat().map(p => p[0]), ys = z.rings.flat().map(p => p[1]);
    if (view?.type === "3d") view.goTo({ center: [z.ax, z.ay], scale: 2000, tilt: 58, heading: 350 }, { duration: 900 }).catch(() => {});
    else view?.goTo({ target: { type: "extent", xmin: Math.min(...xs), xmax: Math.max(...xs), ymin: Math.min(...ys), ymax: Math.max(...ys), spatialReference: { wkid: 4326 } } }, { duration: 700 }).catch(() => {});
  };
  return <div ref={box} className={s.layer} aria-label="Бүсийн нэр">
    {zones.map(z => <div key={z.scen + z.no} style={{ visibility: "hidden" }}>
      <svg aria-hidden="true"><line stroke="#1d2a3d" strokeWidth="1.4" /><circle r="4.5" fill={ZONE_COLOR[z.kind]} stroke="#fff" strokeWidth="1.8" /></svg>
      <button type="button" onClick={() => zoom(z)}><b><i style={{ background: ZONE_COLOR[z.kind] }} />{z.no}. {z.name}</b><span>{z.hh ? `${nf(z.hh)} айл · ` : ""}{nf(z.ha, 1)} га</span></button>
    </div>)}
  </div>;
}
