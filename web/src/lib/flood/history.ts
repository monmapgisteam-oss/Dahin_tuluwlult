import { floodLayer, runFlood, type RainPreset, type SuitData } from "../suit";

// Бөөрөлжүүт · lib/twin/flood.ts. Богино хугацааны оргилуудыг 10 минутын
// агшнуудаас сэргээхгүй, шийдэгчийн бүх алхмаар бүртгэсэн дөрвөн сувгийг уншина.
export type FloodHistory = {
  frames: { minute: number; depth: Float32Array }[];
  depth: Float32Array;
  speed: Float32Array;
  arrival: Float32Array; // minutes to h > 0.1 m, negative if never reached
  hazard: Float32Array;
};

const INTERVAL = 10;
function playback(history: FloodHistory) {
  // Snapshots are R32F, the all-step peak is RGBA16F. Reconcile only one-centimetre
  // quantization differences in playback; keep the original files and peak unchanged.
  for (const { depth } of history.frames) for (let i = 0; i < depth.length; i++) {
    const peak = history.depth[i];
    if (depth[i] > peak + .01001) throw new Error("Үерийн агшин оргил гүнээс хэтэрсэн.");
    if (depth[i] > peak) depth[i] = peak;
  }
  return history;
}

function minutes(p: RainPreset) {
  const end = p.d + 60;
  return Array.from({ length: Math.ceil(end / INTERVAL) + 1 }, (_, k) => Math.min(k * INTERVAL, end));
}

async function simulate(p: RainPreset, s: SuitData, progress?: (share: number) => void): Promise<FloodHistory> {
  const times = minutes(p), frames: FloodHistory["frames"] = [];
  let peaks: Pick<FloodHistory, "speed" | "arrival" | "hazard"> | undefined;
  const { depth } = await runFlood(p, s, progress, {
    step(sv) {
      const minute = times[frames.length];
      // First complete solver step at the requested minute. Keep adaptive dt identical to the suitability run.
      if (minute != null && sv.t >= minute * 60 - 1e-3) frames.push({ minute, depth: floodLayer(sv, s.m, "h", 0) });
    },
    finish(sv) {
      peaks = {
        speed: floodLayer(sv, s.m, "max", 1),
        arrival: floodLayer(sv, s.m, "max", 2),
        hazard: floodLayer(sv, s.m, "max", 3),
      };
    },
  });
  if (!peaks || frames.length !== times.length || !depth.some(v => v > 0)) throw new Error("Үерийн тооцоо дутуу байна.");
  return { frames, depth, ...peaks };
}

// Bind the snapshots to this particular local terrain, building cover, rain curve, crop and solver revision.
let inputs: Promise<number> | undefined;
function terrainKey() {
  return inputs ??= (async () => {
    const { loadFloodData } = await import("./data.js");
    const d = await loadFloodData();
    let hash = 2166136261;
    for (const bytes of [new TextEncoder().encode(JSON.stringify(d.meta)), new Uint8Array(d.dem.buffer), d.bld, d.lc, d.riv, d.wf]) {
      if (bytes) for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 16777619);
    }
    return hash;
  })().catch(e => { inputs = undefined; throw e; });
}
async function signature(p: RainPreset, s: SuitData) {
  const key = new TextEncoder().encode(JSON.stringify(["ibah-1", INTERVAL, p, s.m, await terrainKey()]));
  // Pad to a multiple of two before the UInt16 rasters.
  const header = new Uint8Array(key.length + (key.length % 2));
  header.set(key);
  return header;
}

// Raster order: peak depth (cm), speed (mm/s), arrival (0.01 min, 65535 dry),
// peak hazard (0.001), then one depth raster (cm) per snapshot, north first.
function unpack(bytes: Uint8Array, header: Uint8Array, p: RainPreset, s: SuitData): FloodHistory | null {
  const size = s.m.nx * s.m.ny, times = minutes(p);
  if (bytes.length !== header.length + (4 + times.length) * size * 2 || !header.every((v, i) => bytes[i] === v)) return null;
  const values = new Uint16Array(bytes.buffer, bytes.byteOffset + header.length);
  const read = (band: number, scale: number) => Float32Array.from(values.subarray(band * size, (band + 1) * size),
    v => band === 2 && v === 65535 ? -1 : v / scale);
  return {
    depth: read(0, 100), speed: read(1, 1000), arrival: read(2, 100), hazard: read(3, 1000),
    frames: times.map((minute, i) => ({ minute, depth: read(i + 4, 100) })),
  };
}

async function cached(p: RainPreset, s: SuitData) {
  const response = await fetch(`/suit/history_T${p.T}.bin.gz`);
  if (!response.ok) return null;
  const binary = new Uint8Array(await response.arrayBuffer());
  const bytes = binary[0] === 31 && binary[1] === 139
    ? new Uint8Array(await new Response(new Blob([binary]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer())
    : binary;
  return unpack(bytes, await signature(p, s), p, s);
}

const cache = new Map<string, Promise<FloodHistory>>();
export function loadFloodHistory(p: RainPreset, s: SuitData, onProgress?: (share: number) => void): Promise<FloodHistory> {
  const key = JSON.stringify([p, s.m]);
  const prior = cache.get(key);
  if (prior) return prior;
  const pending = cached(p, s).catch(() => null).then(h => h ?? simulate(p, s, onProgress)).then(playback);
  cache.set(key, pending);
  pending.catch(() => cache.delete(key));
  return pending;
}

/** Development only. See scripts/bake-history.mjs. */
export async function bakeHistory(p: RainPreset, s: SuitData, onProgress: (share: number) => void) {
  const h = await simulate(p, s, onProgress);
  const header = await signature(p, s);
  const size = h.depth.length;
  const binary = new Uint8Array(header.length + (4 + h.frames.length) * size * 2);
  binary.set(header);
  const out = new Uint16Array(binary.buffer, header.length);
  [h.depth, h.speed, h.arrival, h.hazard, ...h.frames.map(frame => frame.depth)].forEach((band, i) => {
    for (let k = 0; k < size; k++) {
      const v = band[k];
      const n = i === 2 ? (v < 0 ? 65535 : Math.round(v * 100))
        : Math.floor(v * (i === 1 || i === 3 ? 1000 : 100) + 1e-4);
      if (!Number.isFinite(n) || n < 0 || n > 65535) throw new Error(`Invalid flood sample ${i}:${k}`);
      out[i * size + k] = n;
    }
  });
  const blob = new Blob([binary]).stream().pipeThrough(new CompressionStream("gzip"));
  const compressed = new Uint8Array(await new Response(blob).arrayBuffer());
  let bin = "";
  for (let i = 0; i < compressed.length; i += 0x8000) bin += String.fromCharCode(...compressed.subarray(i, i + 0x8000));
  return { header: header.length, size, frames: h.frames.length, b64: btoa(bin) };
}
