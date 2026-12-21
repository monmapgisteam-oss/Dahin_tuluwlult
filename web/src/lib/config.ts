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
  { key: "social", label: "Нийгмийн дэд бүтэц", short: "Нийгмийн", color: "var(--viz-3)" },
  { key: "hazard", label: "Гамшиг, инженерийн бэлтгэл (ИБАХ)", short: "Гамшиг / ИБАХ", color: "var(--viz-4)" },
];

export const IND: Record<string, { name: string; short: string; unit: string; norm: string; flag: Flag }> = {
  far: { name: "FAR — барилгажилтын нягтралын коэффициент", short: "FAR", unit: "", norm: "БНбД 30-01-24, Хүснэгт 6.1 — хэсгийн төрлөөр дээд хязгаар", flag: "ШАЛГАХ" },
  bcr: { name: "BCR — барилгажилтын нягтрал", short: "BCR", unit: "%", norm: "БНбД 30-01-24, Хүснэгт 6.1 — хэсгийн төрлөөр дээд хязгаар", flag: "ШАЛГАХ" },
  density: { name: "Хүн амын нягтшил", short: "Нягтшил", unit: "хүн/га", norm: "БНбД 30-01-24, 6.9 — 300–450 хүн/га", flag: "" },
  green: { name: "Нэг хүнд ногдох ногоон байгууламж", short: "Ногоон", unit: "м²/хүн", norm: "БНбД 30-01-24, Хүснэгт 8.2 — хорооллын 6.0 м²/хүн (300 м орчмоор)", flag: "" },
  bus: { name: "Автобусны буудлын хүртээмж", short: "Автобус", unit: "%", norm: "БНбД 30-01-24, 10.22 — буудал хүртэл явган 500 м", flag: "" },
  arterial: { name: "Гол гудамж хүртэлх зай", short: "Гол гудамж", unit: "м", norm: "Магистраль / цуглуулах гудамж хүртэл ≤ 300 м", flag: "ТААМАГЛАЛ" },
  streetDensity: { name: "Гудамж замын сүлжээний нягтрал", short: "Замын нягтрал", unit: "км/км²", norm: "Лавлагаа — оноонд орохгүй", flag: "" },
  kinder: { name: "Цэцэрлэгийн хүртээмж", short: "Цэцэрлэг", unit: "%", norm: "Радиус доторх хүн амын хамралт 100%", flag: "ШАЛГАХ" },
  school: { name: "Сургуулийн хүртээмж", short: "Сургууль", unit: "%", norm: "Радиус доторх хүн амын хамралт 100%", flag: "ШАЛГАХ" },
  health: { name: "Эмнэлгийн хүртээмж", short: "Эмнэлэг", unit: "%", norm: "Радиус доторх хүн амын хамралт 100%", flag: "ШАЛГАХ" },
  slope: { name: "Гадаргын налуу", short: "Налуу", unit: "%", norm: "Барилгажилтад ≤ 8% тохиромжтой, 25%-иас дээш тохиромжгүй", flag: "ТААМАГЛАЛ" },
  flood: { name: "Үерийн замд өртөх талбай", short: "Үерийн зам", unit: "%", norm: "Урсацын хуримтлалын шугамын зурваст орох талбайн хувь — 0%", flag: "ТААМАГЛАЛ" },
};

export const SCORE_LEVELS = [
  { min: 85, max: 101, label: "Маш сайн", color: "#16a34a", ink: "#06150b" },
  { min: 65, max: 85, label: "Сайн", color: "#a3d84a", ink: "#1a1205" },
  { min: 45, max: 65, label: "Дунд", color: "#facc15", ink: "#1a1205" },
  { min: 25, max: 45, label: "Муу", color: "#f59e0b", ink: "#1a1205" },
  { min: 0, max: 25, label: "Маш муу", color: "#b91c1c", ink: "#ffffff" },
] as const;
export const NO_DATA = "#64748b";

export const UTYPE: Record<string, { label: string; color: string; norm: string }> = {
  ger: { label: "Гэр хороолол", color: "#c97d55", norm: "Хашаатай амины сууц" },
  apt: { label: "Орон сууц", color: "#5f93d6", norm: "Олон давхар орон сууц" },
  mixed: { label: "Үйлчилгээ, холимог", color: "#958ad6", norm: "Олон төрлийн барилгажилт" },
  public: { label: "Нийгэм, олон нийт", color: "#3aa588", norm: "Нийгэм, олон нийтийн" },
  vacant: { label: "Сул талбай", color: "#7d8886", norm: "—" },
};
export const BLD_USE: Record<string, { label: string; color: string }> = {
  house: { label: "Амины / гэр хорооллын сууц", color: "#c97d55" }, aux: { label: "Туслах (гараж, амбаар)", color: "#8a8f96" },
  apt: { label: "Орон сууц", color: "#5f93d6" }, mixedres: { label: "Үйлчилгээтэй орон сууц", color: "#6fb1e0" },
  commercial: { label: "Үйлчилгээ, оффис", color: "#958ad6" }, public: { label: "Төр, олон нийт", color: "#3aa588" },
  edu: { label: "Боловсрол", color: "#bf9440" }, health: { label: "Эрүүл мэнд", color: "#d07070" },
  industrial: { label: "Үйлдвэр, агуулах", color: "#7a6a5a" }, other: { label: "Тодорхойгүй", color: "#6b7280" },
};
export const FAC: Record<string, { label: string; color: string }> = {
  bus: { label: "Автобусны буудал", color: "#f1c40f" }, kinder: { label: "Цэцэрлэг", color: "#e879b9" },
  school: { label: "Сургууль (ЕБС)", color: "#60a5fa" }, health: { label: "Эмнэлэг", color: "#f87171" },
};
export const PHASE = ["—", "I ээлж", "II ээлж", "III ээлж"];
export const PHASE_COLOR = ["#475569", "#3cc2ab", "#bf9440", "#958ad6"];
