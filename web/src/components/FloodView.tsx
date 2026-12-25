"use client";

import { onMainView } from "@/lib/mainView";
import * as React from "react";
import "./flood.css";

/** Дахин төлөвлөлт: Бөөрөлжүүтийн үерийн симуляцийг (components/FloodView.tsx + lib/flood/*.js) үг үсэгчлэн хуулсан.
 *  Ялгаа: өгөгдөл `public/flood/` (DSM-ээс), бүс = шинжилгээний 108 хэсэг (units.geojson).
 *  Сонгосон хэсгийн тооцооны хүрээ = хэсгийн хүрээ + энэ буфер (м) — дээд талын жалгыг багтаана. ТААМАГЛАЛ. */
const ZONE_BUFFER_M = 500;
const R = 6378137;
const toMerc = (lon: number, lat: number): [number, number] => [R * lon * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
type FloodZone = { id: number; name: string; rings: number[][][]; bbox: [number, number, number, number]; label: [number, number] };

/* --------------------------------------------------------------------------
   ҮЕРИЙН СИМУЛЯЦИ — ПЛАТФОРМД ШУУД (2026-10-09-нд iframe-ээс хөрвүүлсэн)

   Эх нь өөр хүний бичсэн бие даасан апп (`I:/Environment/Flood_envi`): 2D
   гүехэн усны local-inertial загвар WebGL2 дээр, барилгын нөлөөллийн
   шинжилгээ, ArcGIS-ийн 2D/3D. Урьд нь `public/flood/index.html`-ийг
   iframe-ээр харуулдаг байсан; хэрэглэгч 2026-10-09-нд платформын код руу
   хөрвүүлэхийг хүсэв ("hurwuul").

   Бүтэц:
   · `lib/flood/` — хөдөлгүүр (solver, renderer, impact, chart, geotiff),
     зураг (arcgis.js), удирдлага (app.js). JS хэвээр (allowJs): 3,300 мөр
     GPU код, тооцоог үг үсэгчлэн хадгалсан.
   · Энэ файл — аппын бүтэц (JSX) ба амьдралын мөчлөг.
   · `flood.css` — загвар, БҮГД `.flood-app`-аар хязгаарлагдсан.
   · Өгөгдөл `public/flood/data/` дотор хэвээр (19 МБ, статик).

   ⚠⚠ БҮТЭЦ НЬ REACT-ААР НЭГ Л УДАА ЗУРАГДАНА (`MARKUP` модулийн тогтмол):
   удирдлага (`App`) элементүүдийг id-аар нь олж шууд өөрчилдөг (анги,
   бичвэр, `hidden`, innerHTML). React дахин зурж тэдгээрийг хуучин утгаар
   нь дарж бичих ёсгүй — ижил элементийн лавлагаа нь React-д "өөрчлөгдөөгүй"
   гэсэн үг. Төлөв (state) нэмэхдээ үүнийг санана.
   ⚠ Id-ууд үндсээрээ хязгаарлагдсан хайлтаар олдоно (`ROOT.querySelector`),
   `document.getElementById` биш — платформын бусад хэсэгтэй мөргөлдөхгүй.

   ⚠ SDK: платформын ачаалагч (4.33, `lib/arcgis-sdk.ts`). Эх апп 4.34-ийг
   өөрөө ачаалдаг байсан — нэг баримтад хоёр хувилбар байж болохгүй.
   ⚠ СЭДЭВ: өнгө нь `:root[data-theme]`-ийг CSS-ээр дагана; диаграм ба 3D-ийн
   дэвсгэр canvas-д зурагддаг тул `data-theme` солигдоход `applyTheme()`.
   ⚠ Аппын өөрийн толгой (лого, "?" заавар, сэдэв солих товч) ба заавар
   цонх ОРООГҮЙ — 2026-10-08-нд аль хэдийн нуугдсан байсан.
   -------------------------------------------------------------------------- */

type FloodApp = { start(): Promise<void>; destroy(): void; applyTheme(): void; setZones(z: FloodZone[]): void; externalView?: unknown; mapc?: { setActive?(on: boolean): void } };

const MARKUP = (
  <>
    {/* ============ ЗҮҮН: хувилбар ============ */}
    <aside className="panel left">
      <div className="scroll">
        {/* Талбай — Бөөрөлжүүт: бүх бүс (төлөвлөлтийн хил + 5 км) эсвэл 16 бүсийн аль нэг (хүрээ + буфер).
            Сонголтыг app.js setZones()-оор бөглөнө; хүрээг зураг дээрх бариулаар нарийвчилж болно. */}
        <section className="card simple bare">
          <div className="seg" id="domain">
            <button data-v="all" className="on">Бүх төслийн хэмжээнд</button>
            <button data-v="custom">Сонгосон кварталд</button>
          </div>
          <div id="customArea" hidden>
            <select className="zonePick" id="zonePick" aria-label="Хэсэг сонгох" defaultValue="">
              <option value="" disabled>Квартал сонгох…</option>
            </select>
          </div>
          {/* Хүрээний мэдээлэл (#areaInfo) устгасан — хэрэглэгч 2026-11-19; app.js updateAreaInfo элементгүй бол алгасна */}
        </section>

        {/* Бороо — нягт карт, "Нийт … мм хур" мөр нуугдсан (app.js бичсээр) */}
        <section className="card simple rain">
          <div className="presets" id="presets" />
          <div className="field">
            <label>
              <span>Борооны эрчим</span>
              <span>
                <b id="rainIv">30</b> мм/ц
              </span>
            </label>
            <input type="range" id="rainI" min="1" max="120" step="1" defaultValue="40" />
          </div>
          <div className="field">
            <label>
              <span>Үргэлжлэх хугацаа</span>
              <span>
                <b id="rainDv">60</b> мин
              </span>
            </label>
            <input type="range" id="rainD" min="10" max="720" step="1" defaultValue="60" />
          </div>
          <p className="hint" hidden>
            Нийт хур тунадас <b id="rainTotal">40</b> мм · дээд эрчим <b id="rainPeak">40</b> мм/ц
          </p>
        </section>

        <section className="card simple">
          <h2>Хөрсний чийгийн төлөв</h2>
          <div className="seg small" id="soil">
            <button data-v="1" className="on">Хуурай</button>
            <button data-v="0.6">Чийглэг</button>
            <button data-v="0.25">Ханасан</button>
          </div>
        </section>

        {/* Харагдац — газрын зургаас шилжсэн (2026-10-08) */}
        <section className="card simple viewcard">
          <h2>Дүрслэл</h2>
          <div className="seg small wrap" id="mode">
            <button data-v="0" className="on">Усны гүн</button>
            <button data-v="1">Урсгалын хурд</button>
            <button data-v="2">Аюулын зэрэг</button>
            <button data-v="3">Дээд гүн</button>
            {/* «Үер хүрэх хугацаа» (data-v=4) хасагдсан — хэрэглэгч 2026-11-19 */}
          </div>
        </section>

        {/* Усны харагдац — "Дүрслэл"-ээс салсан тусдаа карт (хэрэглэгч 2026-10-12). Усны гүний
            горимд л үйлчилнэ тул бусад горимд карт бүхэлдээ нуугдана (app.js updateLegend). */}
        <section className="card simple viewcard" id="waterCard">
          <h2>Усны харагдац</h2>
          <div className="seg small" id="waterStyle">
            <button data-v="1" className="on">Бодит</button>
            <button data-v="2">Хөдөлгөөнт</button>
            <button data-v="0">Гүний шатлал</button>
          </div>
        </section>

        <details className="card adv-card" id="moreBox">
          <summary>
            <h2>⚙ Нэмэлт тохиргоо</h2>
          </summary>

          {/* ⚠ Тооцооны хугацаа, хур тунадасны диаграм, ус зайлуулалт ба урсац, тооцооны тохиргоо НУУГДСАН
              (хэрэглэгч 2026-10-12: "2 zurag deerhiig del"). app.js элементүүдийг id-аар нь уншиж бичсээр тул
              DOM-оос устгаагүй — утгууд нь анхдагчаараа (3 цаг · 10 мм/ц · Туулгүй · 20 м · барилга саад ·
              Маннинг × 1.0), "Удаан" бороонд хугацаа өөрөө ургасаар. */}
          <div hidden>
            <h3 className="sub">Тооцооны хугацаа</h3>
            <div className="field">
              <label>
                <span>Симуляцийн үргэлжлэх хугацаа</span>
                <span>
                  <b id="durv">3</b> цаг
                </span>
              </label>
              <input type="range" id="dur" min="0.5" max="24" step="0.5" defaultValue="3" />
            </div>

            <h3 className="sub">Хур тунадас</h3>
            <div className="hyeto-box">
              <canvas className="hyeto" id="hyeto" />
            </div>
          </div>
          <div className="field">
            <label>
              <span>Хугацааны хуваарилалт</span>
            </label>
            <div className="seg small" id="rainShape">
              <button data-v="uniform" className="on">Жигд</button>
              <button data-v="tri">Оргил эрчимтэй</button>
              <button data-v="front">Эхэн үедээ эрчимтэй</button>
              {/* Бөөрөлжүүт: 10–100 жилийн хувилбарын тооцооны муруй (design_rain.json) */}
              <button data-v="ddf">Тооцооны муруй</button>
            </div>
          </div>
          <div className="field">
            <label>
              <span>Орон зайн тархалт</span>
            </label>
            <div className="seg small" id="rainArea">
              <button data-v="all" className="on">Жигд тархалттай</button>
              <button data-v="circle">Голомттой (аадар)</button>
            </div>
          </div>
          <div className="field" id="radiusField" hidden>
            <label>
              <span>Аадрын радиус</span>
              <span>
                <b id="rainRv">6</b> км
              </span>
            </label>
            <input type="range" id="rainR" min="1" max="25" step="0.5" defaultValue="6" />
          </div>

          <div hidden>
            <h3 className="sub">Ус зайлуулалт ба урсац</h3>
            <div className="field">
              <label>
                <span>Борооны ус зайлуулах шугамын хүчин чадал</span>
                <span>
                  <b id="drainv">10</b> мм/ц
                </span>
              </label>
              <input type="range" id="drain" min="0" max="40" step="1" defaultValue="10" />
            </div>
            <label className="check">
              <input type="checkbox" id="tuulOn" />
              <span>Туул голын урсацыг тооцох</span>
            </label>
            <div className="field" id="tuulField" hidden>
              <label>
                <span>Туул голын зарцуулга</span>
                <span>
                  <b id="tuulQv">40</b> м³/с
                </span>
              </label>
              <input type="range" id="tuulQ" min="5" max="1500" step="5" defaultValue="40" />
            </div>
            <button className="btn ghost wide" id="addInflow">
              ＋ Нэмэлт урсац орох цэг
            </button>
            <ul className="inflows" id="inflowList" />

            <h3 className="sub">Тооцооны тохиргоо</h3>
            <div className="field">
              <label>
                <span>Торын нүдний хэмжээ</span>
              </label>
              <div className="seg small" id="res">
                <button data-v="1">10 м</button>
                <button data-v="2" className="on">20 м</button>
                <button data-v="3">30 м</button>
              </div>
              <p className="hint" id="gridInfo">—</p>
            </div>
            <label className="check">
              <input type="checkbox" id="bldObs" defaultChecked />
              <span>Барилгыг урсгалын саад болгон тооцох</span>
            </label>
            <div className="field">
              <label>
                <span>Маннингийн барзгаршлын коэффициент</span>
                <span>
                  × <b id="manv">1.0</b>
                </span>
              </label>
              <input type="range" id="man" min="0.5" max="2" step="0.1" defaultValue="1" />
            </div>
            <div className="field">
              <label>
                <span>Дүрслэлийн хурд</span>
                <span>
                  <b id="speedv">120</b>×
                </span>
              </label>
              <input type="range" id="speed" min="0" max="100" step="1" defaultValue="58" />
            </div>
          </div>
        </details>
      </div>

      <footer className="runbar">
        {/* ⚠ Хувилбарын хураангуй мөр НУУГДСАН (хэрэглэгч 2026-10-12: "del") — app.js
            updateSummary бичсээр; тохиргоо өөрчлөгдвөл ↺ товч тодорно (attn). */}
        <p className="summary" id="scnSummary" hidden>
          —
        </p>
        {/* ⚠ Хурдасгалын мөр НУУГДСАН (хэрэглэгч 2026-10-12: "del") — app.js #speedSeg,
            #speedTxt-ийг уншсаар; анхдагч 1 с = 2 мин. */}
        <div className="speedrow" hidden>
          <span>Хурдасгал</span>
          <div className="seg small" id="speedSeg">
            <button data-v="30">30 с</button>
            <button data-v="120" className="on">2 мин</button>
            <button data-v="600">10 мин</button>
            <button data-v="3600">Дээд</button>
          </div>
          <span className="muted">
            1 с = <b id="speedTxt">2 мин</b>
          </span>
        </div>
        <div className="timebox">
          <div className="timehead">
            <div className="clock">
              <span id="clock">00:00:00</span>
              <small id="clockOf">/ 03:00:00</small>
            </div>
            {/* Төлөвийн шошго НУУГДСАН (хэрэглэгч 2026-10-12: "del"); app.js бичсээр */}
            <span className="tag" id="viewTag" hidden>
              Бэлэн
            </span>
          </div>
          <input type="range" id="timeline" min="0" max="1000" defaultValue="0" aria-label="Цагийн шугам" />
        </div>
        {/* Явцын зурвас цагийн шугамтай давхардах тул нуугдсан; app.js #prog-д бичсээр */}
        <div className="progress" hidden>
          <div id="prog" />
        </div>
        <div className="runrow">
          <button className="btn primary" id="play" title="Эхлүүлэх, зогсоох (Space)">
            ▶ Эхлүүлэх
          </button>
          <button className="btn" id="reset" title="Анхны төлөвт буцаах">
            ↺
          </button>
        </div>
      </footer>
    </aside>

    {/* ============ ЗУРАГ ============
        Зураг дээр ЗӨВХӨН ойртуулах ба суурь зургийн цуглуулга (Esri, зүүн дээд),
        2D/3D (дээд голд), таних тэмдэг (зүүн доод). */}
    <main className="mapwrap">
      <div id="mapStack">
        <div id="view2d" className="view" />
        <div id="view3d" className="view" hidden />
      </div>
      <div className="loading" id="loading">
        <div className="spin" />
        <div id="loadMsg">Өгөгдлийг ачаалж байна…</div>
      </div>
      <div className="maptools">
        <div className="seg glass viewmode" id="viewMode">
          <button data-v="2d" className="on">
            2D
          </button>
          <button data-v="3d">3D</button>
        </div>
      </div>
      <div className="modebar">
        <div className="legend" id="legend" />
      </div>
      <div className="tooltip" id="tip" hidden />
    </main>

    {/* ============ БАРУУН: үр дүн ============ */}
    <aside className="panel right floodResults" aria-label="Үерийн тооцооны үзүүлэлтүүд">
      <div className="scroll floodResultsScroll">
        {/* ⚠ "Тооцооны үр дүн" карт ГУРАВ болж салсан (хэрэглэгч 2026-10-12): Хур тунадас · Үер ·
            тархалтын явцын диаграм. Үерт өртсөн барилгын товч хур тунадасны картын ДЭЭР хэвээр
            (хэрэглэгч 2026-10-12: "hur tunadasiin deer"). */}
        {/* Дахин төлөвлөлт: барилга + гэрийн хүрээ локал (public/flood/footprints.json); анхдагчаар асаалттай */}
        <button type="button" className="chip on" id="bldBtn">
          ▦ Үерт өртсөн барилга, гэр
        </button>
        <section className="card statcard floodMetricCard floodRainMetrics" aria-labelledby="floodRainTitle">
          <div className="floodMetricHead">
            <span className="floodMetricIcon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M6 14a4 4 0 0 1-.5-8A6 6 0 0 1 17 5.5 4.3 4.3 0 0 1 18 14M8 17l-1 3m6-3-1 3m6-3-1 3" /></svg></span>
            <h2 id="floodRainTitle">Хур тунадас</h2>
          </div>
          <div className="tiles">
            <div className="tile">
              <span>Борооны эрчим</span>
              <div className="floodMetricValue"><b id="sRain">0.0</b><i>мм/ц</i></div>
            </div>
            <div className="tile">
              <span>Нийт хур тунадас</span>
              <div className="floodMetricValue"><b id="sRainCum">0.0</b><i>мм</i></div>
            </div>
          </div>
        </section>
        <section className="card statcard floodMetricCard floodWaterMetrics" aria-labelledby="floodWaterTitle">
          <div className="floodMetricHead">
            <span className="floodMetricIcon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3 12c3-3 6 3 9 0s6 3 9 0M3 17c3-3 6 3 9 0s6 3 9 0M3 7c3-3 6 3 9 0s6 3 9 0" /></svg></span>
            <h2 id="floodWaterTitle">Үер</h2>
          </div>
          <div className="tiles">
            <div className="tile">
              <span>Усанд автсан талбай</span>
              <div className="floodMetricValue"><b id="sWet">0.00</b><i>км²</i></div>
            </div>
            <div className="tile">
              <span>Усны эзэлхүүн</span>
              <div className="floodMetricValue"><b id="sVol">0.00</b><i>сая м³</i></div>
            </div>
            {/* ⚠ "Усны дээд гүн" (хот даяарх хамгийн гүн нүд) БИШ — заагчийн доорх нүдний усны гүн, амьд
                (хэрэглэгч 2026-11-04: "cursor haana ochino ter usnii gun baruun paneld haragdana").
                Заагч зургаас гартал сүүлийн утга үлдэнэ; хуурай нүдэнд 0.00. */}
            <div className="tile">
              <span>Усны гүн</span>
              <div className="floodMetricValue"><b id="sDepth">—</b><i>м</i></div>
            </div>
            <div className="tile">
              <span>Урсгалын дээд хурд</span>
              <div className="floodMetricValue"><b id="sVmax">0.00</b><i>м/с</i></div>
            </div>
          </div>
        </section>
        {/* Гарчиг ("Хур тунадас ба үерийн тархалтын явц") help.js-ээр canvas-ын өмнө нэмэгдэнэ */}
        <section className="card chartcard floodTrendCard">
          <canvas className="chart" id="chartDomain" role="img" aria-label="Хугацаанаас хамаарсан борооны эрчим (мм/ц), усанд автсан талбай (км²)">Хур тунадас ба үерийн тархалтын явц</canvas>
          <div className="floodChartLegend" aria-label="Графикийн өнгөний тайлбар">
            <span><i className="floodRainKey" aria-hidden="true" />Борооны эрчим</span>
            <span><i className="floodWaterKey" aria-hidden="true" />Автсан талбай</span>
          </div>
          {/* "Тооцооны мэдээлэл" НУУГДСАН (хэрэглэгч 2026-10-12: "del"); app.js #perf-д бичсээр */}
          <details className="adv" id="perfBox" hidden>
            <summary>Тооцооны мэдээлэл</summary>
            <p className="hint mono" id="perf">
              —
            </p>
          </details>
        </section>

        {/* "Үйл явдлын бүртгэл" карт НУУГДСАН (хэрэглэгч 2026-10-12: "hereggui del"); app.js #alerts-д бичсээр */}
        <section className="card" hidden>
          <h2>Үйл явдлын бүртгэл</h2>
          <ul className="alerts" id="alerts" />
        </section>
      </div>
    </aside>
  </>
);

export function FloodView({ active = true }: { active?: boolean }) {
  const root = React.useRef<HTMLDivElement>(null);
  const appRef = React.useRef<FloodApp | null>(null);
  // Шинжилгээний хэсгүүд (WGS84) → EPSG:3857 хил, буфертэй хүрээ, шошгоны цэг
  const [zones, setZones] = React.useState<FloodZone[]>([]);
  React.useEffect(() => {
    let dead = false;
    fetch("/data/units.geojson").then((r) => r.json()).then((j: { features: { properties: { blk: number; name: string }; geometry: { type: string; coordinates: number[][][] | number[][][][] } }[] }) => {
      if (dead) return;
      const k = Math.cos(47.93 * Math.PI / 180);   // газрын метр → Web Mercator
      setZones(j.features.map((f) => {
        const polys = (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) as number[][][][];
        const rings = polys.flat().map((r) => r.map(([x, y]) => toMerc(x, y)));
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const r of rings) for (const [x, y] of r) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
        const buf = ZONE_BUFFER_M / k;
        return { id: f.properties.blk, name: f.properties.name, rings, bbox: [x0 - buf, y0 - buf, x1 + buf, y1 + buf] as [number, number, number, number], label: [(x0 + x1) / 2, (y0 + y1) / 2] as [number, number] };
      }).sort((a, b) => a.name.localeCompare(b.name)));
    }).catch(() => setZones([]));
    return () => { dead = true; };
  }, []);
  const zonesRef = React.useRef(zones);
  zonesRef.current = zones;
  React.useEffect(() => { appRef.current?.setZones(zones); }, [zones]);
  /* Таб нуугдахад үерийн давхаргыг үндсэн газрын зургаас нууна */
  const activeRef = React.useRef(active);
  activeRef.current = active;
  React.useEffect(() => { appRef.current?.mapc?.setActive?.(active); }, [active]);

  React.useEffect(() => {
    const el = root.current;
    if (!el) return;
    let app: FloodApp | null = null;
    let gone = false;
    /* Хөдөлгүүр 3,300 мөр — табыг нээх үед л татагдана */
    /* Үндсэн газрын зураг бэлэн болмогц түүн дээр эхлүүлнэ (тусдаа газрын зураг үүсгэхгүй) */
    let stopWait = () => {};
    void Promise.all([import("@/lib/floodApp/app"), new Promise<unknown>((res) => { stopWait = onMainView((v) => { if (v) res(v); }); })]).then(([{ App }, view]) => {
      stopWait();
      if (gone) return;
      app = new App(el) as FloodApp;
      app.externalView = view;
      appRef.current = app;
      if (process.env.NODE_ENV !== "production") (window as unknown as { __flood?: unknown }).__flood = app;
      app.setZones(zonesRef.current);
      /* Хөгжүүлэлтэд шийдэгчийг CDP-ээр шалгах холбоос (WellsMap-ийн `__engine`-тэй нэг зарчим; бүтээлтэд орохгүй) */
      if (process.env.NODE_ENV !== "production") (el as unknown as { __floodApp?: FloodApp }).__floodApp = app;
      void app.start().then(() => app?.mapc?.setActive?.(activeRef.current));
    });
    const theme = new MutationObserver(() => app?.applyTheme());
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      gone = true;
      stopWait();
      theme.disconnect();
      app?.destroy();
      appRef.current = null;
    };
  }, []);

  return (
    <div style={{ height: "100%", minHeight: 0, overflow: "hidden" }} /* Бөөрөлжүүт: Tailwind байхгүй */>
      <div ref={root} className="flood-app">
        {MARKUP}
      </div>
    </div>
  );
}
