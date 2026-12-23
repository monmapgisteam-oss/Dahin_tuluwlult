/*
  Environment төслийн `esriModules([...])` (CDN AMD 4.33) → энэ төслийн @arcgis/core (ESM) адаптер.
  Үерийн симуляци (lib/flood/*.js) ба lib/scene-tools.ts-ийг үг үсэгчлэн хуулсан тул тэдний AMD
  замыг (`esri/...`) энд ESM модульд буулгана. Нэг баримтад SDK-ийн хоёр хувилбар байж болохгүй —
  CDN-ийг ачаалахгүй.
  ⚠ Шинэ модуль хэрэгтэй бол MODULES-д нэмнэ (bundler хаягийг урьдчилан мэдэх ёстой).
*/
type Loader = () => Promise<unknown>;
const def = (p: Promise<{ default: unknown }>) => p.then((m) => m.default);

const MODULES: Record<string, Loader> = {
  "esri/Map": () => def(import("@arcgis/core/Map")),
  "esri/views/MapView": () => def(import("@arcgis/core/views/MapView")),
  "esri/views/SceneView": () => def(import("@arcgis/core/views/SceneView")),
  "esri/layers/Layer": () => def(import("@arcgis/core/layers/Layer")),
  "esri/views/2d/layers/BaseLayerViewGL2D": () => def(import("@arcgis/core/views/2d/layers/BaseLayerViewGL2D")),
  "esri/views/3d/webgl/RenderNode": () => def(import("@arcgis/core/views/3d/webgl/RenderNode")),
  // AMD-д модулийн объект (функцуудтай) ирдэг — namespace
  "esri/views/3d/webgl": () => import("@arcgis/core/views/3d/webgl"),
  "esri/layers/BaseElevationLayer": () => def(import("@arcgis/core/layers/BaseElevationLayer")),
  "esri/layers/support/TileInfo": () => def(import("@arcgis/core/layers/support/TileInfo")),
  "esri/Ground": () => def(import("@arcgis/core/Ground")),
  "esri/layers/GraphicsLayer": () => def(import("@arcgis/core/layers/GraphicsLayer")),
  "esri/Graphic": () => def(import("@arcgis/core/Graphic")),
  "esri/geometry/Extent": () => def(import("@arcgis/core/geometry/Extent")),
  "esri/geometry/Polyline": () => def(import("@arcgis/core/geometry/Polyline")),
  "esri/geometry/Point": () => def(import("@arcgis/core/geometry/Point")),
  "esri/geometry/Circle": () => def(import("@arcgis/core/geometry/Circle")),
  "esri/layers/FeatureLayer": () => def(import("@arcgis/core/layers/FeatureLayer")),
  "esri/geometry/SpatialReference": () => def(import("@arcgis/core/geometry/SpatialReference")),
  "esri/Basemap": () => def(import("@arcgis/core/Basemap")),
  "esri/geometry/Polygon": () => def(import("@arcgis/core/geometry/Polygon")),
  "esri/widgets/BasemapGallery": () => def(import("@arcgis/core/widgets/BasemapGallery")),
  "esri/widgets/Expand": () => def(import("@arcgis/core/widgets/Expand")),
  "esri/widgets/BasemapGallery/support/LocalBasemapsSource": () => def(import("@arcgis/core/widgets/BasemapGallery/support/LocalBasemapsSource")),
  "esri/core/reactiveUtils": () => import("@arcgis/core/core/reactiveUtils"),
  "esri/widgets/LayerList": () => def(import("@arcgis/core/widgets/LayerList")),
  "esri/widgets/Measurement": () => def(import("@arcgis/core/widgets/Measurement")),
};

/** AMD модулиудыг амлалт болгож авна (Environment-ийн ижил нэртэй функцтэй ижил гэрээ) */
export function esriModules<T extends unknown[]>(paths: string[]): Promise<T> {
  return Promise.all(paths.map((p) => {
    const load = MODULES[p];
    if (!load) throw new Error(`ArcGIS модуль бүртгэгдээгүй: ${p} (lib/arcgis-sdk.ts)`);
    return load();
  })) as Promise<T>;
}
