"use client";
// 05: замын ангиллыг алсаас ялгаж харуулах шугам. Ойртоход төлөвлөгөөний зураг дээрх бодит гудамж (эгнээ, гарц, дугуйн зам) өөрөө харагдана.
import { useEffect, useRef } from "react";
import { useApp } from "@/lib/store";
import { WAYS, WAYS_URL, useWays, type WayKind } from "@/lib/planWays";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const NEAR = 2600;      // үүнээс ойрхон масштабт шугам нуугдана
const WIDTH: Record<WayKind, number> = { main: 1.1, local: .85, lane: .7, bike: .6, share: .55, walk: .42, old: .7 };
const ORDER: WayKind[] = ["old", "walk", "lane", "local", "main", "share", "bike"];

export default function PlanRoads({ getView, tick }: { getView: () => Any; tick: string }) {
  const { scen } = useApp(), shown = useWays(), ref = useRef<Any>(null);
  const where = `scen = '${scen.id}' AND k IN (${[...shown, ""].map(k => `'${k}'`).join(",")})`, now = useRef(where);
  useEffect(() => { now.current = where; if (ref.current) ref.current.definitionExpression = where; }, [where]);
  useEffect(() => {
    const view = getView(); if (!view?.map) return;
    let dead = false, layer: Any = null;
    void (async () => {
      const GeoJSONLayer = (await import("@arcgis/core/layers/GeoJSONLayer")).default; await view.when(); if (dead) return;
      layer = new GeoJSONLayer({
        id: "planWays", url: WAYS_URL, listMode: "hide", popupEnabled: false, legendEnabled: false, definitionExpression: now.current, maxScale: view.type === "3d" ? 5200 : NEAR, elevationInfo: { mode: "on-the-ground" },
        orderBy: [{ valueExpression: `Decode($feature.k, ${ORDER.map((k, i) => `'${k}', ${i}`).join(", ")}, 0)`, order: "descending" }],
        renderer: {
          type: "unique-value", field: "k",
          uniqueValueInfos: WAYS.map(w => ({ value: w.k, symbol: { type: "simple-line", color: w.color, width: view.type === "3d" ? 2.6 * WIDTH[w.k] : 2, style: w.dash ? "short-dash" : w.k === "walk" ? "short-dot" : "solid", cap: "round", join: "round" } })),
          ...(view.type === "3d" ? {} : { visualVariables: [{ type: "size", valueExpression: `Decode($feature.k, ${ORDER.map(k => `'${k}', ${WIDTH[k]}`).join(", ")}, 1) * Constrain(17000 / $view.scale, 1.5, 4.6)`, stops: [{ value: 0, size: 0 }, { value: 8, size: 8 }] }] }),
        },
      } as Any);
      ref.current = layer; view.map.add(layer);
    })().catch(e => console.warn("[plan ways]", e));
    return () => { dead = true; ref.current = null; if (layer) { layer.parent?.remove?.(layer); layer.destroy(); } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick]);
  return null;
}
