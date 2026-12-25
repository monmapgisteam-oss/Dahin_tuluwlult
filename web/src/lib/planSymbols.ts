// Хувилбарын «Давхар» харагдац: нэг өнгийн (цэнхэр) дараалал, нам → өндөр
export const FLOOR_BREAKS: [number, number, string, string][] = [
  [0, 3.5, "#c9dcf0", "1–3 давхар"], [3.5, 6.5, "#8fb7e0", "4–6 давхар"], [6.5, 9.5, "#5590c8", "7–9 давхар"], [9.5, 13.5, "#2f6aa8", "10–13 давхар"], [13.5, 99, "#1b4475", "14+ давхар"]];
export const STREET_ROLE = {
  main: { label: "Шинэ хорооллын гол гудамж", color: "#374d68" },
  local: { label: "Шинэ хорооллын гудамж", color: "#72869d" },
  existing: { label: "Одоогийн зам · хэвээр", color: "#abb5bf" },
};
/** «Гудамж» харагдац: одоогийн зам саарал, шинээр төлөвлөсөн гудамж төрлөөрөө өнгөтэй (cls = plan_streets-ийн ангилал). */
export const STREET_TYPE = {
  main: { label: "Шинэ хорооллын гол гудамж", color: "#c2410c", cls: ["perimeter", "collector"] },
  local: { label: "Шинэ хорооллын гудамж", color: "#f08c2e", cls: ["local", "inner"] },
  link: { label: "Холбоос · одоогийн мухар замыг холбосон", color: "#7c3aed", cls: ["link"] },
  access: { label: "Нэвтрэх · барилгад хүрэх", color: "#0f9aa8", cls: ["access"] },
  existing: { label: "Одоогийн зам · хэвээр", color: "#98a3ae", cls: ["existing"] },
};
export const RETAINED = { label: "Үлдэх барилга", color: "#a8b4c2" };
/** Бүсчилсэн зураг: шинэ зүйл тод, ногоон ба үлдэх зүйл бүдэг. Нэг утга — нэг өнгө. */
export const DISTRICT_BLD = {
  res: { label: "Сууц", color: "#2f6fb8" }, work: { label: "Үйлчилгээ, ажлын байр", color: "#7d55b8" },
  school: { label: "Сургууль", color: "#f09a1a" }, kinder: { label: "Цэцэрлэг", color: "#e2506a" },
};
export const DISTRICT_STREET = { label: "Гудамж", color: "#e2621b" };
export const DISTRICT_GREEN = {
  park: { label: "Цэцэрлэгт хүрээлэн, хашаа", color: "#7cc79b", alpha: .55 },
  slope: { label: "Энгэрийн хамгаалалтын ногоон", color: "#b3c79a", alpha: .38 },
  corridor: { label: "Үерийн ус өнгөрөх зурвас", color: "#7cc4d6", alpha: .55 },
};
export const SCEN_ROLE = {
  res: { label: "Орон сууц", color: "#78aadd" }, school: { label: "Сургууль", color: "#f4b449" }, kinder: { label: "Цэцэрлэг", color: "#e87486" },
};
export const GREEN_ROLE = {
  park: { label: "Цэцэрлэгт хүрээлэн, бичил парк", color: "#58b98a" },
  court: { label: "Хашааны ногоон талбай", color: "#addba2" },
  corridor: { label: "Үерийн ногоон коридор", color: "#49b6c5" },
  slope: { label: "Хамгаалалтын ногоон", color: "#a2b78b" },
};
export const GREEN = { ...GREEN_ROLE, pocket: GREEN_ROLE.park, yard: GREEN_ROLE.court };
/** 05 · ерөнхий төлөвлөгөөний зургийн өнгө (planning/master_art.py-тэй ижил) */
export const MASTER_BLD = [
  { label: "Орон сууц", color: "#4a7fc0" }, { label: "Сургууль", color: "#f6b93b" }, { label: "Цэцэрлэг", color: "#f58fb0" },
];
export const MASTER_KEY = [
  { label: "Цэцэрлэгт хүрээлэн", color: "#c0c97d" }, { label: "Ой", color: "#7f9150" }, { label: "Ус", color: "#56b4de" }, { label: "Мөсөн гулгуур", color: "#d3ecf8" },
];
export const RETAINED_KEY = { label: "Үлдэх барилга", color: "#e0e3e6" };
