import { LANE_W_M, TURN_SMOOTH_M, offsetPose, poseAt, subKey, turnPose, type Car, type Network, type Pt } from "./engine";

type Pose = ReturnType<typeof poseAt>;
// Local EPSG:3857 coordinates relative to KTMS_CENTRE, heading CCW from east.
type Knot = [number, number, number];

/** Sample the offset curve once. Travel by lane distance, not by spline
 * parameter, so changes in curvature don't make the vehicle jump or reverse. */
function lane(points: Pose[], offset: number) {
  const samples = [offsetPose(points[0], offset)], distances = [0];
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i-1], b = points[i], chord = Math.hypot(b.x-a.x, b.y-a.y);
    const steps = Math.ceil(chord);
    for (let j = 1; j <= steps; j++) {
      const p = offsetPose(turnPose(a, b, j / steps, chord), offset);
      const last = samples[samples.length-1];
      length += Math.hypot(p.x-last.x, p.y-last.y);
      distances.push(length);
      samples.push(p);
    }
  }
  return (fraction: number) => {
    const s = length * Math.min(1, Math.max(0, fraction));
    let lo = 0, hi = distances.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (distances[mid] < s) lo = mid; else hi = mid;
    }
    const a = samples[lo], b = samples[hi], d = distances[hi] - distances[lo];
    return turnPose(a, b, (s - distances[lo]) / d, d);
  };
}

/** Fit the two simulated lanes to UBHub road markings. The routing graph
 * collapses both sides of the tunnel splitter into one vertex. Keep that
 * vertex for priority/queues and separate the paths by movement here. */
