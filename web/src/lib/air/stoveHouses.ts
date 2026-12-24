export const HOUSE_MODELS = ["1-a", "1-b", "1-c", "2-a", "2-b", "2-c"] as const;
// Dimensions from analysis/25_stove_house_model.py in metres.
export const HOUSE_FLUE = { single: 5.1, double: 8, bore: .17, foundation: 1.4 };

// In 2D the footprint layer includes the stove homes. In 3D a separate
// layer takes over those homes once their models are ready.
export function airFootprintFilter(ids: readonly number[], modelsReady: boolean, showWhite: boolean) {
  if (modelsReady && !showWhite) return "1=0";
  if (!modelsReady && showWhite) return "";
  if (!ids.length) return showWhite ? "" : "1=0";
  return `bid ${modelsReady ? "NOT IN" : "IN"} (${ids.join(",")})`;
}

// Six shared GLBs. The two horizontal axes follow the fitted footprint. Keep
// height independent so the roof outlet stays at exactly 5.1 m or 8.0 m AGL.
export function stoveHouseRenderer() {
  return {
    type: "unique-value", field: "model",
    uniqueValueInfos: HOUSE_MODELS.map(model => ({
      value: model,
      symbol: { type: "point-3d", symbolLayers: [{
        type: "object", resource: { href: `/symbols/house-${model}.glb` },
        width: 10, depth: 8, anchor: "origin", castShadows: true,
        height: HOUSE_FLUE.foundation + (model.startsWith("1") ? HOUSE_FLUE.single : HOUSE_FLUE.double),
      }] },
    })),
    visualVariables: [
      { type: "size", axis: "width", field: "width", valueUnit: "meters" },
      { type: "size", axis: "depth", field: "depth", valueUnit: "meters" },
      { type: "size", axis: "height", useSymbolValue: true },
      { type: "rotation", axis: "heading", field: "heading", rotationType: "geographic" },
    ],
  };
}

export type HouseSite = {
  geometry: { x: number; y: number };
  attributes: { bid: number; floors: number; blk: number };
};

// One list drives both the displayed models and the chimney origins.
export function houseOutlets(sites: readonly HouseSite[], blocks: ReadonlySet<number> | null, removed?: ReadonlySet<number>) {
  const outlets = new Map<number, { x: number; y: number; floors: number }>();
  for (const { geometry: { x, y }, attributes: { bid, floors, blk } } of sites) {
    if ((blocks && !blocks.has(blk)) || removed?.has(bid)) continue;
    outlets.set(bid, { x, y, floors });
  }
  return outlets;
}
