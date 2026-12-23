import FeatureLayer from "@arcgis/core/layers/FeatureLayer";
import Extent from "@arcgis/core/geometry/Extent";
import { execute as clip } from "@arcgis/core/geometry/operators/clipOperator";

import ubhub from "@/config/ubhub.json";

const { service } = ubhub;
// Fixed footprint of the 839 × 486 reference, registered to the project
// outline. A viewport filter alone would leave long crossing roads uncut.
const frame = new Extent({
  ...ubhub.frame,
  spatialReference: { wkid: 3857 },
});

export function roadLayer(id: string, index: 0 | 1 | 2, minScale = 0, onPopulated?: () => void) {
  const local = new FeatureLayer({
    id, minScale, visible: false, popupEnabled: false, source: [],
    geometryType: "polygon", spatialReference: frame.spatialReference,
    objectIdField: "objectid",
    fields: [{ name: "objectid", type: "oid" }, { name: "layercode", type: "integer" }],
    elevationInfo: { mode: "on-the-ground" },
  });
  const remote = new FeatureLayer({ url: `${service}/${index}` });
  const controller = new AbortController();
  local.addHandles({ remove: () => controller.abort() });
  const options = { signal: controller.signal };
  const read = async () => {
    await remote.load(options);
    const ids = await remote.queryObjectIds({ geometry: frame, where: "1=1" }, options);
    const pages: Promise<__esri.FeatureSet>[] = [];
    for (let start = 0; start < ids.length; start += 1500) {
      pages.push(remote.queryFeatures({
        objectIds: ids.slice(start, start + 1500), geometry: frame,
        outFields: index === 1 ? ["objectid", "layercode"] : ["objectid"],
        returnGeometry: true, returnZ: false, returnM: false, outSpatialReference: frame.spatialReference,
      }, options));
    }
    const results = await Promise.all(pages);
    if (options.signal.aborted) return;
    const features = results.flatMap(page => page.features).flatMap(feature => {
      if (!feature.geometry) return [];
      const polygon = clip(feature.geometry, frame);
      if (!polygon || polygon.type !== "polygon" || !polygon.rings.length) return [];
      feature.geometry = polygon;
      return [feature];
    });
    if (remote.renderer) local.renderer = remote.renderer.clone();
    // Only the in-memory layer receives the clipped polygons. UBHub is read-only.
    if (features.length) {
      const result = await local.applyEdits({ addFeatures: features });
      if (!options.signal.aborted && result.addFeatureResults.some(r => !r.error)) onPopulated?.();
    }
  };
  read().catch(error => {
    if (!options.signal.aborted) console.warn("[UBHub]", id, error);
  }).finally(() => remote.destroy());
  return local;
}
