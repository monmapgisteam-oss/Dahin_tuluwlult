// Газрын зураг, тайлбарт ижил өнгө, дүрс хэрэглэнэ. ArcGIS-ийн тоон хэмжээ pt тул px-ийг нэгжтэй нь өгнө.
import { FAC } from "./config";

type Mode = "2d" | "3d";
const svg = (body: string, size = 48) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 ${size} ${size}">${body}</svg>`
);
const palette: Record<string, string> = { school: "#2866c3", kinder: "#c83f83", health: "#c7353d", bus: "#b87608" };
const glyph: Record<string, string> = {
  school: '<path d="M3 9.5 12 5l9 4.5-9 4.3zM6.5 12.5v4q5.5 3.8 11 0v-4L12 15zM19.5 10h1v6h-1z"/>',
  kinder: '<circle cx="12" cy="7" r="2.5"/><path d="m5.8 9.3 1.5-1.6 3.2 2.7h3l3.2-2.7 1.5 1.6-3.7 3.6v2l2 4h-2.7L12 15.8l-1.8 3.1H7.5l2-4v-2z"/>',
  health: '<path d="M9.5 5h5v4.5H19v5h-4.5V19h-5v-4.5H5v-5h4.5z"/>',
  bus: '<path fill-rule="evenodd" d="M6 7q0-2 2-2h8q2 0 2 2v10h-1v2h-2v-2H9v2H7v-2H6zM8 8v4h8V8zm0 6v1.5h2V14zm6 0v1.5h2V14z"/>',
};

const icon = (key: string, dot = false) => svg(`
  <circle cx="12" cy="12.5" r="11.5" fill="#162632" opacity=".55"/>
  <circle cx="12" cy="11.6" r="10.1" fill="${palette[key]}" stroke="white" stroke-width="${dot ? 2.8 : 1.5}"/>
  ${dot ? "" : `<g fill="white">${glyph[key]}</g>`}`, 24);

export const FAC_ICON: Record<string, string> = Object.fromEntries(Object.keys(FAC).map(k => [k, icon(k)]));
const dots = Object.fromEntries(Object.keys(FAC).map(k => [k, icon(k, true)]));

// Ойрын харагдацын жишиг дүрсүүд. Эдгээр нь тухайн барилгын бодит хэмжээс, фасадыг заахгүй.
const windows = (x: number, y: number, n: number) => Array.from({ length: n }, (_, i) =>
  `<path d="M${x + i * 6} ${y}h4v6h-4z" fill="#365e78"/><path d="M${x + i * 6} ${y + 1}h4v2h-4z" fill="#a0d4e2"/>`).join("");
