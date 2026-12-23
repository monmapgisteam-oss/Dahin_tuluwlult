// Environment-ийн үерийн симуляцийн удирдлага (app.js, JS хэвээр) — TS талын төрөл (allowJs: false).
export class App {
  constructor(root: HTMLElement);
  start(): Promise<void>;
  destroy(): void;
  applyTheme(): void;
  /** Бөөрөлжүүт: төлөвлөлтийн бүсүүд (EPSG:3857) */
  setZones(zones: { id: number; name: string; rings: number[][][]; bbox: [number, number, number, number]; label: [number, number] }[]): void;
}
