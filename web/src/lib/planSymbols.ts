// Хувилбарын «Давхар» харагдац: нэг өнгийн (цэнхэр) дараалал, нам → өндөр
export const FLOOR_BREAKS: [number, number, string, string][] = [
  [0, 3.5, "#c9dcf0", "1–3 давхар"], [3.5, 6.5, "#8fb7e0", "4–6 давхар"], [6.5, 9.5, "#5590c8", "7–9 давхар"], [9.5, 13.5, "#2f6aa8", "10–13 давхар"], [13.5, 99, "#1b4475", "14+ давхар"]];
export const STREET_ROLE = {
  main: { label: "Шинэ гол гудамж", color: "#374d68" },
  local: { label: "Шинэ дотоод гудамж", color: "#72869d" },
  existing: { label: "Одоогийн зам · хэвээр", color: "#abb5bf" },
};
/** «Гудамж» харагдац: одоогийн зам саарал, шинээр төлөвлөсөн гудамж төрлөөрөө өнгөтэй (cls = plan_streets-ийн ангилал). */
export const STREET_TYPE = {
  main: { label: "Шинэ гол гудамж", color: "#c2410c", cls: ["perimeter", "collector"] },
  local: { label: "Шинэ дотоод гудамж", color: "#f08c2e", cls: ["local", "inner"] },
  link: { label: "Холбоос · одоогийн мухар замыг холбосон", color: "#7c3aed", cls: ["link"] },
  access: { label: "Нэвтрэх · барилгад хүрэх", color: "#0f9aa8", cls: ["access"] },
  existing: { label: "Одоогийн зам · хэвээр", color: "#98a3ae", cls: ["existing"] },
};
export const RETAINED = { label: "Үлдэх барилга", color: "#a8b4c2" };
export const DISTRICT_HOME = [
  { label: "Сууц · 1–3 давхар", color: "#a9cbee" },
  { label: "Сууц · 4 давхар", color: "#78aadd" },
  { label: "Сууц · 5+ давхар", color: "#3f77b5" },
  { label: "Үйлчилгээ, ажлын байр", color: "#8b6fc0" },
];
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
