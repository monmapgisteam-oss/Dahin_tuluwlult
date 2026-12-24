import { LANES } from "./agentLayers";

type Pt = [number, number];
type Line = { key: string; path: Pt[] };
type Edge = { keys: Set<string>; normal: Pt; next: Set<Edge>; visited: boolean };
const id = (p: Pt) => p.slice(0, 2).map(x => x.toFixed(6)).join(",");
const order = [...LANES, "water_house", "heat_house", "street_class", "sidewalk_new", "stair", "enclosure"];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];

/** Зөвхөн ижил хоёр оройтой хэсгүүдийг дэлгэц дээр зэрэгцүүлнэ.
 * Ганц шугамын байрлал, эх өгөгдөл, салааны үзүүрүүд хэвээр үлдэнэ. */
export function separateLines(lines: Line[], metersPerPixel: number): Pt[][] {
  const edges = new Map<string, Edge>();
  const rows = lines.map(({ key, path }) => {
    const parts: (Edge | null)[] = [];
    const ids = path.map(id);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (ids[i - 1] === ids[i] || !order.includes(key)) { parts.push(null); continue; }
      const token = [ids[i - 1], ids[i]].sort().join("|");
      let edge = edges.get(token);
      if (!edge) {
        const x = (b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180), y = b[1] - a[1];
        const len = Math.hypot(x, y) * (x + .3 * y < 0 ? -1 : 1);
        edge = { keys: new Set(), normal: [y / len, -x / len], next: new Set(), visited: false };
        edges.set(token, edge);
      }
      edge.keys.add(key);
      const prev = parts.at(-1);
      if (prev && prev !== edge) { prev.next.add(edge); edge.next.add(prev); }
      parts.push(edge);
    }
    return parts;
  });

  // Эргэлт дээр сүлжээнүүд байраа солихоос сэргийлж нормалын чигийг жигдрүүлнэ.
  for (const start of edges.values()) {
    if (start.visited || start.keys.size < 2) continue;
    const stack = [start];
    start.visited = true;
    while (stack.length) {
      const edge = stack.pop()!;
      for (const n of edge.next) {
        if (n.visited || n.keys.size < 2) continue;
        if (dot(edge.normal, n.normal) < 0) n.normal = [-n.normal[0], -n.normal[1]];
        n.visited = true;
        stack.push(n);
      }
    }
  }

  return lines.map(({ key, path }, j) => {
    const offsets = rows[j].map(e => {
      if (!e || e.keys.size < 2) return null;
      const keys = order.filter(k => e.keys.has(k));
      const gap = Math.min(8, metersPerPixel * (keys.length > 4 ? 3.35 : 4.1));
      const side = (keys.indexOf(key) - (keys.length - 1) / 2) * gap;
      return [side * e.normal[0], side * e.normal[1]] as Pt;
    });
    if (!offsets.some(Boolean)) return path;
    const result: Pt[] = [];
    const move = (p: Pt, offset: Pt): Pt => [
      p[0] + offset[0] / (111320 * Math.cos(p[1] * Math.PI / 180)), p[1] + offset[1] / 110540,
    ];
    path.forEach((p, i) => {
      const u = offsets[i - 1], v = offsets[i];
      if (u && v) {
        result.push(move(p, [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2]));
      } else {
        // Хамтарсан зурвасын эхлэл, төгсгөлийг үндсэн шугамтай богино ташуугаар холбоно.
        const near = (q: Pt, d: Pt) => {
          const t = Math.min(.28, Math.hypot(...d) / Math.max(.01, Math.hypot((q[0] - p[0]) * 74600, (q[1] - p[1]) * 110540)));
          return move([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])], d);
        };
        if (u && (u[0] || u[1])) result.push(near(path[i - 1], u));
        result.push(p);
        if (v && (v[0] || v[1])) result.push(near(path[i + 1], v));
      }
    });
    return result;
  });
}
