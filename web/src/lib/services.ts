// Нийтэлсэн GIS үйлчилгээ (ArcGIS Enterprise). Серверийн хаягийг web/.env.local-ийн NEXT_PUBLIC_GIS_BASE-ээс авна
// (.env.example-г үз). Тохируулаагүй бол вэбапп локал өгөгдлөөр ажиллана.
const BASE = (process.env.NEXT_PUBLIC_GIS_BASE ?? "").replace(/\/$/, "");
export const SVC_ON = !!BASE;
export const SVC = {
  /** Бодит 3D mesh (IntegratedMesh, EPSG:3857, EGM2008) */
  mesh: `${BASE}/Hosted/Dahin_tuluwlult_ktms_shine/SceneServer`,
  /** Ортофото 3 см (динамик MapServer, UTM 48N) */
  ortho: `${BASE}/Dahin_tuluwlult_ktms_shine_tif/MapServer`,
  /** DSM 3 см (ImageServer, F32, nodata 0) */
  dsm: `${BASE}/Imagery/Dahin_tuluwlult_ktms_shine_dsm/ImageServer`,
  /** Суурь өгөгдөл: 0 Parcel · 1 Khoroo_bound · 2 Ger · 3 Building.
   *  Parcel-д хувь хүний мэдээлэл (нэр, регистр, утас) байгаа тул вэбапп түүнийг ачаалахгүй. */
  base: `${BASE}/Hosted/Dahin_tuluwlult_suuri_data/FeatureServer`,
};
/** Mesh-ийн хамрах хүрээ (EPSG:3857) — үйлчилгээний fullExtent */
export const MESH_EXT = [11903892.2, 6094136.3, 11907433.3, 6095678.6];
