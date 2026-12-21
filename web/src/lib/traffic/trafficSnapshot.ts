/** Симуляцаас UI рүү буцах хураангуй — «Ачаалал» панелийн үзүүлэлт. */
export type TrafficStats = {
  /** Идэвхтэй машины тоо */
  cars: number;
  /** Дундаж хурд (км/ц) */
  kmh: number;
  /** Чөлөөт урсгалын хэдэн хувиар явж байгаа (0..1) — 1 = түгжрэлгүй */
  flow: number;
  /** Хурдны бүлэг тус бүрийн машины тоо (км/ц) — [0, 1), [1, 15), [15, 30), [30, ∞) */
  speedBins: [number, number, number, number];
};

export const SLOW_KMH = 15;
export const FAST_KMH = 30;

/** Газрын зураг, хурдны тархалт хоёул хөдөлгүүрийн м/с утгыг ижил босгоор ангилна. */
export function speedBin(v: number) {
  return v < 1 / 3.6 ? 0 : v < SLOW_KMH / 3.6 ? 1 : v < FAST_KMH / 3.6 ? 2 : 3;
}

/** Хөдөлгүүрийн м/с хурдыг ашиглан бүх үзүүлэлтийг нэг давталтаар тооцно. */
export function trafficSnapshot(cars: readonly { readonly v: number; readonly vmax: number }[]): TrafficStats {
  const speedBins: TrafficStats['speedBins'] = [0, 0, 0, 0];
  let sumV = 0;
  let sumVmax = 0;
  for (const { v, vmax } of cars) {
    sumV += v;
    sumVmax += vmax;
    speedBins[speedBin(v)]++;
  }
  return {
    cars: cars.length,
    kmh: cars.length ? (sumV / cars.length) * 3.6 : 0,
    flow: cars.length && sumVmax > 0 ? Math.min(1, sumV / sumVmax) : 1,
    speedBins,
  };
}