const detail: Record<string, string> = {
  school: `<path d="M4 20h40v20H4z" fill="#deb27b"/><path d="M3 20l4-7h34l4 7v2H3z" fill="#285d9f"/>
    ${windows(6,24,2)}${windows(32,24,2)}${windows(6,32,2)}${windows(32,32,2)}
    <path d="M16 40V14l8-6 8 6v26z" fill="#fff0c8"/><path d="M13 14 24 5l11 9v4l-11-8-11 8z" fill="#214e8b"/>
    <circle cx="24" cy="20" r="5" fill="white" stroke="#335576" stroke-width="1.5"/>
    <path d="M24 16v4l3 1" stroke="#234361" stroke-width="1.5" fill="none"/>
    <path d="M19 29h10v11H19z" fill="#395977"/><path d="M24 30v10" stroke="#bdcedd"/><path d="M15 40h18" stroke="#627288" stroke-width="3"/>`,
  health: `<path d="M4 18h40v22H4z" fill="#c3d3dc"/><path d="M4 17h40v3H4z" fill="#9d2939"/>
    ${windows(6,22,2)}${windows(6,31,2)}${windows(32,22,2)}${windows(32,31,2)}
    <path d="M15 7h18v33H15z" fill="#faf6eb"/><path d="M15 6h18v3H15zM21.5 11h5v5H31v5h-4.5v5h-5v-5H17v-5h4.5z" fill="#d33443"/>
    <path d="M19 30h10v10H19z" fill="#40647d"/><path d="M24 30v10" stroke="#cee6ef"/><path d="M16 29h16" stroke="#b43140" stroke-width="3"/>`,
  kinder: `<path d="M4 22h40v17H4z" fill="#ffcf66"/><path d="m2 22 9-11 10 11v2H2zm25 0 10-11 9 11v2H27z" fill="#bd4675"/>
    ${windows(6,27,2)}${windows(32,27,2)}
    <path d="M14 39V18L24 8l10 10v21z" fill="#fff1cb"/><path d="M10 20 24 5l14 15h-6l-8-9-8 9z" fill="#df427f"/>
    <circle cx="24" cy="21" r="3.7" fill="#59adbd"/><path d="M19 39v-6a5 5 0 0 1 10 0v6" fill="#b94170"/>
    <path d="M3 40q0-8 5-6 6-4 7 6zm30 0q2-9 7-6 5-1 5 6z" fill="#508951"/>`,
  bus: `<rect x="8" y="32" width="7" height="11" rx="2" fill="#1c2933"/><rect x="33" y="32" width="7" height="11" rx="2" fill="#1c2933"/>
    <rect x="6" y="5" width="36" height="34" rx="6" fill="#eda827"/><rect x="9" y="8" width="30" height="19" rx="3" fill="#1b394b"/>
    <path d="M10 14h28v10H10z" fill="#6699ad"/><path d="M11 14h13l-9 10h-4z" fill="#b4d8e0"/>
    <path d="M24 13v12M3 14h4M41 14h4" stroke="#233440" stroke-width="2.5"/>
    <path d="M17 11h14" stroke="#fbc047" stroke-width="2"/><path d="M9 31h6m18 0h6" stroke="white" stroke-width="3"/>
    <path d="M10 37h28M19 32h10" stroke="#384557" stroke-width="3"/>`,
};
const detailedIcons = Object.fromEntries(Object.entries(detail).map(([key, art]) => [key, svg(`
  <ellipse cx="24" cy="42" rx="21" ry="3" fill="#101820" opacity=".55"/>
  <g stroke="#fff" stroke-width="3" stroke-linejoin="round">${art}</g>${art}`)]));

// Ортофото дээрх гэрийг дээрээс харсан байдлаар, бодит голчоор зурна.
export const GER_ICON = svg(`
  <defs><radialGradient id="felt" cx=".68" cy=".65" r=".74">
    <stop stop-color="#fffdf5"/><stop offset=".55" stop-color="#e5dece"/><stop offset="1" stop-color="#948a79"/>
  </radialGradient></defs>
  <circle cx="24" cy="24" r="23" fill="url(#felt)" stroke="#635346" stroke-width="1.3"/>
  <path d="M15 3l18 42M3 15l42 18M3 33l42-18M15 45 33 3" stroke="#91765c" stroke-width=".5"/>
  <circle cx="24" cy="24" r="5" fill="#424f54" stroke="#b15e34" stroke-width="1.6"/>
  <path d="M19 24h10m-5-5v10m-4-9 8 8m0-8-8 8" stroke="#d8a369" stroke-width=".7"/>
  <path d="M20 46h8" stroke="#aa5525" stroke-width="2"/>`);

export function facilityLevel(scale: number) {
  if (scale > 65000) return "region";
  if (scale > 25000) return "district";
  if (scale > 9500) return "project";
  if (scale > 4000) return "street";
  return "close";
}

type Facility = { attributes: { fac_id: number; ftype: string; inside: number }; geometry: { x: number; y: number } };

// Ойрхон цэгүүдийг байрнаас нь хөдөлгөхгүй. Зайг давхарга шүүхэд л дахин олно.
export function facilitySpacing(features: Facility[]) {
  return features.map(({ attributes, geometry: p }) => {
    let distance = Infinity;
    for (const { geometry: q } of features) {
      if (p !== q) distance = Math.min(distance, Math.hypot(p.x - q.x, p.y - q.y));
    }
    return { ...attributes, distance };
  });
}

