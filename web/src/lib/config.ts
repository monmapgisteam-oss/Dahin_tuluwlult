// Үзүүлэлт, норм, ангилал — нэр, эх сурвалж. Тоон утга: src/config/params.json (Python шинжилгээтэй хуваалцана).
// ТААМАГЛАЛ = концепц шатны сонголт; ШАЛГАХ = нормын заалтыг баталгаажуулах.
import params from "@/config/params.json";

export type Mode = "band" | "higher" | "lower";
export type Cat = "urban" | "logistic" | "social" | "hazard";
export type Flag = "ТААМАГЛАЛ" | "ШАЛГАХ" | "";
export type Indicator = {
  id: string; cat: Cat; mode: Mode; weight: number; decimals: number;
  hardMin?: number; hardMax?: number; optMin?: number; optMax?: number; target?: number; best?: number;
  byType?: "far" | "bcr"; ref?: boolean; radius?: number;
};
export const P = params;
export const INDICATORS = params.indicators as Indicator[];

export const CATS: { key: Cat; label: string; short: string; color: string }[] = [
  { key: "urban", label: "Хот төлөвлөлтийн үзүүлэлт", short: "Хот төлөвлөлт", color: "var(--viz-1)" },
  { key: "logistic", label: "Логистик, хүртээмж", short: "Логистик", color: "var(--viz-2)" },
  { key: "social", label: "Нийгмийн дэд бүтэц", short: "Нийгмийн дэд бүтэц", color: "var(--viz-3)" },
  { key: "hazard", label: "Гамшгийн эрсдэл, инженерийн бэлтгэл (ИБАХ)", short: "Гамшгийн эрсдэл / ИБАХ", color: "var(--viz-4)" },
];

export const IND: Record<string, { name: string; short: string; unit: string; norm: string; flag: Flag }> = {
  far: { name: "FAR", short: "FAR", unit: "", norm: "БНбД 30-01-24, Хүснэгт 6.1 — кварталын төрлөөр дээд хязгаар", flag: "ШАЛГАХ" },
  bcr: { name: "BCR", short: "BCR", unit: "%", norm: "БНбД 30-01-24, Хүснэгт 6.1 — кварталын төрлөөр дээд хязгаар", flag: "ШАЛГАХ" },
  density: { name: "Хүн амын нягтрал", short: "Нягтрал", unit: "хүн/га", norm: "БНбД 30-01-24, 6.9 — 300–450 хүн/га", flag: "" },
  green: { name: "Нэг хүнд ногдох ногоон байгууламж", short: "Ногоон", unit: "м²/хүн", norm: "БНбД 30-01-24, Хүснэгт 8.2 — хорооллын 6.0 м²/хүн (300 м орчмоор)", flag: "" },
  bus: { name: "Нийтийн тээврийн буудлын хүртээмж", short: "Нийтийн тээвэр", unit: "%", norm: "БНбД 30-01-24, 10.22 — буудал хүртэл явган 500 м", flag: "" },
  arterial: { name: "Гол гудамж хүртэлх зай", short: "Гол гудамж", unit: "м", norm: "Магистраль / цуглуулах гудамж хүртэл ≤ 300 м", flag: "ТААМАГЛАЛ" },
  streetDensity: { name: "Гудамж замын сүлжээний нягтрал", short: "Замын нягтрал", unit: "км/км²", norm: "Лавлагаа — оноонд орохгүй", flag: "" },
  kinder: { name: "Цэцэрлэгийн хүртээмж", short: "Цэцэрлэг", unit: "%", norm: "Радиус доторх хүн амын хамралт 100%", flag: "ШАЛГАХ" },
  school: { name: "Сургуулийн хүртээмж", short: "Сургууль", unit: "%", norm: "Радиус доторх хүн амын хамралт 100%", flag: "ШАЛГАХ" },
  health: { name: "Эрүүл мэндийн байгууллагын хүртээмж", short: "Эрүүл мэнд", unit: "%", norm: "Радиус доторх хүн амын хамралт 100%", flag: "ШАЛГАХ" },
  slope: { name: "Гадаргын налуу", short: "Налуу", unit: "%", norm: "Барилгажилтад ≤ 8% тохиромжтой, 25%-иас дээш тохиромжгүй", flag: "ТААМАГЛАЛ" },
  flood: { name: "Үерийн замд өртөх талбай", short: "Үерийн зам", unit: "%", norm: "Урсацын хуримтлалын шугамын зурваст орох талбайн хувь — 0%", flag: "ТААМАГЛАЛ" },
};

