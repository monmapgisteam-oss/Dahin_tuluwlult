// Нэгж өртөг (USD, НӨАТ-гүй) — БҮГД ТААМАГЛАЛ: Бөөрөлжүүт төслийн санхүүгийн загварын эрэмбийн үнэ + газар чөлөөлөлтийн таамаг.
// ШАЛГАХ: Барилгын яамны өртгийн норм, Нийслэлийн газар чөлөөлөлтийн үнэлгээ, зах зээлийн үнэ, ТЭЗҮ.
export type Group = "reloc" | "build" | "social" | "road" | "utility" | "green" | "parking" | "prep";
export const GROUP: Record<Group, { label: string; color: string }> = {
  reloc: { label: "Газар чөлөөлөлт, нүүлгэн шилжүүлэлт", color: "var(--viz-5)" },
  build: { label: "Орон сууц, үйлчилгээний барилга", color: "var(--viz-1)" },
  social: { label: "Сургууль, цэцэрлэг", color: "var(--viz-4)" },
  road: { label: "Гудамж, зам", color: "var(--viz-2)" },
  utility: { label: "Инженерийн шугам сүлжээ", color: "var(--viz-6)" },
  green: { label: "Ногоон байгууламж", color: "var(--viz-3)" },
  parking: { label: "Авто зогсоол", color: "var(--viz-7)" },
  prep: { label: "Инженерийн бэлтгэл (ИБАХ)", color: "var(--viz-8)" },
};
export type Item = { k: string; label: string; unit: string; group: Group; usd: number };
export const ITEMS: Item[] = [
  { k: "landOwn", label: "Өмчилсөн газрын нөхөх олговор", unit: "м²", group: "reloc", usd: 150 },
  { k: "landPoss", label: "Эзэмшиж буй газрын нөхөх олговор", unit: "м²", group: "reloc", usd: 100 },
  // 2 давхар барилгатай (шар) талбарыг нураана — газрын үнэ өндөр тул нэмэгдэл олговор (ТААМАГЛАЛ ≈ газрын үнийн 30%)
  { k: "land2F", label: "2 давхар барилгатай талбарын газрын нэмэгдэл", unit: "м²", group: "reloc", usd: 45 },
  { k: "house", label: "Сууцны байшингийн нөхөх олговор", unit: "м²", group: "reloc", usd: 250 },
  { k: "aux", label: "Туслах барилга (гараж, амбаар)", unit: "м²", group: "reloc", usd: 60 },
  { k: "ger", label: "Гэр нүүлгэн шилжүүлэх", unit: "ш", group: "reloc", usd: 1500 },
  { k: "yard", label: "Хашаа, тохижилт", unit: "нэгж талбар", group: "reloc", usd: 1000 },
  { k: "rent", label: "Түр суурьшуулалтын түрээс", unit: "өрх·сар", group: "reloc", usd: 350 },
  { k: "demo", label: "Буулгалт, цэвэрлэгээ", unit: "м²", group: "reloc", usd: 12 },
  { k: "gfaRes", label: "Орон сууцны барилга", unit: "м²", group: "build", usd: 650 },
  { k: "gfaCom", label: "Худалдаа, үйлчилгээний талбай", unit: "м²", group: "build", usd: 700 },
  { k: "kinderSeat", label: "Цэцэрлэгийн суудал", unit: "суудал", group: "social", usd: 12000 },
  { k: "schoolSeat", label: "Сургуулийн суудал", unit: "суудал", group: "social", usd: 9000 },
  { k: "roadPerimeter", label: "Гадна тойрог гудамж (тээврийн)", unit: "км", group: "road", usd: 2_500_000 },
  { k: "roadCollector", label: "Цуглуулах гудамж", unit: "км", group: "road", usd: 1_500_000 },
  { k: "roadLocal", label: "Орон нутгийн / хамтын гудамж", unit: "км", group: "road", usd: 800_000 },
  { k: "roadInner", label: "Дотоод явган, ногоон гудамж", unit: "км", group: "road", usd: 400_000 },
  { k: "water", label: "Усан хангамжийн шугам", unit: "км", group: "utility", usd: 350_000 },
  { k: "sewer", label: "Бохирын шугам", unit: "км", group: "utility", usd: 500_000 },
  { k: "heat", label: "Дулааны шугам", unit: "км", group: "utility", usd: 1_000_000 },
  { k: "power", label: "Цахилгааны шугам 10/0.4 кВ", unit: "км", group: "utility", usd: 250_000 },
  { k: "storm", label: "Борооны ус зайлуулах шугам", unit: "км", group: "utility", usd: 400_000 },
  { k: "parkHa", label: "Цэцэрлэгт хүрээлэн", unit: "га", group: "green", usd: 250_000 },
  { k: "yardHa", label: "Дотоод хашаа, тоглоомын талбай", unit: "га", group: "green", usd: 80_000 },
  { k: "corridorHa", label: "Үерийн хамгаалалтын ногоон коридор", unit: "га", group: "green", usd: 300_000 },
  { k: "stall", label: "Ил зогсоол", unit: "зай", group: "parking", usd: 1500 },
  { k: "stallUnder", label: "Далд зогсоол", unit: "зай", group: "parking", usd: 20000 },
  { k: "earth", label: "Шороон ажил (ухалт + дүүргэлт)", unit: "м³", group: "prep", usd: 4 },
];
export const ITEM = Object.fromEntries(ITEMS.map((i) => [i.k, i])) as Record<string, Item>;

