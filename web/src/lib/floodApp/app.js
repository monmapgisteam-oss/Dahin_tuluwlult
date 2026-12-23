import { FloodSolver } from './solver.js';
import { loadArcGIS, MapController } from './arcgis.js';
import { drawChart } from './chart.js';
import { writeGeoTIFF } from './geotiff.js';
import { installHelp } from './help.js';
import { ImpactAnalyzer, CLASSES } from './impact.js';
import { createSolverGL, loadFloodData } from './data.js';
import { asset } from '@/lib/base-path';

// ⚠ Элементийг АППЫН ҮНДЭС дотроос хайна (платформын хуудсанд өөр id байж болно).
// Нэг удаад нэг л апп амьд байдаг тул модулийн хувьсагч хангалттай.
let ROOT = null;
const $ = id => ROOT?.querySelector('#' + id) ?? null;
const R = 6378137;
const themeColors = () => {
  const cs = getComputedStyle(ROOT ?? document.documentElement), v = n => cs.getPropertyValue(n).trim();
  return { rain: v('--rain'), rainFill: v('--rain'), accent: v('--accent'), warn: v('--warn'), danger: v('--danger'), speed: v('--speed') };
};
const toLonLat = (x, y) => [x / R * 180 / Math.PI, (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI];

// "Жишиг" нь ArcGIS Pro-гийн Flood Simulation хэрэгслийн анхдагч тохиргоотой ижил (40 мм/ц, 1 цаг, тэгш,
// шингээлтгүй) — хэрэглэгч 2026-10-09-нд Pro-гийн бичлэгтэй харьцуулахаар анхдагч болгосон. `soil` өгсөн
// хувилбар дарагдахад хөрсний сонголт мөн солигдоно; бусад нь хөрсийг хөндөхгүй.
// ⚠ "Хөлдсөн" (нэвчилтгүй, soil 0) төлөв УСТСАН (хэрэглэгч 2026-10-12: "huldsun tuluwiig del") — анхдагч ба
// "Жишиг" нь "Ханасан" (0.25, нэвчилт 25%) болов; Pro-гийн нэвчилтгүй жишгээс бага зэрэг зөрнө.
// ⚠ Зөвхөн "Жишиг" үлдсэн (хэрэглэгч 2026-10-12: "ene 6 hereggui tul del") — Шиврээ,
// Бага, Аадар, Хүчтэй, Онц хүчтэй, Удаан устсан. Бусад бороог эрчим, хугацааны гулсуураар.
const PRESETS = [
  { name: 'Жишиг', i: 40, d: 60, shape: 'uniform', lvl: 2, soil: 0.25 },
];
const fmtDur = m => m < 60 ? `${m} мин` : m % 60 ? `${(m / 60).toFixed(1)} цаг` : `${m / 60} цаг`;
const SOIL = { 1: 'хуурай хөрс', 0.6: 'чийглэг хөрс', 0.25: 'чийгээр ханасан хөрс' };
const LEGENDS = {
  0: { title: 'Усны гүн, м', grad: 'linear-gradient(90deg,#9eebff,#40adff 7.5%,#1466e6 25%,#0d2ea6 50%,#380d73)', ticks: ['0', '0.3', '1', '2', '4+'] },
  1: { title: 'Урсгалын хурд, м/с', grad: 'linear-gradient(90deg,#4099ff,#33d98c 10%,#ffdb33 30%,#ff5926 60%,#b30059)', ticks: ['0', '0.5', '1.5', '3', '5+'] },
  2: { title: 'Үерийн аюулын зэрэг (DEFRA FD2320)', cls: [['#ffeb59', 'Бага < 0.75'], ['#ff9926', 'Дунд 0.75–1.25'], ['#ed3326', 'Өндөр 1.25–2'], ['#8c0a47', 'Онц өндөр > 2']] },
  // Бөөрөлжүүт: renderer.js maxDepthCol-той ижил ангилал (0.1 м-ээс бага гүнийг харуулахгүй)
  3: { title: 'Усны дээд гүн (симуляцийн туршид)', cls: [['#9fd3ff', '0.1–0.3 м · гудамж, хашаа'], ['#4a9ef0', '0.3–0.5 м · орцоор ус орно'], ['#1f5ed1', '0.5–1 м · 1-р давхар'], ['#2b1a8c', '> 1 м · ноцтой']] },
  4: { title: 'Үер хүрэх хугацаа (гүн > 0.1 м)', grad: 'linear-gradient(90deg,#d90d40,#ff731a 15%,#ffe64d 35%,#4dccE6 60%,#334de6)', ticks: [] },
};

export class App {
  constructor(root) {
    ROOT = root;
    this.root = root;
    this.alive = true;
    // ⚠ Элементийн сонсогч бүгд энэ дохиотой — dev-ийн StrictMode ижил DOM дээр хоёр удаа эхлүүлдэг
    this.abort = new AbortController();
    this.solver = null;
    this.data = null;
    this.grid = null;
    this.running = false;
    this.factor = 2;
    this.scn = { i: 40, d: 60, shape: 'uniform', area: 'all', center: null, radiusKm: 6, soil: 1, manning: 1,   // Бөөрөлжүүт: анхдагч хөрс «Хуурай» (хэрэглэгч 2026-11-19)
      tuulOn: false, tuulQ: 40, inflows: [], durH: 3, speed: 120, hortonK: 2 / 3600, drain: 10 };
    this.display = { mode: 0, thr: 0.005, opacity: 0.85, hill: 0, particles: true, buildings: false, buildings3d: true, waterStyle: 1, arrows: false, affected: true };
    this.viewSnapshot = null;
    this.area = null;           // simulation area [xmin, ymin, xmax, ymax] EPSG:3857, null = whole data extent
    this.areaDraft = null;
    this.clickMode = 'probe';
    this.probeCell = null;
    this.probeXY = null;
    this.hoverCell = null;
    this.maxStepsPerFrame = 20;
    this.resetHistory();
  }

  // ------------------------------------------------------------------ setup
  async start() {
    this.bindUI();
    this.loadDesignRain();
    this.loadDetailIndex();
    // solver gets its own WebGL2 context; the views only receive the packed visible window
    // OffscreenCanvas + transferToImageBitmap keeps the hand-over to the map's context on the GPU
    this.frameCache = {};
    try {
      this.gl = createSolverGL();
      const [data, E, impact] = await Promise.all([this.loadData(), loadArcGIS(), new ImpactAnalyzer().load()]);
      if (!this.alive) return;   // хуудаснаас гарсан — дуусахыг хүлээсэн татац хаягдана
      this.impact = impact;
      this.data = data;
      this.mapc = new MapController(this, E);
      this.createSolver();
      this.mapc.init(data.meta, $('view2d'), $('view3d'));
      this.mapc.updateOverlays();
      this.loop();
    } catch (e) { if (this.alive) this.fail(e); }
  }

  /** Бөөрөлжүүт: 10/25/50/100 жилийн тооцооны бороо — файл байхгүй бол зөвхөн «Жишиг» үлдэнэ */
  async loadDesignRain() {
    try {
      const r = await fetch(asset('/flood/design_rain.json'));
      if (!r.ok || !this.alive) return;
      const j = await r.json(), src = `Станцын түүхэн архив (${j.index_station.label}, бүс нутгийн GEV) · ${j.method}`;
      const at = (p, m) => p.curve?.find(c => c[0] === m)?.[1];
      this.renderPresets([...PRESETS, ...j.presets.map(p => ({ ...p, title: `${p.name}: ${p.total_mm} мм / ${fmtDur(p.d)}` + (p.curve ? ` (20 мин ${at(p, 20)} мм, 1 цаг ${at(p, 60)} мм), эрчим эхэндээ хамгийн их.` : `, дундаж ${p.i} мм/ц.`) + `
${src}` }))]);
    } catch { /* сонголттой */ }
  }

  /** Хуудаснаас гарахад: давталт, сонсогч, зураг, WebGL контекстыг бүгдийг чөлөөлнө */
  destroy() {
    this.alive = false;
    this.abort.abort();
    cancelAnimationFrame(this.raf);
    clearInterval(this.chartTimer);
    this.chartRO?.disconnect();
    for (const [target, type, fn] of this.listeners ?? []) target.removeEventListener(type, fn);
    this.helpOff?.();
    try { this.mapc?.destroy(); } catch (e) { console.error(e); }
    try { this.solver?.dispose(); } catch (e) { console.error(e); }
    this.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    if (ROOT === this.root) ROOT = null;
  }

  /** Платформын сэдэв солигдоход (data-theme) — диаграм, 3D-ийн өнгө */
  applyTheme() {
    this.chartsDirty = true; this.drawCharts(); this.updateRainUI();
    this.mapc?.applyTheme();
  }

  loop() {
    const frame = () => {
      if (!this.alive) return;
      try { this.tick(); } catch (e) { console.error(e); }
      // 2D redraws are cheap; the SceneView paces its own water animation (see arcgis.js)
      if (this.running || this.hoverCell || (this.wantsAnimation() && this.mapc.mode === '2d')) this.mapc.requestRender();
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  wantsAnimation() {
    const d = this.display;
    const wet = this.solver && this.solver.stats.hmax > d.thr && !this.viewSnapshot;
    return this.running || !!(wet && ((d.particles && d.mode <= 2) || (d.arrows && d.mode <= 2) || d.mode === 0));   // гүний горим бүр цалгиатай тул үргэлж зурна
  }

  displayState() {
    // the animated look carries its own flow streaks: no tracer lines on top of it in depth mode
    // arrows replace the white tracer lines
    // Realistic 2D water draws its own current directly on the surface.
    // урсгалын цагаан зураас (FlowRenderer маяг) "Хөдөлгөөнт" БА "Өнгөт (гүн)" усанд (хэрэглэгч 2026-10-09:
    // "хөдөлгөөнт дээр байгаа сумыг өнгөт гүн дээр бас оруул"); "Бодит" (1) усанд хэвээр үгүй
    // ⚠⚠ ЦАГААН ЗУРААС БҮХ УСАНД УНТАРСАН (хэрэглэгч 2026-10-12, зургаар: "gunii shatlal, hudulguunt
    // deer bgaa tsagaaniig del") — урсгалын цагаан зураас (FlowRenderer маяг) усыг цагаан эргүүлгээр
    // бүрхэж байв.
    // ⚠ 2026-11-04-нд ХӨХ өнгөөр буцаж асав (хэрэглэгч: "2d deer yaj usuug ursgaj haruulah we" → "hiichih"):
    // "Хөдөлгөөнт" (2) ба "Гүний шатлал" (0) усанд цайвар хөх зураас (FS_PART), "Бодит" (1) усанд үгүй.
    const particles = this.display.particles && this.display.waterStyle !== 1;
    const flowValid = !this.viewSnapshot && this.display.mode <= 2;
    return { ...this.display, particles, flowValid, animationTime: flowValid ? undefined : 0,
      history: !!this.viewSnapshot, tmax: Math.max(this.solver ? this.solver.t : 60, 60) / 60 };
  }

  /** Called by the views: pack the visible part of the grid for extent (EPSG:3857) at ~pxW×pxH.
   *  Re-encodes only when the water state, the visible window or the display source changed. */
  frameFor(ext, pxW, pxH, viewId = '2d') {
    const s = this.solver, g = this.grid;
    if (!s || !g || !ext) return null;
    const c = g.cellMerc, pad = 2;
    let x0 = Math.max(0, Math.floor((ext.xmin - g.x0) / c) - pad), x1 = Math.min(g.W, Math.ceil((ext.xmax - g.x0) / c) + pad);
    let y0 = Math.max(0, Math.floor((g.y1 - ext.ymax) / c) - pad), y1 = Math.min(g.H, Math.ceil((g.y1 - ext.ymin) / c) + pad);
    if (x1 <= x0 || y1 <= y0) return null;
    const cv = this.gl.canvas;
    // canvas grows to the largest request (≤ 2048) and never shrinks: resizing reallocates the drawing buffer
    const cw = Math.min(2048, Math.ceil(pxW / 64) * 64), ch = Math.min(2048, Math.ceil(pxH / 64) * 64);
    if (cw > cv.width || ch > cv.height) { cv.width = Math.max(cv.width, cw); cv.height = Math.max(cv.height, ch); }
    // Each output pixel covers a fixed power-of-two block of cells aligned to the grid, so the grouping of cells
    // into pixels doesn't change while the camera moves (otherwise water outlines shimmer when panning / orbiting).
    let blk = 1;
    while ((x1 - x0) / blk > Math.max(pxW, 1) * 1.001 || (y1 - y0) / blk > Math.max(pxH, 1) * 1.001
           || Math.ceil((x1 - x0) / blk) + 1 > cv.width || Math.ceil((y1 - y0) / blk) + 1 > cv.height) blk *= 2;
    x0 = Math.floor(x0 / blk) * blk; y0 = Math.floor(y0 / blk) * blk;
    x1 = Math.ceil(x1 / blk) * blk; y1 = Math.ceil(y1 / blk) * blk;
    const ow = (x1 - x0) / blk, oh = (y1 - y0) / blk;
    // The live realistic map can use the same shallow current as the
    // 3D surface. Keep snapshots and analytical layers on their own data.
    const mapWater = viewId === '2d' && this.display.mode === 0 && this.display.waterStyle === 1 && !this.viewSnapshot;
    const surface = mapWater || ((viewId === '3d' || viewId === '3dnear') && this.display.mode === 0 && this.display.waterStyle !== 0);
    const src = this.viewSnapshot && this.display.mode <= 2 ? 1 : this.display.mode >= 3 ? 2 : surface ? 3 : 0;
    const key = [this.resetCount, s.steps, g.key, x0, y0, x1, y1, ow, oh, src, this.viewSnapshot?.time].join('|');
    const cached = this.frameCache[viewId];
    if (cached && cached.key === key) return { frame: cached.frame, grid: g, reuse: true };
    const frame = s.encode(src, [x0, y0, x1, y1], ow, oh, src === 1 ? this.viewSnapshot : null);
    if (mapWater) frame.mapWater = true;
    if (cv.transferToImageBitmap) frame.image = cv.transferToImageBitmap();
    this.frameCache[viewId] = { key, frame: { ...frame, image: null } };
    return { frame, grid: g };
  }

  /** Статик өгөгдөл — "Үер ба нэвчилт"-тэй хуваалцсан ачаалагч ({@link loadFloodData}) */
  async loadData() {
    return loadFloodData(t => ($('loadMsg').textContent = t));
  }

  createSolver() {
    if (this.solver) this.solver.dispose();
    this.solver = null;
    // Бөөрөлжүүт: DSM-тэй бүсийг сонгосон бол нарийн өгөгдөл (≈4 м, factor 1) — зураг, 3D суурь нь үндсэн өгөгдлөөрөө
    const d = this.solverData(), fine = d !== this.data;
    this.solver = new FloodSolver(this.gl, d, { factor: fine ? 1 : this.factor, buildings: $('bldObs').checked, window: this.areaWindow() });
    const s = this.solver;
    $('gridInfo').textContent = `${s.W.toLocaleString()} × ${s.H.toLocaleString()} = ${(s.W * s.H / 1e6).toFixed(1)} сая нүд · нүдний хэмжээ ≈ ${s.dx.toFixed(1)} м · талбай ${(s.W * s.H * s.dx * s.dx / 1e6).toFixed(0)} км²`;
    this.refreshGrid();
    this.resetSim();
    this.updateAreaInfo();
    this.mapc?.updateOverlays();
    $('loading').classList.add('hide');
  }

  // ------------------------------------------------------------------ simulation area
  /** this.area (EPSG:3857) -> window on the fine data grid, clamped, at least ~1 km wide. */
  /** Солверийн өгөгдөл: сонгосон бүсийн нарийн өгөгдөл эсвэл үндсэн */
  solverData() { return this.zoneDetail && this.detailData?.[this.zoneDetail] || this.data; }

  areaWindow() {
    if (!this.area) return null;
    const m = this.solverData().meta, [x0, y0, x1, y1] = this.area, minC = Math.ceil(1000 / m.groundScale / m.res);
    const cl = (v, hi) => Math.max(0, Math.min(hi, v));
    let fx0 = cl(Math.floor((x0 - m.x0) / m.res), m.W), fx1 = cl(Math.ceil((x1 - m.x0) / m.res), m.W);
    let fy0 = cl(Math.floor((m.y1 - y1) / m.res), m.H), fy1 = cl(Math.ceil((m.y1 - y0) / m.res), m.H);
    if (fx1 - fx0 < minC) { fx1 = Math.min(m.W, fx0 + minC); fx0 = Math.max(0, fx1 - minC); }
    if (fy1 - fy0 < minC) { fy1 = Math.min(m.H, fy0 + minC); fy0 = Math.max(0, fy1 - minC); }
    return [fx0, fy0, fx1, fy1];
  }

  /** Бөөрөлжүүт: төлөвлөлтийн бүсүүд [{id, name, rings (EPSG:3857), bbox}] — сонголт ба зураг дээрх хил. */
  setZones(zones) {
    this.zones = zones;
    const sel = $('zonePick');
    if (sel) {
      const cur = sel.value;
      sel.replaceChildren(Object.assign(document.createElement('option'), { value: '', disabled: true, textContent: 'Бүс сонгох…' }));
      for (const z of zones) sel.append(Object.assign(document.createElement('option'), { value: String(z.id), textContent: `${z.id}. ${z.name}` }));   // нарийн өгөгдөлтэй бүс ч зөвхөн нэрээр (хэрэглэгч 2026-11-19)
      sel.value = zones.some(z => String(z.id) === cur) ? cur : '';
    }
    this.mapc?.updateOverlays();
  }

  async pickZone(id) {
    const z = this.zones?.find(q => q.id === id);
    if (!z || !this.data) return;
    this.zoneId = id;
    // Бөөрөлжүүт: бүсэд нарийн өгөгдөл (detail.json) байвал анх сонгоход ачаална
    const det = this.detailIndex?.[id];
    this.zoneDetail = null;
    if (det) {
      try {
        this.detailData = this.detailData || {};
        if (!this.detailData[id]) {
          $('loading').classList.remove('hide');
          this.detailData[id] = await loadFloodData(t => ($('loadMsg').textContent = `Нарийн өгөгдөл (${det.label}): ${t}`), '/flood/' + det.path);
        }
        if (this.zoneId !== id || !this.alive) return;      // хүлээх хооронд өөр бүс сонгосон
        this.zoneDetail = id;
      } catch (e) { console.error('нарийн өгөгдөл', e); }
    }
    this.setArea(z.bbox);
  }

  /** Бөөрөлжүүт: бүсийн нарийн өгөгдлийн жагсаалт (build-flood-detail.mjs) — байхгүй бол бүх бүс 20 м-ээр */
  async loadDetailIndex() {
    try {
      const r = await fetch(asset('/flood/detail.json'));
      if (!r.ok || !this.alive) return;
      this.detailIndex = await r.json();
      if (this.zones) this.setZones(this.zones);
    } catch { /* сонголттой */ }
  }

  setArea(area, fit = true) {
    const m = this.data.meta;
    // snap to the data grid and keep inside it
    this.area = area && [Math.max(area[0], m.x0), Math.max(area[1], m.y1 - m.H * m.res), Math.min(area[2], m.x0 + m.W * m.res), Math.min(area[3], m.y1)];
    if (this.area && (this.area[2] <= this.area[0] || this.area[3] <= this.area[1])) this.area = null;
    this.areaDraft = null;
    $('loading').classList.remove('hide'); $('loadMsg').textContent = 'Тооцооны талбайг шинэчилж байна…';
    setTimeout(() => {
      try {
        this.createSolver();
        const g = this.grid, v = this.mapc.activeView;
        if (this.area && fit) v.goTo({ target: new this.mapc.E.Extent({ xmin: g.x0, ymin: g.y1 - g.H * g.cellMerc, xmax: g.x0 + g.W * g.cellMerc, ymax: g.y1,
          spatialReference: this.mapc.sr }).expand(1.15) }).catch(() => {});
      } catch (e) { this.fail(e); }
    }, 30);
  }

  /** The selected area as it is actually simulated (snapped to the grid), EPSG:3857 [xmin, ymin, xmax, ymax]. */
  areaRect() {
    const g = this.grid;
    return [g.x0, g.y1 - g.H * g.cellMerc, g.x0 + g.W * g.cellMerc, g.y1];
  }

  /** Which edge / corner of the selected area is under screen point (sx, sy): 'l', 'tr', … or null. */
  areaEdgeAt(view, sx, sy) {
    if (!this.area || !this.grid || this.running) return null;   // Бөөрөлжүүт: ажиллаж байхад хүрээг чирэхгүй
    if (view.type === '3d') return this.areaHandle3d(view, sx, sy);
    const [x0, y0, x1, y1] = this.areaRect(), P = this.mapc.E.Point, sr = this.mapc.sr;
    const a = view.toScreen(new P({ x: x0, y: y1, spatialReference: sr })), b = view.toScreen(new P({ x: x1, y: y0, spatialReference: sr }));
    if (!a || !b) return null;
    const T = 9, inX = sx > a.x - T && sx < b.x + T, inY = sy > a.y - T && sy < b.y + T;
    if (Math.hypot(sx - (a.x + b.x) / 2, sy - (a.y + b.y) / 2) < 14) return 'move';   // centre handle
    let ed = '';
    if (inX && Math.abs(sy - a.y) < T) ed += 't';
    else if (inX && Math.abs(sy - b.y) < T) ed += 'b';
    if (inY && Math.abs(sx - a.x) < T) ed += 'l';
    else if (inY && Math.abs(sx - b.x) < T) ed += 'r';
    return ed || null;
  }

  /** Map point under a screen point; in 3D falls back to a ray / plane intersection at the area's ground level. */
  groundAt(view, sx, sy) {
    const p = view.toMap({ x: sx, y: sy });
    if (p || view.type !== '3d' || !this.grid) return p;
    const g = this.grid;
    return this.mapc.screenToGround(sx, sy, g.groundNat[(g.H >> 1) * g.W + (g.W >> 1)]);
  }

  /** 3D: the rectangle is a perspective quad on screen, so hit-test the 9 handles (corners, edge middles,
   *  centre) projected at ground height instead of the edges. */
  areaHandle3d(view, sx, sy) {
    const [x0, y0, x1, y1] = this.areaRect(), g = this.grid, P = this.mapc.E.Point, sr = this.mapc.sr;
    const zAt = (x, y) => {
      const cx = Math.min(g.W - 1, Math.max(0, Math.floor((x - g.x0) / g.cellMerc)));
      const cy = Math.min(g.H - 1, Math.max(0, Math.floor((g.y1 - y) / g.cellMerc)));
      return g.groundNat[cy * g.W + cx];
    };
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const hs = [['tl', x0, y1], ['tr', x1, y1], ['bl', x0, y0], ['br', x1, y0], ['t', mx, y1], ['b', mx, y0], ['l', x0, my], ['r', x1, my], ['move', mx, my]];
    let best = null, bd = 16;
    for (const [id, x, y] of hs) {
      const p = view.toScreen(new P({ x, y, z: zAt(x, y), spatialReference: sr }));
      if (!p) continue;
      const d = Math.hypot(p.x - sx, p.y - sy);
      if (d < bd) { bd = d; best = id; }
    }
    return best;
  }

  updateAreaInfo() {
    const s = this.solver, el = $('areaInfo');
    if (!s || !el) return;
    const w = s.W * s.dx / 1000, h = s.H * s.dx / 1000;
    const z = this.area && this.zoneId != null ? this.zones?.find(q => q.id === this.zoneId) : null;
    let t = `${z ? `${z.id}. ${z.name}` : this.area ? 'Сонгосон талбай' : 'Бүх бүс'}: ${w.toFixed(1)} × ${h.toFixed(1)} км (${Math.round(w * h).toLocaleString()} км²) · нүд ${s.dx.toFixed(1)} м${this.zoneDetail ? ' (DSM)' : ''}`;
    if (this.area) {
      t += `<span class="tip2">Хүрээний бариулаас чирж хэмжээг, голын ✥-ээс чирж байрлалыг өөрчилнө (2D, 3D).</span>`;
      t += `<span class="note">Хүрээнээс гаднаас орох ус тооцогдохгүй — дээд талын жалгыг багтаагаарай.</span>`;
    }
    el.innerHTML = t;
  }

  /** Drag on the map in 'area' mode draws the simulation rectangle. */
  // the drag 'start' event fires only after the pointer has moved a few pixels, so the handle under the
  // cursor is decided at pointer-down
  onPointerDown(e, view) {
    this.pressEdge = this.clickMode === 'probe' ? this.areaEdgeAt(view, e.x, e.y) : null;
    const p = this.pressEdge && this.groundAt(view, e.x, e.y);
    this.pressMap = p ? [p.x, p.y] : null;
  }

  onMapDrag(e, view) {
    if (this.clickMode === 'probe' && this.area) {
      if (e.action === 'start' && this.pressEdge) this.resizing = { edge: this.pressEdge, rect: this.areaRect() };
      if (!this.resizing) return;
      e.stopPropagation();                       // the map must not pan while a handle is dragged
      const p = this.groundAt(view, e.x, e.y);
      if (p) {
        const r = [...this.resizing.rect], ed = this.resizing.edge;
        if (ed === 'move' && this.pressMap) {
          // shift the whole rectangle, kept inside the data extent
          const m = this.data.meta, X0 = m.x0, X1 = m.x0 + m.W * m.res, Y0 = m.y1 - m.H * m.res, Y1 = m.y1;
          const dx = Math.max(X0 - r[0], Math.min(X1 - r[2], p.x - this.pressMap[0]));
          const dy = Math.max(Y0 - r[1], Math.min(Y1 - r[3], p.y - this.pressMap[1]));
          r[0] += dx; r[2] += dx; r[1] += dy; r[3] += dy;
        }
        if (ed === 'move') { /* done above */ } else if (ed.includes('l')) r[0] = p.x;
        if (ed.includes('r')) r[2] = p.x;
        if (ed.includes('b')) r[1] = p.y;
        if (ed.includes('t')) r[3] = p.y;
        this.areaDraft = [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
        this.mapc.updateOverlays();
      }
      if (e.action === 'end') {
        const d = this.areaDraft, gs = this.data.meta.groundScale;
        this.resizing = null;
        if (d && (d[2] - d[0]) * gs >= 300 && (d[3] - d[1]) * gs >= 300) this.setArea(d, false);   // keep the view where it is
        else { this.areaDraft = null; this.mapc.updateOverlays(); }
      }
      return;
    }
    if (this.clickMode !== 'area') return;
    e.stopPropagation();                         // no panning while drawing
    const p = view.toMap({ x: e.x, y: e.y });
    if (!p) return;
    if (e.action === 'start') this.dragStart = [p.x, p.y];
    if (!this.dragStart) return;
    const [ax, ay] = this.dragStart;
    this.areaDraft = [Math.min(ax, p.x), Math.min(ay, p.y), Math.max(ax, p.x), Math.max(ay, p.y)];
    this.mapc.updateOverlays();
    if (e.action === 'end') {
      const d = this.areaDraft;
      this.dragStart = null;
      this.setClickMode('probe');
      if ((d[2] - d[0]) * this.data.meta.groundScale < 300 || (d[3] - d[1]) * this.data.meta.groundScale < 300) {
        this.areaDraft = null; this.mapc.updateOverlays(); return;       // a click, not a rectangle
      }
      this.setArea(d);
    }
  }

  refreshGrid() {
    this.frameCache = {};
    this.grid = this.solver.readGrid();
    this.mapc?.setGrid(this.grid);
  }

  fail(e) {
    console.error(e);
    const l = $('loading');
    l.classList.remove('hide'); l.classList.add('error');
    l.querySelector('.spin').style.display = 'none';
    $('loadMsg').textContent = 'Алдаа: ' + e.message;
  }

  // ------------------------------------------------------------------ scenario
  rainRate(t) {           // m/s at sim time t
    const { i, d, shape } = this.scn, D = d * 60;
    if (t >= D) return 0;
    let mmh = i;
    if (shape === 'tri') { const tp = 0.35 * D; mmh = t < tp ? 2 * i * t / tp : 2 * i * (D - t) / (D - tp); }
    else if (shape === 'front' || (shape === 'ddf' && !this.scn.curve)) mmh = 2 * i * (1 - t / D);
    else if (shape === 'ddf') {
      // Бөөрөлжүүт: тооцооны муруй (design_rain.json curve [мин, мм]) — гулсуураар i, d өөрчилбөл пропорциональ
      // масштаблана: хугацаа d/d0 дахин сунаж, эрчим i/i0 дахин өөрчлөгдөнө
      const c = this.scn.curve, tm = t / 60 * c.d0 / this.scn.d;
      let k = 0;
      while (k < c.pts.length - 2 && tm >= c.pts[k + 1][0]) k++;
      const [m0, v0] = c.pts[k], [m1, v1] = c.pts[k + 1];
      mmh = (v1 - v0) / (m1 - m0) * 60 * i / c.i0;
    }
    return mmh / 3.6e6;
  }

  rainCircleCells() {
    const s = this.solver;
    if (!s || this.scn.area !== 'circle' || !this.scn.center) return [0, 0, 0, 0];
    const c = this.cellOfMerc(...this.scn.center);
    return [c[0], c[1], this.scn.radiusKm * 1000 / s.dx, 1];
  }

  forcing(t) {
    const s = this.solver, sc = this.scn;
    const circle = this.rainCircleCells();
    const rainArea = circle[3] ? Math.PI * (circle[2] * s.dx) ** 2 : s.W * s.H * s.dx * s.dx;
    const inflows = [];
    const hw = Math.max(1, Math.round(25 / s.dx));
    let wallE = [1, 0];
    if (sc.tuulOn && this.tuulInside()) {
      const [fx, fy] = s.meta.tuulInflow;
      const cx = Math.floor((fx - s.off[0]) / s.F), cy = Math.floor((fy - s.off[1]) / s.F), half = Math.round(1600 / s.dx);
      inflows.push([cx + 0.5, cy + 0.5, sc.tuulQ, hw]);
      if (s.window[2] >= s.meta.W) wallE = [cy - half, cy + half];   // ±1.6 km of the valley at the east edge
    }
    for (const p of sc.inflows) {
      const c = this.cellOfMerc(...p.xy);
      inflows.push([Math.floor(c[0]) + 0.5, Math.floor(c[1]) + 0.5, p.q, hw]);
    }
    return { rain: this.rainRate(t), rainArea, circle, inflows, infMul: sc.soil, hortonK: sc.hortonK, tr: t, wet: this.cumRain(t),
      manning: sc.manning, theta: 0.8, drain: sc.drain, wallE };
  }

  tuulInside() {
    const s = this.solver, t = s?.meta.tuulInflow;
    return !!t && t[0] >= s.window[0] && t[0] < s.window[2] && t[1] >= s.window[1] && t[1] < s.window[3];
  }

  // ------------------------------------------------------------------ sim loop (called from the layer's prerender)
  tick() {
    const s = this.solver;
    if (!s) return;
    const now = performance.now();
    const realDt = Math.min((now - (this.lastTick || now)) / 1000, 0.1);
    this.lastTick = now;
    const tEnd = this.scn.durH * 3600;

    if (this.running) {
      const target = this.scn.speed * Math.max(realDt, 1 / 120);
      const t0 = performance.now();
      // GPU back-pressure: the fence issued after last frame's steps tells whether the GPU has caught up.
      // GL calls return immediately, so CPU time alone says nothing about GPU load; without this the GPU
      // queue grows until every frame takes half a second.
      s.reducePoll();
      const gpuReady = s.reduceInFlight < 4;
      const cap = gpuReady ? this.maxStepsPerFrame : 0;
      let adv = 0, n = 0;
      while (adv < target && n < cap && s.t < tEnd) {
        const dt = Math.min(s.suggestDt(), tEnd - s.t + 1e-3);
        s.step(dt, this.forcing(s.t));
        adv += dt; n++;
        if (s.t >= this.nextSnap) { s.snapshot(); this.nextSnap += this.snapInterval; }
        // dt comes from depth / speed statistics read back asynchronously; never run long on stale ones
        if (!s.reducePoll() && s.steps - s.stepsAtStats > 200) s.reduce();
        this.recordHistory();
      }
      s.reducePoll();
      s.reduceStart();
      const el = performance.now() - t0;
      // per-frame step budget: shrink when the GPU lags or the frame is slow, grow while it keeps up
      const slowFrame = realDt > (this.mapc?.mode === '3d' ? 1 / 28 : 1 / 40);
      this.gpuWait = gpuReady ? 0 : (this.gpuWait || 0) + 1;
      // Grow slowly and only while the GPU is clearly idle (≤ 1 fence pending, smooth frame); back off hard on a
      // slow frame. A fast sawtooth here shows up as a regular stutter.
      if (el > 20 || slowFrame || this.gpuWait > 1) this.maxStepsPerFrame = Math.max(1, Math.floor(this.maxStepsPerFrame * 0.7));
      else if (s.reduceInFlight <= 1 && realDt < 1 / 50 && adv < target) this.maxStepsPerFrame = Math.min(1500, Math.ceil(this.maxStepsPerFrame * 1.04) + 1);
      this.achieved = this.achieved * 0.9 + (adv / Math.max(realDt, 1e-3)) * 0.1;
      this.stepsPerFrame = n;
      if (!this.impact.pend && s.t - this.lastImpactT >= 300 && now - this.lastImpactReal > 2500) {
        this.impact.start(s); this.lastImpactT = s.t; this.lastImpactReal = now;
      }
      if (s.t >= tEnd - 1e-3) {
        s.reduce();
        this.recordHistory(true); this.setRunning(false); this.impact.cancel(); this.onImpact(this.impact.compute(s));
        this.alert('end', 'info', `Симуляци дууслаа. Үерт өртсөн барилга, гэр: ${this.impact.result.total.toLocaleString()}, усны дээд гүн: ${s.stats.hmax.toFixed(1)} м.`);
      }
      this.updateStatsUI();
    }

    // flooded buildings follow the impact results and the view: at most one refresh every 3 s
    if (this.affectedDirty && !this.affectedBusy && now - (this.lastAffected || 0) > 3000) this.refreshAffected();
    if (this.impact?.pend) { const r = this.impact.poll(); if (r) this.onImpact(r); }
    if (this.probeCell && (this.running || this.probeDirty)) { this.probeDirty = false; this.updateProbeUI(); }
    // hover read-out needs a GPU read-back: throttle it and skip it while the map is moving
    const v = this.mapc?.activeView;
    if (this.hoverCell && !/resize|move/.test($('mapStack').style.cursor) && now - (this.lastHover || 0) > 120 && !(v && (v.interacting || v.animation))) {
      this.lastHover = now;
      this.updateTooltip();
    }
  }

  recordHistory(force = false) {
    const s = this.solver, m = Math.floor(s.t / 60);
    if (!force && m <= this.lastHistMin) return;
    this.lastHistMin = m;
    const tm = s.t / 60;
    const rain = this.rainRate(Math.max(0, s.t - 1)) * 3.6e6, wet = s.stats.wetArea / 1e6 || 0;
    const prev = this.hist[this.hist.length - 1];
    this.hist.push([tm, rain, wet]);
    if (this.probeCell) {
      const p = s.probe(...this.probeCell);
      this.probeHist.push([tm, p.h, p.v]);
      if (p.h > 0.3) this.alert('probe03', 'warn', `Сонгосон цэгт усны гүн 0.3 м-ээс давлаа — автомашины хөдөлгөөнд аюултай.`);
      if (p.h > 0.5) this.alert('probe05', 'danger', `Сонгосон цэгт усны гүн 0.5 м-ээс давлаа — явган зорчигчид аюултай.`);
    }
    // events
    if (this.scn.shape === 'tri' && prev && rain > 0 && rain < prev[1] - 1e-6) this.alert('rainpeak', 'info', `Борооны эрчим дээд утгандаа хүрлээ: ${prev[1].toFixed(0)} мм/ц.`);
    if (prev && prev[1] > 0 && rain === 0) this.alert('rainend', 'info', `Бороо зогслоо. Нийт ${this.cumRain(s.t).toFixed(0)} мм хур тунадас орсон.`);
    for (const [a, lvl] of [[5, 'info'], [25, 'warn'], [50, 'warn'], [100, 'danger']])
      if (wet >= a) this.alert('wet' + a, lvl, `Усанд автсан талбай ${a} км²-ээс давлаа.`);
    if (s.stats.vmax > 3) this.alert('v3', 'warn', `Урсгалын хурд ${s.stats.vmax.toFixed(1)} м/с хүрлээ — хүн, тээврийн хэрэгсэл урсгагдах аюултай.`);
    this.chartsDirty = true;
  }

  // ------------------------------------------------------------------ impact, risk, alerts
  onImpact(r) {
    const deep = r.counts[2] + r.counts[3];
    if (r.total) this.alert('b1', 'warn', `Барилга үерт өртөж эхэллээ.`);
    if (deep) this.alert('b05', 'danger', `Барилгын орчимд усны гүн 0.5 м-ээс давлаа — нэгдүгээр давхарт ус орох эрсдэлтэй.`);
    for (const n of [100, 1000, 10000]) if (r.total >= n) this.alert('bn' + n, n >= 1000 ? 'danger' : 'warn', `${n.toLocaleString()}-аас олон барилга, гэр үерт өртлөө.`);
    this.affectedDirty = true;
  }

  onViewStill() { if (this.impact?.result) this.affectedDirty = true; }

  /** Colour the flooded buildings in the current view (nearest first, up to 8,000 in 2D / 15,000 in 3D). */
  async refreshAffected() {
    this.affectedDirty = false;
    this.affectedBusy = true;
    this.lastAffected = performance.now();
    try {
      const v = this.mapc.activeView, e = v.extent, m = this.solver.meta;
      // 3D: favour the foreground — a point 45 % of the way from under the camera to the look-at point; 2D: the centre
      const cam = v.type === '3d' && v.camera?.position;
      const c = cam && v.center ? { x: cam.x + 0.45 * (v.center.x - cam.x), y: cam.y + 0.45 * (v.center.y - cam.y) } : v.center;
      // a tilted SceneView's extent covers only part of what is visible: in 3D select by distance alone
      const box = e && v.type !== '3d' ? [e.xmin - m.x0, m.y1 - e.ymax, e.xmax - m.x0, m.y1 - e.ymin] : null;
      const center = c ? [c.x - m.x0, m.y1 - c.y] : null;       // over the limit, the closest buildings are kept
      const limit = v.type === '3d' ? 4000 : 8000;      // 3D extrusions (and the base-layer filter) are costly               // footprints are cached, only new ones are fetched
      await this.mapc.syncAffected(this.impact.result && this.display.affected ? this.impact.affected(limit, box, center) : []);
    } finally { this.affectedBusy = false; }
  }

  alert(key, level, text) {
    if (this.fired.has(key)) return;
    this.fired.add(key);
    this.alerts.unshift({ t: this.solver.t, level, text });
    this.renderAlerts();
  }

  renderAlerts() {
    const ul = $('alerts');
    if (!ul) return;
    ul.innerHTML = this.alerts.length
      ? this.alerts.slice(0, 40).map(a => `<li class="lv-${a.level}"><span class="dot"></span><span>${a.text}</span><time>${this.fmtClock(a.t).slice(0, 5)}</time></li>`).join('')
      : '<li class="empty">Үйл явдал бүртгэгдээгүй байна.</li>';
  }

  resetHistory() {
    this.alerts = [];
    this.fired = new Set();
    this.lastImpactT = 0;
    this.lastImpactReal = 0;
    this.hist = [];
    this.probeHist = [];
    this.lastHistMin = -1;
    this.achieved = 0;
  }

  resetSim() {
    const s = this.solver;
    this.resetCount = (this.resetCount || 0) + 1;
    this.setRunning(false);
    s.reset();
    this.resetHistory();
    const tEnd = this.scn.durH * 3600;
    this.snapInterval = Math.max(120, Math.ceil(tEnd / s.maxSnaps / 60) * 60);
    this.nextSnap = this.snapInterval;
    this.viewSnapshot = null;
    if (this.impact) { this.impact.cancel(); this.impact.result = null; }
    this.affectedDirty = false;
    this.mapc?.clearAffected();
    this.runSig = null;
    this.updateSummary();
    this.renderAlerts();
    this.updateStatsUI();
    this.updateTimeUI();
    this.mapc?.requestRender();
  }

  setRunning(on) {
    if (on && this.solver && this.solver.t >= this.scn.durH * 3600 - 1e-3) return;
    this.running = on;
    if (on) {
      this.viewSnapshot = null; this.lastTick = performance.now(); this.mapc?.requestRender();
      const sc = this.scn;
      if (this.solver.t === 0) this.runSig = [sc.i, sc.d, sc.shape, sc.area, sc.center, sc.radiusKm].join('|');
    }
    this.mapc?.updateOverlays();   // Бөөрөлжүүт: ажиллаж байхад хүрээ бүдэг, бариулгүй
    const b = $('play');
    b.textContent = on ? '⏸ Түр зогсоох' : (this.solver && this.solver.t > 0 ? '▶ Үргэлжлүүлэх' : '▶ Эхлүүлэх');
    b.classList.toggle('running', on);
  }

  // ------------------------------------------------------------------ geometry (EPSG:3857 metres)
  cellOfMerc(x, y) {
    const s = this.solver;
    return [(x - s.x0) / s.cellMerc, (s.y1 - y) / s.cellMerc];
  }
  cellOf(x, y) {
    if (!this.solver) return null;
    const [cx, cy] = this.cellOfMerc(x, y).map(Math.floor);
    return cx >= 0 && cy >= 0 && cx < this.solver.W && cy < this.solver.H ? [cx, cy] : null;
  }

  onMapClick(x, y) {
    if (!this.solver) return;
    if (this.clickMode === 'rain') {
      this.scn.center = [x, y];
      this.setClickMode('probe');
      this.updateSummary();
    } else if (this.clickMode === 'inflow') {
      if (!this.cellOf(x, y)) return;
      this.scn.inflows.push({ xy: [x, y], q: 20 });
      this.renderInflows();
      this.setClickMode('probe');
    } else {
      if (!$('probeBox')) return;           // point-analysis card removed: hovering shows depth / speed instead
      const c = this.cellOf(x, y);
      if (!c) return;
      this.probeCell = c;
      this.probeXY = [x, y];
      this.probeHist = [];
      this.probeDirty = true;
      $('probeBox').hidden = false;
      const [lon, lat] = toLonLat(x, y);
      $('probeHint').textContent = `Цэг: ${lat.toFixed(5)}°N, ${lon.toFixed(5)}°E`;
    }
    this.mapc.updateOverlays();
    this.mapc.requestRender();
  }

  /** Хулганы доорх барилга (arcgis.js hitTest) — `null` бол барилга биш */
  onBuildingHover(oid) {
    if (oid === this.hoverBld) return;
    this.hoverBld = oid;
    this.lastHover = 0;                              // дараагийн хүрээнд самбарыг шинэчилнэ
  }

  onHover(xy, px) {
    this.hoverCell = xy ? this.cellOf(...xy) : null;
    if (!xy) this.hoverBld = null;
    this.hoverPx = px;
    if (this.clickMode === 'probe' && !this.resizing && px) {
      const ed = this.areaEdgeAt(this.mapc.activeView, px.x, px.y);
      const cur = !ed ? '' : ed === 'move' ? 'move' : ed.length === 2 ? (ed === 'tl' || ed === 'br' ? 'nwse-resize' : 'nesw-resize') : (ed === 'l' || ed === 'r' ? 'ew-resize' : 'ns-resize');
      $('mapStack').style.cursor = cur;
      if (ed) $('tip').hidden = true;
    }
    if (!this.hoverCell) $('tip').hidden = true;
  }

  setClickMode(m) {
    this.clickMode = m;
    // Зааврын мэдэгдэл (.clickmode) УСТСАН (хэрэглэгч 2026-10-12) — горимыг загалмай заагч хэлнэ.
    $('mapStack').style.cursor = m === 'probe' ? '' : 'crosshair';
    if (m !== 'area' && this.areaDraft && !this.dragStart) { this.areaDraft = null; this.mapc?.updateOverlays(); }
  }

  renderInflows() {
    const ul = $('inflowList');
    ul.innerHTML = '';
    this.scn.inflows.forEach((p, i) => {
      const [lon, lat] = toLonLat(...p.xy);
      const li = document.createElement('li');
      li.innerHTML = `<span>Цэг ${i + 1} · ${lat.toFixed(3)}, ${lon.toFixed(3)}</span>
        <input type="number" min="0" step="1" value="${p.q}" title="м³/с"><button title="Устгах">✕</button>`;
      li.querySelector('input').oninput = ev => { p.q = Math.max(0, +ev.target.value || 0); };
      li.querySelector('button').onclick = () => { this.scn.inflows.splice(i, 1); this.renderInflows(); this.mapc.updateOverlays(); };
      ul.appendChild(li);
    });
  }

  // ------------------------------------------------------------------ UI
  bindUI() {
    this.helpOff = installHelp(this.root);
    const seg = (id, fn) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        el.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
        fn(b.dataset.v);
      }, { signal: this.abort.signal });
    };
    const setSeg = (id, v) => $(id)?.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === String(v)));
    const range = (id, fn, fmt = v => v) => {
      const el = $(id);
      if (!el) return null;
      const upd = () => {
        const v = +el.value; const t = $(id + 'v'); if (t) t.textContent = fmt(v);
        el.style.setProperty('--p', `${(v - el.min) / (el.max - el.min) * 100}%`);
        fn(v);
      };
      el.addEventListener('input', upd, { signal: this.abort.signal });
      upd();
      return el;
    };

    seg('res', v => { this.factor = +v; if (this.solver) { $('loading').classList.remove('hide'); $('loadMsg').textContent = 'Тооцооны торыг шинэчилж байна…'; setTimeout(() => { try { this.createSolver(); } catch (e) { this.fail(e); } }, 30); } });
    $('bldObs').onchange = () => { if (this.solver) { this.solver.buildGrid($('bldObs').checked); this.refreshGrid(); this.resetSim(); } };

    // Бөөрөлжүүт: талбай = бүх бүс эсвэл 16 бүсийн аль нэг (гараар зурах/харагдах хүрээ сонголт хасагдсан)
    seg('domain', v => {
      $('customArea').hidden = v !== 'custom';
      // хүрээний мэдээлэл (#areaInfo) нуугдсан хэвээр — хэрэглэгч 2026-11-19 "hide"; updateAreaInfo бичсээр
      if (v === 'all') { this.zoneId = null; this.zoneDetail = null; $('zonePick').value = ''; this.setClickMode('probe'); if (this.area) this.setArea(null); else this.mapc?.updateOverlays(); }
      else if ($('zonePick').value) this.pickZone(+$('zonePick').value);
    });
    $('zonePick').addEventListener('change', e => this.pickZone(+e.target.value), { signal: this.abort.signal });
    $('moreBox').addEventListener('toggle', () => this.updateRainUI(), { signal: this.abort.signal });
    const presets = $('presets');
    // Бөөрөлжүүт: «Жишиг» + 10/25/50/100 жилийн тооцооны бороо (public/flood/data/design_rain.json —
    // scripts/00_data_hub/07_design_rainfall.py, станцын түүхэн архиваас). Файл ирэхэд дахин зурна.
    this.renderPresets = list => {
    presets.replaceChildren();
    for (const p of list) {
      const b = document.createElement('button');
      const inf = p.soil === 0 ? ' · нэвчилтгүй' : '';
      b.classList.toggle('wide', p.soil != null);          // хөрсөө заасан хувилбар бүтэн мөрөнд (flood.css)
      b.innerHTML = p.total_mm != null
        ? `<b>${p.name}</b><span>${Math.round(p.total_mm)} мм · ${fmtDur(p.d)}</span>`
        : `<b>${p.name}</b><span>${p.i} мм/ц · ${fmtDur(p.d)}${inf}</span>`;
      if (p.title) b.title = p.title;
      b.onclick = () => {
        $('rainI').value = p.i; $('rainD').value = p.d;
        $('rainI').dispatchEvent(new Event('input')); $('rainD').dispatchEvent(new Event('input'));
        this.scn.shape = p.shape; setSeg('rainShape', p.shape);
        this.scn.curve = p.curve ? { pts: p.curve, i0: p.i, d0: p.d } : null;
        if (p.soil != null) { this.scn.soil = p.soil; setSeg('soil', p.soil); this.updateSummary(); }
        this.updateRainUI();
        presets.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      };
      presets.appendChild(b);
    }
    };
    this.renderPresets(PRESETS);
    range('rainI', v => { this.scn.i = v; this.updateRainUI(); });
    range('rainD', v => {
      this.scn.d = v;
      // the run must outlast the rain (+1 h of runoff): "Удаан" is 12 h of rain, the default run only 3 h,
      // so it used to stop before the soils saturated and the mountains started to drain
      const need = Math.min(24, Math.ceil((v / 60 + 1) * 2) / 2), dur = $('dur');
      if (dur && this.scn.durH < need) { dur.value = need; dur.dispatchEvent(new Event('input')); }
      this.updateRainUI();
    }, v => v >= 120 ? `${v} (${(v / 60).toFixed(1)} цаг)` : v);
    // Эрчим, хугацааны тоо дээр дарж утгыг гараас бичнэ (хэрэглэгч 2026-10-12: "mm bolon hour deer
    // daraad garaas bichij bas boldog bolgo"). Enter / гадагш дарахад батлагдана, Esc цуцална; утга
    // гулсуурын муж руу хавчигдаж, гулсуур чирсэнтэй ИЖИЛ 'input' үйл явдлаар дамжина.
    const editable = id => {
      const el = $(id), t = $(id + 'v');
      if (!el || !t) return;
      t.classList.add('val-edit');
      t.addEventListener('click', () => {
        if (t.querySelector('input')) return;
        const inp = document.createElement('input');
        Object.assign(inp, { type: 'number', min: el.min, max: el.max, step: '1', value: el.value, className: 'val-input' });
        t.textContent = ''; t.append(inp); inp.focus(); inp.select();
        let done = false;
        const commit = ok => {
          if (done) return; done = true;
          const v = Math.round(+inp.value);
          inp.remove();
          if (ok && inp.value !== '' && Number.isFinite(v)) el.value = String(Math.min(+el.max, Math.max(+el.min, v)));
          el.dispatchEvent(new Event('input'));     // бичвэрийг сэргээнэ
        };
        inp.addEventListener('keydown', e => {
          if (e.key === 'Enter') commit(true);
          else if (e.key === 'Escape') commit(false);
        });
        inp.addEventListener('blur', () => commit(true));
      }, { signal: this.abort.signal });
    };
    editable('rainI'); editable('rainD');
    seg('rainShape', v => { this.scn.shape = v; this.updateRainUI(); });
    seg('rainArea', v => {
      this.scn.area = v;
      $('radiusField').hidden = v !== 'circle';
      if (v === 'circle') {
        if (!this.scn.center) { const c = this.mapc.activeView.center; this.scn.center = [c.x, c.y]; }
        this.setClickMode('rain');
      } else this.setClickMode('probe');
      this.mapc?.updateOverlays();
      this.updateSummary();
    });
    range('rainR', v => { this.scn.radiusKm = v; this.mapc?.updateOverlays(); this.updateSummary(); });
    seg('soil', v => { this.scn.soil = +v; this.updateRainUI(); });
    range('man', v => { this.scn.manning = v; }, v => v.toFixed(1));
    range('drain', v => { this.scn.drain = v; this.updateSummary(); });
    $('tuulOn').onchange = e => { this.scn.tuulOn = e.target.checked; $('tuulField').hidden = !e.target.checked; this.updateSummary(); };
    range('tuulQ', v => { this.scn.tuulQ = v; this.updateSummary(); });
    $('addInflow').onclick = () => this.setClickMode('inflow');
    range('dur', v => {
      this.scn.durH = v;
      this.updateSummary?.();
      if (this.solver) this.updateTimeUI();
      if (this.hist) this.chartsDirty = true;
    }, v => v);
    // playback speed: 4 simple choices, fine-tuning slider under "advanced" (log scale 1×–3600×)
    const speedLabel = sp => sp < 60 ? `${sp} сек` : sp < 3600 ? `${+(sp / 60).toFixed(sp < 600 ? 1 : 0)} мин` : `${+(sp / 3600).toFixed(1)} цаг`;
    $('speed').value = 58;
    range('speed', v => {
      const sp = Math.round(Math.pow(3600, v / 100));
      this.scn.speed = sp;
      $('speedTxt').textContent = speedLabel(sp);
      setSeg('speedSeg', ['30', '120', '600', '3600'].find(x => Math.abs(Math.log(+x / sp)) < 0.08) ?? '');
    }, v => Math.round(Math.pow(3600, v / 100)));
    seg('speedSeg', v => {
      const el = $('speed');
      el.value = Math.round(100 * Math.log(+v) / Math.log(3600));
      el.dispatchEvent(new Event('input'));
      this.scn.speed = +v;                      // exact value (the slider is integer-stepped)
      $('speedTxt').textContent = speedLabel(+v); $('speedv').textContent = v;
      setSeg('speedSeg', v);
    });
    $('speedSeg').querySelector('[data-v="120"]').click();   // default: 1 s = 2 min
    $('play').onclick = () => this.setRunning(!this.running);
    $('reset').onclick = () => this.solver && this.resetSim();

    $('timeline').addEventListener('input', e => {
      const s = this.solver;
      if (!s) return;
      this.setRunning(false);
      const T = +e.target.value / 1000 * this.scn.durH * 3600;
      if (T >= s.t - 1 || !s.snaps.length) this.viewSnapshot = null;
      else {
        let best = s.snaps[0];
        for (const sn of s.snaps) if (sn.time <= T + 1) best = sn;
        this.viewSnapshot = best.time >= s.t - 1 ? null : best;
      }
      this.updateTimeUI(T);
      this.mapc?.requestRender();
    }, { signal: this.abort.signal });

    const rr = () => this.mapc?.requestRender();
    seg('mode', v => { this.display.mode = +v; this.updateLegend(); rr(); });
    range('thr', v => { this.display.thr = v / 100; rr(); });
    range('op', v => { this.display.opacity = v / 100; rr(); });
    range('hill', v => { this.display.hill = v / 100; rr(); });
    const onChange = (id, fn) => { const el = $(id); if (el) el.onchange = fn; };
    onChange('parts', e => { this.display.particles = e.target.checked; rr(); });
    onChange('showBld', e => { this.display.buildings = e.target.checked; rr(); });
    // "Барилга" — үерт автсан барилгыг зэрэглэлийн өнгөөр зурагт гаргах/нуух (хэрэглэгч 2026-10-09; урсгалын
    // сумын товчийг орлов — `display.arrows` кодод үлдсэн ч товчгүй тул үргэлж унтраалттай)
    $('bldBtn').onclick = () => {
      this.display.affected = !this.display.affected;
      $('bldBtn').classList.toggle('on', this.display.affected);
      this.affectedDirty = true;
      if (!this.affectedBusy) void this.refreshAffected();
    };
    // 3D-д сувгийн ус анх нээгдэнэ. Хоёр харагдац сонголтоо тусад нь хадгална.
    const styles = { '2d': this.display.waterStyle, '3d': 1 };
    let activeView = '2d';
    seg('waterStyle', v => {
      this.display.waterStyle = styles[activeView] = +v;
      this.updateLegend();
      rr();
    });
    onChange('bld3d', e => { this.display.buildings3d = e.target.checked; this.mapc?.setBuildings3d(e.target.checked); });
    // суурь зургийн цуглуулга нь Esri-ийн виджет (arcgis.js _basemapGallery), 2026-10-08
    seg('viewMode', async v => {
      activeView = v;
      this.display.waterStyle = styles[v];
      setSeg('waterStyle', styles[v]);
      $('view3d').hidden = v !== '3d';
      $('view2d').hidden = v === '3d';
      this.root.classList.toggle('is3d', v === '3d');
      this.updateLegend();
      await this.mapc?.setMode(v, $('view3d'));
    });
    this.exportWhich = 'hmax';
    onChange('exportSel', e => { this.exportWhich = e.target.value; });
    // сэдэв нь платформын толгойд — `applyTheme`-ийг React талын ажиглагч дуудна
    if ($('export')) $('export').onclick = () => this.exportTiff();
    // ⚠ Хоосон зай нь ЗӨВХӨН апп дотор эсвэл хуудасны биеэс ирсэн үед — платформын бусад
    // оролт, товчинд бичихэд симуляци асахгүй
    const onKey = e => {
      if (e.key === 'Escape') this.setClickMode('probe');
      const t = e.target, typing = /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) || t.isContentEditable;
      if (e.key === ' ' && !typing && (t === document.body || this.root.contains(t))) { e.preventDefault(); this.setRunning(!this.running); }
    };
    const onResize = () => { this.chartsDirty = true; this.drawCharts(); };
    this.listeners = [[document, 'keydown', onKey], [window, 'resize', onResize]];
    for (const [target, type, fn] of this.listeners) target.addEventListener(type, fn);
    this.updateLegend();
    this.updateRainUI();
    this.chartTimer = setInterval(() => this.drawCharts(), 250);
    // Диаграм баруун самбарын үлдсэн өндрийг эзэлдэг (flood.css .chartcard) тул самбарын
    // хэмжээ өөрчлөгдөхөд (цонх биш — платформын зурвас чирэх) ч дахин зурна.
    this.chartRO = new ResizeObserver(onResize);
    const cv = $('chartDomain');
    if (cv) this.chartRO.observe(cv);
  }

  startAreaDraw() {
    if (this.mapc?.mode === '3d') $('viewMode').querySelector('[data-v="2d"]').click();   // drawing works on the 2D map
    this.setClickMode('area');
  }

  /** One-line plain-language description of the scenario, above the Start button. */
  updateSummary() {
    const sc = this.scn, el = $('scnSummary');
    if (!el) return;
    const p = PRESETS.find(p => p.i === sc.i && p.d === sc.d && p.shape === sc.shape);
    const rain = `<b>${p ? p.name + ' · ' : ''}${sc.i} мм/ц · ${fmtDur(sc.d)}</b>`;
    const tuul = sc.tuulOn ? (this.solver && !this.tuulInside() ? 'Туул голын орох цэг тооцооны талбайгаас гадна' : `Туул голын зарцуулга ${sc.tuulQ} м³/с`) : null;
    const where = this.area && this.solver ? `${Math.round(this.solver.W * this.solver.H * this.solver.dx ** 2 / 1e6).toLocaleString()} км²` : 'бүх бүсийн хэмжээнд';
    const extra = [where, SOIL[sc.soil], tuul].filter(Boolean).join(' · ');
    // rain settings are baked into what has already been simulated: say so if they change mid-run
    const sig = [sc.i, sc.d, sc.shape, sc.area, sc.center, sc.radiusKm].join('|');
    const stale = this.solver && this.solver.t > 0 && this.runSig && sig !== this.runSig;
    el.innerHTML = `${rain} · ${extra} · ${sc.durH} цаг` +
      (stale ? `<span class="stale">⚠ Хур тунадасны тохиргоо өөрчлөгдсөн — ↺ товчоор дахин эхлүүлнэ үү.</span>` : '');
    $('reset').classList.toggle('attn', !!stale);
  }

  updateRainUI() {
    const { i, d, shape, soil } = this.scn;
    this.updateSummary();
    const match = PRESETS.findIndex(p => p.i === i && p.d === d && p.shape === shape && (p.soil == null || p.soil === soil));
    $('presets').querySelectorAll('button').forEach((b, k) => b.classList.toggle('on', k === match));
    $('rainTotal').textContent = (i * d / 60).toFixed(0);
    $('rainPeak').textContent = (shape === 'uniform' ? i : 2 * i).toFixed(0);
    const c = $('hyeto');
    const data = [];
    for (let k = 0; k <= 60; k++) { const t = k / 60 * d * 60; data.push([t / 60, this.rainRate(t) * 3.6e6]); }
    const col = themeColors();
    drawChart(c, { xmax: d, left: 'мм/ц', series: [{ data, fill: col.rain, color: col.rain }, { data, color: col.rain, label: 'Борооны эрчим', unit: 'мм/ц', digits: 0 }] });
  }

  updateLegend() {
    const L = { ...LEGENDS[this.display.mode] };
    ($('waterCard') || $('waterStyle')).style.display = this.display.mode === 0 ? '' : 'none';     // the look only applies to depth — тусдаа карт бүхэлдээ нуугдана
    if (this.display.mode === 0 && this.display.waterStyle !== 0) {
      L.title = this.display.waterStyle === 2 ? 'Усны гүн' : 'Усны гадарга';
      L.grad = this.display.waterStyle === 2 ? 'linear-gradient(90deg,rgba(87,128,128,.45),#1f546b 45%,#0a2645)' : 'linear-gradient(90deg,#335c70,#0d1f3a)';
      if (this.root.classList.contains('is3d')) L.grad = 'linear-gradient(90deg,rgba(86,157,125,.55),#287E76 45%,#0C514C)';
      L.ticks = ['гүехэн', '', '', '', 'гүн'];
    }
    if (this.display.mode === 4) {           // arrival colours are stretched over the time simulated so far
      const T = Math.max(this.solver ? this.solver.t : 0, 60) / 60;
      L.ticks = [0, 0.25, 0.5, 0.75, 1].map(f => (f * T >= 120 ? `${(f * T / 60).toFixed(1)} ц` : `${Math.round(f * T)} мин`));
    }
    this.legendT = this.solver?.t;
    let h = `<div>${L.title}</div>`;
    if (L.grad) h += `<div class="bar" style="background:${L.grad}"></div><div class="ticks">${L.ticks.map(t => `<span>${t}</span>`).join('')}</div>`;
    else h += `<div class="cls" style="margin-top:5px">${L.cls.map(([c, t]) => `<span style="--c:${c}">${t}</span>`).join('')}</div>`;
    $('legend').innerHTML = h;
  }

  fmtClock(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  updateTimeUI(viewT = null) {
    const s = this.solver, tEnd = this.scn.durH * 3600;
    const t = viewT ?? s.t;
    $('clock').textContent = this.fmtClock(this.viewSnapshot ? this.viewSnapshot.time : t);
    $('clockOf').textContent = '/ ' + this.fmtClock(tEnd);
    if (viewT == null) $('timeline').value = Math.round(Math.min(1, s.t / tEnd) * 1000);
    $('prog').style.width = `${Math.min(100, s.t / tEnd * 100)}%`;
    const tl = $('timeline');
    tl.style.setProperty('--p', `${tl.value / 10}%`);
    const tag = $('viewTag');
    tag.textContent = this.viewSnapshot ? 'Өмнөх агшин' : (this.running ? 'Тооцоолж байна' : s.t > 0 ? 'Түр зогссон' : 'Бэлэн');
    tag.classList.toggle('hist', !!this.viewSnapshot);
  }

  updateStatsUI() {
    const s = this.solver, st = s.stats;
    const cum = this.cumRain(s.t);
    $('sRain').textContent = (this.rainRate(s.t) * 3.6e6).toFixed(1);
    $('sRainCum').textContent = cum.toFixed(1);
    $('sWet').textContent = ((st.wetArea || 0) / 1e6).toFixed(2);
    $('sVol').textContent = (st.vol / 1e6).toFixed(2);
    // ⚠ Хот даяарх дээд гүн самбарт ГАРАХГҮЙ (хэрэглэгч 2026-11-04) — `#sDepth` нь заагчийн доорх гүн, `updateTooltip` бичнэ.
    $('sVmax').textContent = st.vmax.toFixed(2);
    if (this.display.mode === 4 && Math.abs((this.legendT || 0) - s.t) > 30) this.updateLegend();
    const bal = s.rainVol + s.inflowVol;
    $('perf').textContent = `Хугацааны алхам ${s.lastDt.toFixed(2)} с · кадрт ${this.stepsPerFrame || 0} алхам · хурдасгал ${Math.round(this.achieved)}× · нийт ${s.steps.toLocaleString()} алхам` +
      (bal > 0 ? ` · орсон усны эзэлхүүн ${(bal / 1e6).toFixed(2)} сая м³, үүнээс гадаргад ${(100 * st.vol / bal).toFixed(0)}%` : '');
    this.updateTimeUI();
  }

  cumRain(t) {           // mm fallen up to t (analytic integral of the hyetograph)
    let sum = 0;
    const n = 200, D = Math.min(t, this.scn.d * 60);
    for (let k = 0; k < n; k++) sum += this.rainRate((k + 0.5) / n * D) * D / n;
    return sum * 1000;
  }

  updateProbeUI() {
    const s = this.solver, p = s.probe(...this.probeCell);
    $('pH').textContent = p.h.toFixed(2);
    $('pV').textContent = p.v.toFixed(2);
    $('pW').textContent = (p.z + p.h).toFixed(1);
    $('pHm').textContent = p.hmax.toFixed(2);
    $('pArr').textContent = p.arrival >= 0 ? p.arrival.toFixed(0) : '—';
    const hr = p.hazard;
    $('pHz').textContent = hr <= 0 ? '—' : hr < 0.75 ? 'Бага' : hr < 1.25 ? 'Дунд' : hr < 2 ? 'Өндөр' : 'Онц өндөр';
    this.chartsDirty = true;
  }

  updateTooltip() {
    const s = this.solver, c = this.hoverCell, tip = $('tip');
    const p = s.probe(...c);
    // ⚠⚠ Баруун самбарын "Усны гүн" = ЗААГЧИЙН ДООРХ нүдний гүн (хэрэглэгч 2026-11-04: "cursor haana ochino
    // ter usnii gun baruun paneld haragdana"). Хуурай нүдэнд 0.00, барилгын нүдэнд тэр барилгын дээд гүн;
    // заагч зургаас гарахад сүүлийн утга үлдэнэ. Хөвөгч самбараас "Усны гүн" мөр ХАСАГДСАН (давхардал).
    const depthEl = $('sDepth');
    if (depthEl) {
      const d = this.hoverBld != null ? this.impact?.depthOf(this.hoverBld) : (p.building ? null : p.h);
      depthEl.textContent = d == null ? '—' : d.toFixed(2);
    }
    tip.hidden = false;
    tip.style.left = this.hoverPx.x + 'px';
    tip.style.top = this.hoverPx.y + 'px';
    // ⚠⚠ БАРИЛГА ДЭЭР — тухайн барилгын хөвөгч самбар (хэрэглэгч 2026-10-12: "ene hereggui harin
    // tuhain barilga deer cursor ochihod hover panelaar haragdana" — баруун самбарын "Үерийн
    // эрсдэлийн дүгнэлт" картын оронд). Гүн нь `impact`-ийн хамгийн их гүн (хананы дэргэд),
    // ангилал нь зураг дээрх будгийн өнгөтэй ижил `CLASSES`. Тооцоо хийгдээгүй бол самбар гарахгүй.
    if (this.hoverBld != null) {
      const d = this.impact?.depthOf(this.hoverBld);
      if (d == null) { tip.hidden = true; return; }
      const cls = [...CLASSES].reverse().find(k => d >= k.min);
      tip.classList.add('rich');
      tip.innerHTML = `<b class="ttl">Барилга</b>` +
        `<span class="cls"><i style="background:${cls ? cls.color : 'transparent'}"></i>${cls ? cls.note : 'Үерт өртөөгүй'}</span>` +
        `<span class="kv"><span>Усны дээд гүн</span><b>${d.toFixed(2)} м</b></span>` +
        (cls ? `<span class="kv"><span>Гүний ангилал</span><b>${cls.name}</b></span>` : '');
      return;
    }
    // Газрын өндөр хөвөгч тайлбарт ГАРАХГҮЙ (хэрэглэгч 2026-10-09); хуурай нүд, барилгын нүдэнд гарахгүй.
    if (p.building || p.h <= 0.005) { tip.hidden = true; return; }
    // ⚠ Устай нүд — барилгын самбартай НЭГ загвар (хэрэглэгч 2026-10-12: "hover paneliin design
    // saijruul"; урьд нь "Гүн 0.08 м · хурд 0.57 м/с" гэсэн нэг мөр). Аюулын зэрэг нь баруун
    // самбарын `#pHz`, "Аюулын зэрэг" горимын таних тэмдэгтэй ИЖИЛ хил, өнгө (LEGENDS[2]).
    const hr = p.hazard, hz = LEGENDS[2].cls;
    const k = hr < 0.75 ? 0 : hr < 1.25 ? 1 : hr < 2 ? 2 : 3;
    tip.classList.add('rich');
    tip.innerHTML = `<b class="ttl">Үерийн ус</b>` +
      `<span class="kv"><span>Урсгалын хурд</span><b>${p.v.toFixed(2)} м/с</b></span>` +
      (hr > 0 ? `<span class="kv"><span>Аюулын зэрэг</span><b><i style="background:${hz[k][0]}"></i>${['Бага', 'Дунд', 'Өндөр', 'Онц өндөр'][k]}</b></span>` : '');
  }

  drawCharts() {
    if (!this.chartsDirty || !this.solver) return;
    this.chartsDirty = false;
    const xmax = this.scn.durH * 60, c = themeColors(), now = this.solver.t / 60;
    drawChart($('chartDomain'), { xmax, cursor: now, left: 'мм/ц', right: 'км²',
      empty: 'Тооцоо эхлээгүй байна', series: [
        { data: this.hist.map(h => [h[0], h[1]]), color: c.rain, fill: c.rain, axis: 'left', label: 'Борооны эрчим', unit: 'мм/ц', digits: 1 },
        { data: this.hist.map(h => [h[0], h[2]]), color: c.accent, axis: 'right', label: 'Усанд автсан талбай', unit: 'км²', digits: 2, min: 1 },
      ] });
    if (this.probeCell) drawChart($('chartProbe'), { xmax, cursor: now, left: 'Усны гүн, м', right: 'Урсгалын хурд, м/с',
      refs: [{ y: 0.5, label: '0.5 м — явган зорчигчид аюултай', color: c.danger }, { y: 0.3, label: '0.3 м — автомашины хөдөлгөөнд аюултай', color: c.warn }],
      empty: 'Тооцоо эхлээгүй байна', series: [
        { data: this.probeHist.map(h => [h[0], h[1]]), color: c.accent, axis: 'left', label: 'Усны гүн', unit: 'м', digits: 2, min: 0.6 },
        { data: this.probeHist.map(h => [h[0], h[2]]), color: c.speed, axis: 'right', label: 'Урсгалын хурд', unit: 'м/с', digits: 2, min: 1 },
      ] });
  }

  exportTiff() {
    const s = this.solver;
    if (!s) return;
    const which = this.exportWhich;
    const [layer, ch] = { hmax: ['max', 0], vmax: ['max', 1], arr: ['max', 2], hz: ['max', 3], h: ['h', 0] }[which];
    const rows = [];
    s.readLayer(layer, ch, (y, n, arr) => {
      if (which === 'arr') for (let i = 0; i < arr.length; i++) if (arr[i] < 0) arr[i] = -9999;
      rows.push(arr);
    });
    const blob = writeGeoTIFF({ width: s.W, height: s.H, rows, x0: s.x0, y1: s.y1, res: s.cellMerc });
    const names = { hmax: 'max_gun_m', vmax: 'max_hurd_ms', arr: 'us_hurekh_min', hz: 'aiul_HR', h: 'gun_m' };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `UB_uer_${names[which]}_${Math.round(s.dx)}m_t${Math.round(s.t / 60)}min.tif`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
}