export function facRenderer(mode: Mode, level: ReturnType<typeof facilityLevel>, spacing?: ReturnType<typeof facilitySpacing>, resolution = 1) {
  const sym = (key: string, inside: boolean, limit = Infinity) => {
    const nominal = { region: inside ? 7 : 5, district: inside ? 15 : 7, project: inside ? 20 : 15, street: 23, close: 34 }[level];
    const size = Math.max(5, Math.min(nominal, Math.floor(limit)));
    const dot = size < 12;
    const px = `${key === "bus" && size >= 15 ? size - 2 : size}px`;
    const href = (dot ? dots : level === "close" && size >= 22 ? detailedIcons : FAC_ICON)[key];
    if (mode === "2d") return { type: "picture-marker", url: href, width: px, height: px };
    return {
      type: "point-3d", symbolLayers: [{ type: "icon", resource: { href }, size: px, anchor: "center" }],
      ...(!dot && {
        verticalOffset: { screenLength: size * .85, minWorldLength: 1.5, maxWorldLength: key === "bus" ? 12 : 42 },
        callout: { type: "line", size: .8, color: [255, 255, 255, .95], border: { color: [15, 25, 40, .5] } },
      }),
    };
  };
  if (mode === "2d" && spacing?.length) return {
    type: "unique-value", field: "fac_id",
    uniqueValueInfos: spacing.map(({ fac_id, ftype, inside, distance }) =>
      ({ value: fac_id, symbol: sym(ftype, !!inside, distance / resolution) })),
  };
  return { type: "unique-value", field: "ftype", field2: "inside", fieldDelimiter: ":",
    uniqueValueInfos: Object.keys(FAC).flatMap(key => [0, 1].map(i => ({ value: `${key}:${i}`, symbol: sym(key, !!i) }))) };
}

export function facilityLabels(mode: Mode) {
  const halo = { color: [18, 31, 43, .92], size: 1.5 };
  // Зэргэлдээ сургууль, эмнэлгийн нэрийг хоёр талд нь байрлуулна.
  return [
    { where: "ftype = 'school'", labelPlacement: "above-left" },
    { where: "ftype = 'health'", labelPlacement: "above-right" },
    { where: "ftype IN ('bus','kinder')", labelPlacement: "above-center" },
  ].map(rule => ({ ...rule, minScale: 4000, labelExpressionInfo: { expression: "$feature.name" },
    symbol: mode === "3d"
      ? { type: "label-3d", symbolLayers: [{ type: "text", material: { color: "white" }, halo, size: 9 }] }
      : { type: "text", color: "white", haloColor: halo.color, haloSize: halo.size, font: { size: 9, weight: "bold" } } }));
}

export function gerRenderer(mode: Mode, latitude = 0, icon = false) {
  // MapView-ийн хэмжээ нь Web Mercator торын метрээр, SceneView-ийнх газрын метрээр.
  const diameter = 6.2 / Math.cos(latitude * Math.PI / 180);
  if (mode === "2d") return {
    type: "simple", symbol: { type: "picture-marker", url: GER_ICON, width: 24, height: 24 },
    visualVariables: [{ type: "size", valueExpression: String(diameter), valueUnit: "meters", valueRepresentation: "diameter" }],
  };
  // бодит 3D mesh дээр гэр өөрөө байгаа → загвар давхардуулахгүй, дээр нь жижиг тэмдэг
  if (icon) return { type: "simple", symbol: { type: "point-3d", symbolLayers: [{ type: "icon", resource: { href: GER_ICON }, size: 9 }] } };
  return { type: "simple", symbol: { type: "point-3d", symbolLayers: [{
    type: "object", resource: { href: "/symbols/ger.glb" }, width: 6.2, depth: 6.2, height: 3.75, anchor: "origin", castShadows: true,
  }] } };
}