export type CostParams = {
  rate: number; cont: number; soft: number; admin: number;
  rentMonths: number; inKindShare: number; inKindM2: number;
  underSoft: number; underSuper: number; stallPerHh: number;
  priceRes: number; priceCom: number; priceStall: number;
  terraceM: number; coalT: number;
  usd: Record<string, number>;
};
export const DEFAULT_COST: CostParams = {
  rate: 3450, cont: 10, soft: 8, admin: 3,
  rentMonths: 24, inKindShare: 60, inKindM2: 50,
  underSoft: 30, underSuper: 70, stallPerHh: 1.0,
  priceRes: 1250, priceCom: 1800, priceStall: 8000,
  terraceM: 15, coalT: 4.5,
  usd: Object.fromEntries(ITEMS.map((i) => [i.k, i.usd])),
};
export const COST_FIELDS: { k: keyof Omit<CostParams, "usd">; label: string; unit: string; step?: number }[] = [
  { k: "rate", label: "Ханш", unit: "₮/USD", step: 10 },
  { k: "cont", label: "Гэнэтийн зардал", unit: "%" },
  { k: "soft", label: "Зураг төсөл, хяналт", unit: "%" },
  { k: "admin", label: "Газар чөлөөлөлтийн зохион байгуулалт", unit: "%" },
  { k: "inKindShare", label: "Газраа орон сууцаар солих өрх", unit: "%", step: 5 },
  { k: "inKindM2", label: "Солих байрны хэмжээ", unit: "м²/өрх", step: 5 },
  { k: "rentMonths", label: "Түр суурьшуулах хугацаа", unit: "сар" },
  { k: "stallPerHh", label: "Зогсоол (БНбД 10.32)", unit: "зай/өрх", step: 0.1 },
  { k: "underSoft", label: "Далд зогсоолын хувь — Soft city", unit: "%", step: 5 },
  { k: "underSuper", label: "Далд зогсоолын хувь — Супер блок", unit: "%", step: 5 },
  { k: "priceRes", label: "Орон сууцны борлуулах үнэ", unit: "$/м²", step: 50 },
  { k: "priceCom", label: "Үйлчилгээний талбайн үнэ", unit: "$/м²", step: 50 },
  { k: "priceStall", label: "Далд зогсоолын үнэ", unit: "$/зай", step: 500 },
  { k: "terraceM", label: "Шороон ажлын тооцооны өргөн", unit: "м" },
  { k: "coalT", label: "Өрхийн түлшний хэрэглээ", unit: "т/жил", step: 0.5 },
];
