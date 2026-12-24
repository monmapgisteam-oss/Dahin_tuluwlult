import params from "@/config/params.json";
import type { Pt, SignalDef, SignalLine } from "./engine";
import type { NetFile } from "./sim";

type Site = {
  name: string;
  osm: number[];
  pt: Pt;
  // EPSG:3857 point on the incoming carriageway, 1 = main, 2 = cross street.
  arms: [number, number, 1 | 2][];
  offsetS: number;
  timing?: SignalDef["timing"];
};

// © OpenStreetMap contributors, ODbL. Overpass 2026-12-24
// node[highway=traffic_signals](47.92142,106.93115,47.93622,106.96935);
// Group the four divided-road nodes at Ikh Toiruu / Zaluuchuud.
// Hubs and approximate stop positions are fitted to UBHub Road_all_VT,
// not measurements of individual poles. Coordination offsets are model inputs.
// Monel timing: 2022 survey, Table 36, p.64
// https://sudalgaa.gov.mn/download/gol-koridor-daguukh-achaalal-ikhtey-uulzvaruudyn-bayrlalyg-todorkhoylokh-9iv#page=64
// Sansar East cycle durations: JICA, p.1558
// https://openjicareport.jica.go.jp/pdf/1000053100_07.pdf#page=129
export const SIGNAL_SITES: Site[] = [
  {
    name: "Их тойруу · Дарь-Эх", osm: [1712421366], pt: [11903998, 6095041], offsetS: 13,
    arms: [[11903949, 6095056, 1], [11904034, 6095027, 1], [11903969, 6095087, 2], [11904024, 6094993, 2]],
  },
  {
    name: "Сансарын туннель · Баруун", osm: [6030025292], pt: [11903921, 6094146], offsetS: 31,
    arms: [[11903899, 6094143, 1], [11903949, 6094152, 1], [11903924, 6094171, 2], [11903925, 6094122, 2]],
  },
  {
    name: "Сансарын туннель · Зүүн", osm: [200778875, 1054352853, 2351898127, 2351898128], pt: [11904712, 6094244], offsetS: 60, timing: "sansar",
    arms: [[11904714, 6094269, 1], [11904722, 6094221, 1], [11904671, 6094239, 2]],
  },
  {
    name: "Б.Дорж · Сансар", osm: [2371479928], pt: [11905052, 6094506], offsetS: 79,
    arms: [[11905034, 6094517, 1], [11905068, 6094493, 1], [11905062, 6094523, 2]],
  },
  {
    name: "Б.Дорж · Хилчид", osm: [382804674], pt: [11905687, 6094147], offsetS: 44,
    arms: [[11905662, 6094155, 1], [11905712, 6094144, 1], [11905685, 6094123, 2], [11905691, 6094171, 2]],
  },
  {
    name: "Б.Дорж · Г.Лувсанцэвээн", osm: [382804670], pt: [11906876, 6094147], offsetS: 17,
    arms: [[11906852, 6094151, 1], [11906908, 6094157, 1], [11906874, 6094123, 2]],
  },
  {
    name: "Монелийн уулзвар", osm: [2293195537], pt: [11907432, 6094217], offsetS: 48, timing: "monel",
    arms: [[11907387, 6094208, 1], [11907463, 6094216, 1], [11907425, 6094242, 2], [11907438, 6094194, 2]],
  },
];

// Resolve by geometry, not by array index. The order of the centre lines
// can change when analysis/ubhub_traffic.py regenerates the current network.
function approach(file: NetFile, hub: Pt, [x, y, code]: Site["arms"][number]) {
  let best = 3 * file.upm, line: SignalLine | undefined;
  for (let src = 0; src < file.edges.length; src++) {
    const e = file.edges[src];
    for (let i = 1; i < e.p.length; i++) {
      const [ax, ay] = e.p[i - 1], [bx, by] = e.p[i];
      const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
      if (len < .05) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (len * len)));
      const px = ax + dx * t, py = ay + dy * t;
      const dist = Math.hypot(px - x, py - y);
      if (dist >= best) continue;
      const dir = (hub[0] - px) * dx + (hub[1] - py) * dy > 0 ? 1 : -1;
      if (dir === -1 && e.oneway) continue;
      const lanes = e.oneway ? 2 : params.traffic.cls[e.c].lanes;
      const width = lanes * (e.laneWidthM ?? 3.5) * file.upm;
      const shift = e.oneway ? -width / 2 : 0;
      const right = (d: number): Pt => [px + dir * dy * d / len, py - dir * dx * d / len];
      best = dist;
      line = { src, dir, code, pts: [right(shift), right(shift + width)] };
    }
  }
  return line;
}

export function currentSignals(file: NetFile): SignalDef[] {
  if (file.name !== "now-ubhub") return [];
  return SIGNAL_SITES.flatMap(({ pt, name, offsetS, timing, arms }) => {
    const lines = arms.map(arm => approach(file, pt, arm)).filter((l): l is SignalLine => !!l);
    return lines.length === arms.length ? [{ name, pt, lines, offsetS, timing }] : [];
  });
}