export function ktmsLanes(net: Network, [cx, cy]: Pt, link: (from: Pt, to: Pt) => number) {
  const paths = new Map<number, (c: Car) => Pose | undefined>();
  const half = LANE_W_M * net.unitsPerMeter / 2;
  const point = ([x,y,angle]: Knot): Pose => {
    const a = angle * Math.PI / 180;
    return { x: cx+x, y: cy+y, ux: Math.cos(a), uy: Math.sin(a) };
  };
  const id = (a: Pt, b: Pt) => link([cx+a[0], cy+a[1]], [cx+b[0], cy+b[1]]);
  function guide(from: Pt, to: Pt, knots: Knot[], options?: {
    enter?: boolean; leave?: boolean; branch?: Knot[]; takeBranch?: (c: Car) => boolean;
  }) {
    const k = id(from, to), index = k >> 1, edge = net.edges[index], dir = k & 1 ? -1 : 1;
    // Hand back to the ordinary junction curve before the next intersection.
    const margin = TURN_SMOOTH_M * net.unitsPerMeter;
    const start = options?.enter ? margin : 0;
    const end = edge.length - (options?.leave ? margin : 0);
    // Tie into the original two-way road on its straight section.
    function join(d: number) {
      const p = poseAt(edge, dir === 1 ? d : edge.length-d);
      return offsetPose({ ...p, ux: p.ux * dir, uy: p.uy * dir }, 2 * half);
    }
    function pair(line: Knot[]) {
      const points = line.map(point);
      if (options?.enter) points.unshift(join(start));
      if (options?.leave) points.push(join(end));
      return [lane(points, -half), lane(points, half)];
    }
    const main = pair(knots), branch = options?.branch && pair(options.branch);
    paths.set(subKey(index, dir), c => {
      const d = dir === 1 ? c.s : edge.length - c.s;
      if (d < start - 1e-6 || d > end + 1e-6) {
        // A vehicle with an active turn follows the engine's junction curve.
        // Otherwise smooth the short tail up to the end of the road as well.
        const entering = d < start;
        if (entering ? c.turn?.to === index : c.turn?.from === index) return;
        const a = entering ? 0 : end, b = entering ? start : edge.length;
        const off = c.ln ? half : -half;
        return turnPose(offsetPose(join(a), off), offsetPose(join(b), off), (d-a)/(b-a), b-a);
      }
      const lanes = branch && options?.takeBranch?.(c) ? branch : main;
      return lanes[c.ln ?? 0]((d - start) / (end - start));
    });
  }

  // Graph anchors. Link indices can change when the UBHub clip is regenerated.
  const west: Pt = [-447,244], east: Pt = [244,-115], south: Pt = [61,-291];
  const w: Pt = [-118,99], nw: Pt = [-52,22], sw: Pt = [-40,-3], s: Pt = [11,-62];
  const se: Pt = [39,-41], ne: Pt = [55,16], n: Pt = [-22,58];
  const e: Pt = [124,-33], fork: Pt = [152,-48], tunnel: Pt = [31,-122];
  const tunnelEdge = id(tunnel,s) >> 1;
  // Each adjoining curve shares its endpoint AND tangent with the next link.
  const wIn: Knot = [-124,94.8,-30], wOut: Knot = [-116,102.6,156];
  const north: Knot = [-12,55.9,162], westMerge: Knot = [-41.8,19.5,-69];
  const westFork: Knot = [-31,0,-56], bottom: Knot = [12,-40,4];
  const sIn: Knot = [26,-56,84], sOut: Knot = [-6,-60,-62];
  const tIn: Knot = [34,-122,102], tOut: Knot = [20,-122,-73];
  const eastFork: Knot = [32,-38,29], eastMerge: Knot = [49,23.4,146];
  const eIn: Knot = [126,-21,146], eOut: Knot = [121,-42,-34];
  const fIn: Knot = [154,-40,146], fOut: Knot = [150,-61.5,-34];

  // Дарь-Эх
  guide(west,w, [[-405,211,-21],[-274,162,-21],[-180,118,-24],wIn], { enter: true });
  guide(w,nw, [wIn,[-91,69.3,-42],[-61,38.9,-48],westMerge]);
  guide(n,w, [north,[-69,81.7,156],wOut]);
  guide(w,west, [wOut,[-179,131,156],[-270,171,158],[-403,221,159]], { leave: true });

  // Б.Дорж
  guide(east,fork, [[200,-77,146],fIn], { enter: true });
  guide(fork,e, [fIn,eIn]);
  guide(e,ne, [eIn,[86,5.9,146],eastMerge]);
  guide(se,e, [eastFork,[46,-35,18],[64,-29,29],[81,-24.8,0],[102,-30.3,-27],eOut]);
  guide(e,fork, [eOut,fOut]);
  guide(fork,east, [fOut,[195,-91,-34]], { leave: true });

  // Туннель
  guide(south,tunnel, [[45,-176,100],tIn], { enter: true });
  guide(tunnel,s, [tIn,[28,-82,100],sIn]);
  guide(s,tunnel, [sOut,[12,-99,-68],tOut]);
  guide(tunnel,south, [tOut,[33,-176,-79]], { leave: true });

  // Assumed cornering speeds (km/h) for the tighter one-way arcs.
  for (const [a, b, kmh] of [[n,nw,15], [se,ne,15], [s,se,16], [sw,s,20], [se,e,20]] as const) {
    net.edges[id(a,b) >> 1].bendSpeed = kmh / 3.6;
  }

  // Counterclockwise circulation. On either side of the painted splitter
  // the approach and exit diverge before the shared graph node.
  guide(ne,n, [eastMerge,[18,40.5,153],north]);
  guide(n,nw, [north,[-26,53,-146],[-40.7,37.5,-116],[-43,27,-91],westMerge]);
  guide(nw,sw, [westMerge,westFork]);
  guide(sw,s, [westFork,[-11,-30,-48],[0,-39,-15],bottom], {
    branch: [westFork,[-22,-30,-60],sOut],
    takeBranch: c => c.route?.get(c.e) === tunnelEdge,
  });
  guide(s,se, [bottom,[24,-39,12],eastFork], {
    branch: [sIn,[27.5,-44,68],eastFork],
    takeBranch: c => c.route?.get(tunnelEdge) === c.e,
  });
  guide(se,ne, [eastFork,[41,-24,59],[53,-7,56],[56,7,90],eastMerge]);
  return paths;
}