// Онооны 5 түвшин — зөөлөн өнгө (ногооноос улаан)
export const SCORE_LEVELS = [
  { min: 85, max: 101, label: "Маш сайн", color: "#4f9d69", ink: "#06150b" },
  { min: 65, max: 85, label: "Сайн", color: "#9cc97a", ink: "#1a1205" },
  { min: 45, max: 65, label: "Дунд", color: "#ead27e", ink: "#1a1205" },
  { min: 25, max: 45, label: "Муу", color: "#e8a96c", ink: "#1a1205" },
  { min: 0, max: 25, label: "Маш муу", color: "#cf6b62", ink: "#1a0605" },
] as const;
export const NO_DATA = "#64748b";

// Current conditions use the same score breaks as the other analyses.
const currentColors = ["#167966", "#69b7a2", "#f3d58d", "#eaa37b", "#c65d61"];
export const CURRENT_LEVELS = SCORE_LEVELS.map((level, index) => ({
  ...level, color: currentColors[index], ink: index === 0 ? "#ffffff" : "#101722",
}));
export const CURRENT_UNSCORED = { label: "Оноогүй", color: "#cdd4d9", ink: "#243748" };

export const UTYPE: Record<string, { label: string; color: string; norm: string }> = {
  ger: { label: "Гэр хороолол", color: "#00CEE7", norm: "Хашаатай амины сууц" },
  apt: { label: "Орон сууц", color: "#FC3558", norm: "Олон давхар орон сууц" },
  mixed: { label: "Үйлчилгээ, холимог", color: "#FFCF24", norm: "Олон төрлийн барилгажилт" },
  industrial: { label: "Үйлдвэр, агуулах", color: "#9847F5", norm: "Үйлдвэрлэл, агуулах зонхилсон" },
  public: { label: "Нийгэм, олон нийт", color: "#86D93E", norm: "Нийгэм, олон нийтийн" },
  vacant: { label: "Барилгажаагүй газар", color: "#A3B2C9", norm: "—" },
};
export const HH: Record<string, readonly [string, string]> = {
  ger: ["Гэр", "#93bada"], house: ["Байшин", "#6a98b8"],
  apt: ["Орон сууц", "#457cad"], mixedres: ["Үйлчилгээтэй орон сууц", "#777cab"],
};
// Газрын зураг дээр барилгын 10 зориулалтыг (ug) 5 бүлгээр тодруулна.
export const BLD_GROUP = {
  house: "Амины сууц", apt: "Орон сууц", service: "Үйлчилгээ, нийгэм",
  industrial: "Үйлдвэр, агуулах", aux: "Туслах, бусад",
} as const;
export type BuildingGroup = keyof typeof BLD_GROUP;
export type StructureGroup = BuildingGroup | "ger";
export type BuildingStyle = StructureGroup | "all" | "outline";
export const BUILDING_COLORS = {
  "2d": { base: "#ffffff", dim: "#c4cad0", active: "#22d8f5" },
  "3d": { base: "#ffffff", dim: "#d3d8dc", active: "#14c6ea" },
};
const USE: Record<string, [string, BuildingGroup]> = {
  house: ["Амины / гэр хорооллын сууц", "house"], aux: ["Туслах (гараж, амбаар)", "aux"],
  apt: ["Орон сууц", "apt"], mixedres: ["Үйлчилгээтэй орон сууц", "apt"],
  commercial: ["Үйлчилгээ, оффис", "service"], public: ["Төр, олон нийт", "service"],
  edu: ["Боловсрол", "service"], health: ["Эрүүл мэнд", "service"],
  industrial: ["Үйлдвэр, агуулах", "industrial"], other: ["Тодорхойгүй", "aux"],
};
export const BLD_USE: Record<string, { label: string; group: BuildingGroup }> = Object.fromEntries(
  Object.entries(USE).map(([k, [label, group]]) => [k, { label, group }]));
export const FAC: Record<string, { label: string; color: string }> = {
  bus: { label: "Нийтийн тээврийн буудал", color: "#f1c40f" }, kinder: { label: "Цэцэрлэг", color: "#e879b9" },
  school: { label: "Сургууль (ЕБС)", color: "#60a5fa" }, health: { label: "Эрүүл мэндийн байгууллага", color: "#f87171" },
};
