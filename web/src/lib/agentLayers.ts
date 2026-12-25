// Агентуудын зургийн давхаргын тэмдэг, нэр. Түлхүүр нь planning/*.py-ийн R.layer(нэр)-тэй ижил.
import { nf } from "./format";
import type { Cell } from "./agentStore";

export type Props = Record<string, Cell>;
type Class = { v: string; label: string; color: string };
export type LayerStyle = {
  label: string; color: string;
  /** Ангиллаар өнгө: field-ийн утга (true/false бол "true"/"false") */
  field?: string; classes?: Class[];
  /** Шугамын өргөн, цэгийн хэмжээ (pt) */
  size?: number | ((p: Props) => number);
  shape?: "circle" | "square" | "diamond" | "triangle"; dash?: boolean; fill?: number;
  /** Дарахад гарах мэдээлэл: шинж, нэр, нэгж */
  info?: [string, string, string?][];
};
const byDn = (max: number) => (p: Props) => 1.2 + 4 * Math.min(1, Number(p.dn ?? 0) / max);
const OKNO: Class[] = [{ v: "true", label: "нормд нийцсэн", color: "#3f9b63" }, { v: "false", label: "зөрсөн", color: "#d2453a" }];

export const AGENT_LAYER: Record<string, LayerStyle> = {
  // Бүсчлэл
  zone_lot: { label: "Барилгажих нэгжийн дэглэм", color: "#5b8bd0", fill: .5, info: [["rule", "Дэглэм"], ["far", "FAR"], ["bcr", "Барилгажилт", "%"], ["dens", "Нягтрал", "хүн/га"], ["floors", "Давхар"], ["setback", "Барилгын ухралт", "м"], ["zone2040", "2040 оны бүс"], ["flags", "Зөрчил"]] },
  spacing: { label: "Барилга хоорондын зай дутуу", color: "#d2453a", size: 2.4, info: [["rule", "Шаардлага"], ["kind", "Харилцан байрлал"], ["where", "Байршил"], ["a", "Барилга"], ["b", "Хөрш барилга"], ["d", "Бодит зай", "м"], ["need", "Шаардах зай", "м"]] },
  enclosure: { label: "Гудамжны хашигдмал байдал", color: "#5b8bd0", size: 3, info: [["cls", "Гудамж"], ["w", "Фасад хоорондын зай", "м"], ["h", "Барилгын дундаж өндөр", "м"], ["hw", "Өндөр : өргөн"], ["both", "Хоёр талдаа барилгатай", "%"], ["len", "Урт", "м"]] },
  // Зам, явган зам
  street_class: { label: "Гудамжны ангилал", color: "#6b7f95", size: 3, field: "ok", classes: OKNO, info: [["norm_cls", "Нормын ангилал"], ["width", "Зурвасын өргөн", "м"], ["need", "Хэрэгтэй өргөн", "м"], ["slope_max", "Дээд хэвгий", "%"], ["lane", "Зорчих хэсэг", "м"]] },
  sidewalk_new: { label: "Нэмэх явган зам", color: "#0f9aa8", size: 2.6, info: [["cls", "Замын ангилал"], ["side", "Тал"], ["width", "Өргөн", "м"], ["people", "Ашиглах хүн"], ["priority", "Эрэмбэ"], ["len", "Урт", "м"]] },
  crossing: { label: "Явган гарц", color: "#f0a202", size: 4, info: [["why", "Үндэслэл"], ["cls", "Зам"], ["len", "Урт", "м"]] },
  stair: { label: "Шат, налуу зам", color: "#7c3aed", size: 3, info: [["rise", "Өндрийн зөрүү", "м"], ["steps", "Гишгүүр"], ["ramp", "Налуу замын урт", "м"], ["len", "Урт", "м"]] },
  turnaround: { label: "Машин эргэх талбай", color: "#475569", fill: .6, info: [["road", "Гудамж"]] },
  driveway: { label: "Гал түймрийн орц зам", color: "#c2410c", size: 2.2, dash: true, info: [["id", "Барилга"], ["len", "Урт", "м"], ["slope", "Налуу", "%"]] },
  bus_stop_new: { label: "Нэмэх нийтийн тээврийн буудал", color: "#1d4ed8", shape: "circle", size: 11, info: [["road", "Гудамж"], ["gain", "Нэмж хамрах хүн"]] },
  parking: { label: "Зогсоол", color: "#64748b", shape: "square", size: 7, fill: .55, info: [["kind", "Байрлал"], ["stalls", "Зогсоолын тоо"], ["levels", "Давхар"]] },
  // Инженерийн бэлтгэл
  storm: { label: "Борооны усны шугам", color: "#0f9aa8", size: byDn(1200), info: [["dn", "Голч", "мм"], ["q", "Урсгал", "л/с"], ["slope", "Хэвгий"], ["depth", "Гүн", "м"], ["len", "Урт", "м"]] },
  storm_out: { label: "Борооны ус гарах цэг", color: "#0b7285", shape: "triangle", size: 11, info: [["q", "Урсгал", "л/с"], ["before", "Барилгажихаас өмнө", "л/с"], ["v", "Далд сав", "м³"]] },
  inlet: { label: "Ус хүлээн авах худаг", color: "#66c2cd", shape: "square", size: 4 },
  culvert: { label: "Үерийн гарц", color: "#1e3a8a", shape: "diamond", size: 9, info: [["road", "Зам"], ["q", "Үерийн урсгал", "м³/с"], ["years", "Давтамж", "жил"], ["size", "Нээлхий"], ["area_ha", "Ус хурах талбай", "га"]] },
  retention: { label: "Ус саатуулах талбай", color: "#38bdf8", fill: .5, info: [["v", "Эзлэхүүн", "м³"]] },
  wall: { label: "Тулах хана", color: "#7f1d1d", size: 2.6, info: [["h", "Өндөр", "м"]] },
  // Ус, ариутгах татуурга
  water: { label: "Усны шугам", color: "#2470d8", size: byDn(400), info: [["dn", "Голч", "мм"], ["q", "Урсгал", "л/с"], ["v", "Хурд", "м/с"], ["zone", "Даралтын бүс"], ["len", "Урт", "м"]] },
  water_house: { label: "Барилгын усны холболт", color: "#7fb2ef", size: 1 },
  hydrant: { label: "Галын гидрант", color: "#d2453a", shape: "circle", size: 6, info: [["no", "Дугаар"]] },
  water_source: { label: "Ус авах цэг", color: "#0b4fb3", shape: "diamond", size: 13, info: [["q", "Урсгал", "л/с"], ["H", "Шаардах түвшин", "м"], ["zone", "Даралтын бүс"]] },
  water_station: { label: "Ус өргөх станц", color: "#0b4fb3", shape: "square", size: 12, info: [["q", "Урсгал", "л/с"], ["H", "Түвшин", "м"]] },
  sewer: { label: "Бохирын шугам", color: "#8a5a2b", size: byDn(600), info: [["dn", "Голч", "мм"], ["q", "Урсгал", "л/с"], ["depth", "Дээд гүн", "м"], ["slope", "Хэвгий"], ["len", "Урт", "м"]] },
  sewer_out: { label: "Бохирын холбох цэг", color: "#5c3a17", shape: "triangle", size: 11, info: [["q", "Урсгал", "л/с"], ["depth", "Гүн", "м"]] },
  sewer_pump: { label: "Бохир өргөх станц", color: "#5c3a17", shape: "square", size: 11, info: [["lift", "Өргөх өндөр", "м"], ["q", "Урсгал", "л/с"]] },
  // Дулаан
  heat: { label: "Дулааны шугам", color: "#d2453a", size: byDn(500), info: [["dn", "Голч", "мм"], ["q", "Ачаалал", "МВт"], ["v", "Хурд", "м/с"], ["zone", "Бүс"], ["len", "Урт", "м"]] },
  heat_house: { label: "Барилгын дулааны салаа", color: "#ef9a94", size: 1 },
  heat_point: { label: "Дулааны дэд төв", color: "#b91c1c", shape: "square", size: 6, info: [["kind", "Төрөл"], ["q", "Ачаалал", "кВт"]] },
  heat_link: { label: "Дулааны нөөц холбоос", color: "#f59e0b", size: 3, dash: true, info: [["dn", "Голч", "мм"], ["len", "Урт", "м"]] },
  heat_source: { label: "Дулаан авах цэг", color: "#7f1d1d", shape: "diamond", size: 13, info: [["q", "Ачаалал", "МВт"]] },
  // Цахилгаан
  power_10: { label: "10 кВ кабель", color: "#7c3aed", size: 2.8, info: [["ring", "Цагираг"], ["a", "Эхлэл"], ["b", "Төгсгөл"], ["section", "Огтлол", "мм²"], ["len", "Урт", "м"]] },
  power_04: { label: "0.4 кВ кабель", color: "#c08ae8", size: 1.5, info: [["kw", "Ачаалал", "кВт"], ["cables", "Кабелийн тоо"], ["section", "Огтлол", "мм²"], ["du_pct", "Хүчдэлийн уналт", "%"], ["tp", "Дэд станц"]] },
  substation: { label: "10/0.4 кВ дэд станц", color: "#5b21b6", shape: "square", size: 12, info: [["no", "Дугаар"], ["kva", "Трансформатор", "кВА"], ["load_kva", "Ачаалал", "кВА"], ["load_pct", "Ачаалалт", "%"], ["one_pct", "Нэг трансформатор тасрахад", "%"], ["flats", "Айл"]] },
  power_source: { label: "10 кВ тэжээлийн цэг", color: "#3b0764", shape: "diamond", size: 13, info: [["no", "Дугаар"]] },
  light: { label: "Гудамжны гэрэл", color: "#f0b429", shape: "circle", size: 4, info: [["w", "Чадал", "Вт"], ["h", "Тулгуурын өндөр", "м"], ["cls", "Гэрэлтүүлгийн ангилал"], ["norm", "Шаардах гэрэлтүүлэг", "лк"]] },
  // Коридор
  corridor: { label: "Шугам сүлжээний байршил", color: "#3f9b63", size: 3.6, field: "sol", classes: [
    { v: "out", label: "зорчих хэсгээс гадна", color: "#3f9b63" }, { v: "lane", label: "нэг хэсэг нь зорчих хэсгийн доор", color: "#e0a030" },
    { v: "tunnel", label: "хамтын хонгил", color: "#7c3aed" }, { v: "none", label: "багтахгүй", color: "#d2453a" }, { v: "data", label: "суурь зураг зөрсөн", color: "#94a3b8" }],
    info: [["nets", "Шугамууд"], ["need", "Хэрэгтэй өргөн", "м"], ["have", "Байгаа өргөн", "м"], ["under", "Зорчих хэсэгт"], ["len", "Урт", "м"]] },
  // Нийгмийн дэд бүтэц
  social_school: { label: "Сургууль, цэцэрлэгийн ачаалал", color: "#f4a62a", shape: "circle", size: 12, info: [["name", "Нэр"], ["kind", "Төрөл"], ["form", "Хэлбэр"], ["seats", "Суудал"], ["assigned", "Хуваарилсан хүүхэд"], ["load_pct", "Ачаалал", "%"], ["m2_seat", "Нэг суудалд газар", "м²"]] },
  social_site: { label: "Нэмж байршуулах боломжит газар", color: "#2f9e8f", shape: "square", size: 11, fill: .55, info: [["kind", "Төрөл"], ["seats", "Суудал"], ["m2", "Талбай", "м²"], ["place", "Байрлал"], ["lost_hh", "Хасагдах сууц"]] },
  social_point: { label: "Үйлчилгээний байр", color: "#a14ad0", shape: "diamond", size: 9, info: [["name", "Төрөл"], ["m2", "Талбай", "м²"], ["bld", "Барилга"], ["people", "Үйлчлэх хүн"]] },
  social_gap: { label: "Зайн нормоос гадуур үлдсэн барилга", color: "#d2453a", shape: "circle", size: 7, info: [["kind", "Үйлчилгээ"], ["bld", "Барилга"], ["dist", "Алхах зай", "м"], ["limit", "Зөвшөөрөх зай", "м"], ["people", "Оршин суугч"]] },
  // Ногоон, орчин
  sun: { label: "Барилгын нарны тусгал", color: "#f0b429", shape: "circle", size: 7, field: "ok", classes: OKNO, info: [["bld", "Барилга"], ["hours", "Нарны тусгал", "цаг"]] },
  sun_yard: { label: "Хашааны нарны тусгал", color: "#f7d774", fill: .45, field: "ok", classes: OKNO, info: [["hours", "Нарны тусгал", "цаг"], ["share", "Нартай хэсэг", "%"]] },
  yard: { label: "Хашааны талбайн хүрэлцээ", color: "#58b98a", fill: .45, field: "ok", classes: OKNO, info: [["m2pp", "Нэг хүнд", "м²"]] },
  waste_site: { label: "Хог цуглуулах цэг", color: "#475569", shape: "square", size: 9, info: [["people", "Үйлчлэх хүн"], ["containers", "Сав"]] },
  green_gap: { label: "Ногоон талбайгаас хол барилга", color: "#d2453a", shape: "circle", size: 7, info: [["bld", "Барилга"], ["dist", "Алхах зай", "м"]] },
  play: { label: "Хүүхдийн тоглоомын талбай", color: "#f59e0b", fill: .6, info: [["m2", "Талбай", "м²"], ["hours", "Нарны тусгал", "цаг"]] },
  noise: { label: "Замын чимээ нормоос их барилга", color: "#a14ad0", shape: "circle", size: 7, info: [["bld", "Барилга"], ["dba", "Фасад дахь түвшин", "дБА"]] },
  // Газар чөлөөлөлт
  clear_parcel: { label: "Чөлөөлөх нэгж талбар", color: "#94a3b8", fill: .5, field: "regime", classes: [
    { v: "Өмчлөх эрх хүчинтэй", label: "өмчлөх эрх хүчинтэй", color: "#5b8bd0" }, { v: "Эзэмших эрх хүчинтэй", label: "эзэмших эрх хүчинтэй", color: "#58b98a" },
    { v: "Цуцлагдсан, хугацаа дууссан", label: "цуцлагдсан, хугацаа дууссан", color: "#d2453a" }, { v: "Шинэчлэх, төсөл, тодорхойгүй төлөвтэй", label: "тодорхойгүй төлөвтэй", color: "#e0a030" }],
    info: [["regime", "Эрхийн нөхцөл"], ["phase", "Үе шат"], ["area", "Талбай", "м²"]] },
  phase: { label: "Хэрэгжүүлэх үе шат", color: "#5b8bd0", fill: .4, field: "phase", classes: [
    { v: "1", label: "1-р үе шат", color: "#2470d8" }, { v: "2", label: "2-р үе шат", color: "#0f9aa8" }, { v: "3", label: "3-р үе шат", color: "#e0a030" },
    { v: "4", label: "4-р үе шат", color: "#a14ad0" }, { v: "5", label: "5-р үе шат", color: "#d2453a" }, { v: "6", label: "6-р үе шат", color: "#64748b" }],
    info: [["phase", "Үе шат"], ["hh_out", "Нүүлгэн шилжүүлэх өрх"], ["flats", "Ашиглалтад орох сууц"], ["note", "Хугацаа"]] },
};
/** 05-ын бүсчилсэн зургийн товч бүр: нэг чиглэл, эсвэл түүний нэг сүлжээ. off — асаахад эхлээд нуугдмал дэд давхарга. */
export type NetGroup = { id: string; label: string; color: string; domain: string; keys: string[]; off?: string[] };
export const NET_GROUPS: NetGroup[] = [
  { id: "transport", label: "Зам, явган зам", color: "#0f9aa8", domain: "transport", keys: ["sidewalk_new", "crossing", "stair", "bus_stop_new", "parking", "turnaround", "driveway", "street_class"], off: ["parking", "turnaround", "driveway", "street_class"] },
  { id: "storm", label: "Борооны ус", color: "#0891b2", domain: "prep", keys: ["storm", "storm_out", "retention", "culvert", "inlet", "wall"], off: ["culvert", "inlet", "wall"] },
  { id: "water", label: "Цэвэр ус", color: "#2470d8", domain: "water", keys: ["water", "water_source", "water_station", "hydrant", "water_house"], off: ["water_house"] },
  { id: "sewer", label: "Бохир ус", color: "#8a5a2b", domain: "water", keys: ["sewer", "sewer_out", "sewer_pump"] },
  { id: "heat", label: "Дулаан", color: "#d2453a", domain: "heat", keys: ["heat", "heat_source", "heat_point", "heat_link", "heat_house"], off: ["heat_link", "heat_house"] },
  { id: "power", label: "Цахилгаан", color: "#7c3aed", domain: "power", keys: ["power_10", "power_04", "substation", "power_source"] },
  { id: "light", label: "Гэрэлтүүлэг", color: "#f0b429", domain: "power", keys: ["light"] },
  { id: "corridor", label: "Шугамын зурвас", color: "#3f9b63", domain: "corridor", keys: ["corridor"] },
  { id: "social", label: "Нийгмийн үйлчилгээ", color: "#a14ad0", domain: "social", keys: ["social_school", "social_point", "social_gap", "social_site"], off: ["social_gap"] },
  { id: "green", label: "Орчин, тохижилт", color: "#58b98a", domain: "green", keys: ["play", "waste_site", "yard", "sun", "noise", "green_gap", "sun_yard"], off: ["yard", "sun", "noise", "green_gap", "sun_yard"] },
  { id: "zoning", label: "Барилгажилтын дэглэм", color: "#5b8bd0", domain: "zoning", keys: ["zone_lot", "spacing", "enclosure"], off: ["enclosure"] },
  { id: "phase", label: "Хэрэгжүүлэх үе шат", color: "#64748b", domain: "clearance", keys: ["phase", "clear_parcel"], off: ["clear_parcel"] },
];
/** Шугам сүлжээний товчнууд; үлдсэн нь бусад чиглэл */
export const PIPES = ["storm", "water", "sewer", "heat", "power", "light"];
/** Нэг гудамжаар явах шугамын эгнээний дараалал: зэрэг асаахад зэрэгцэж зурагдана */
export const LANES = ["power_04", "power_10", "water", "corridor", "sewer", "storm", "heat", "heat_link"];
/** Хэрэгслийн код → зураг, картад гарах нэр */
const WORD: Record<string, string> = {
  school: "сургууль", kinder: "цэцэрлэг", clinic: "өрхийн эрүүл мэндийн төв",
  perimeter: "хорооллын гол гудамж", collector: "цуглуулах гудамж", local: "хорооллын гудамж", inner: "хорооллын гудамж", link: "холбоос гудамж", access: "нэвтрэх зам", arterial: "гол зам", service: "үйлчилгээний зам",
};
/** Тэмдэглээгүй давхарга ч харагдана: нэр нь түлхүүрээрээ */
export const styleOf = (k: string): LayerStyle => AGENT_LAYER[k] ?? { label: k, color: "#64748b", size: 6 };
export const colorOf = (s: LayerStyle, p: Props) => (s.field ? s.classes?.find((c) => c.v === String(p[s.field!]))?.color : undefined) ?? s.color;
export const sizeOf = (s: LayerStyle, p: Props) => (typeof s.size === "function" ? s.size(p) : s.size ?? 2);
export const cell = (v: Cell | Cell[] | undefined): string => (v == null ? "—" : Array.isArray(v) ? v.map(cell).join("–") : typeof v === "boolean" ? (v ? "тийм" : "үгүй")
  : typeof v === "number" ? nf(v, Number.isInteger(v) || Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2) : WORD[v] ?? v);
