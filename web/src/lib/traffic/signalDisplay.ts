import type { SignalLight } from "./sim";
import type { Pt, SignalPhase } from "./engine";

export const LAMP = { red: "#ff5555", yellow: "#ffca32", green: "#24e698" };
const order: SignalPhase[] = ["red", "yellow", "green"];

const focusListeners = new Set<(hub: Pt) => void>();
export function onSignalFocus(focus: (hub: Pt) => void) {
  focusListeners.add(focus);
  return () => { focusListeners.delete(focus); };
}
export const focusSignal = (hub: Pt) => focusListeners.forEach(f => f(hub));

// One main-road head per junction at city scale. The same group also
// drives the map legend and the 3D markers.
export function mainHeads(lights: SignalLight[]) {
  const heads = new Map<string, SignalLight>();
  for (const head of lights) {
    if (head.j && head.hub && head.code === 1 && !heads.has(head.j)) heads.set(head.j, head);
  }
  return heads;
}

function head(ctx: CanvasRenderingContext2D, x: number, y: number, light: SignalLight) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = "#101c2b";
  ctx.strokeStyle = "#ffffffee";
  ctx.lineWidth = 1;
  ctx.shadowColor = "#07132159"; ctx.shadowBlur = 4; ctx.shadowOffsetY = 1;
  ctx.beginPath();
  ctx.roundRect(-6, -13, 12, 26, 4.5);
  ctx.fill(); ctx.stroke();
  ctx.shadowOffsetY = 0;
  for (let i = 0; i < 3; i++) {
    const active = light.phase === order[i];
    ctx.fillStyle = active ? LAMP[light.phase] : "#374553";
    ctx.shadowColor = active ? LAMP[light.phase] : "transparent";
    ctx.beginPath();
    ctx.arc(0, (i - 1) * 7.7, active ? 3.45 : 2.55, 0, Math.PI * 2);
    ctx.fill();
  }
  if (light.leftPhase && light.leftPhase !== "red") {
    ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.roundRect(-17, 1, 11, 12, 3); ctx.fillStyle = "#101c2b"; ctx.fill();
    ctx.strokeStyle = LAMP[light.leftPhase]; ctx.lineWidth = 1.7;
    ctx.beginPath(); ctx.moveTo(-8.5, 7); ctx.lineTo(-14.3, 7);
    ctx.moveTo(-11.5, 4.3); ctx.lineTo(-14.3, 7); ctx.lineTo(-11.5, 9.7); ctx.stroke();
  }
  ctx.restore();
}

export function drawSignals(ctx: CanvasRenderingContext2D, lights: SignalLight[], resolution: number,
  project: (pt: Pt) => Pt) {
  if (!lights.length) return;
  ctx.save();
  ctx.lineCap = "round";
  if (resolution > 1.05) {
    for (const light of mainHeads(lights).values()) {
      const [x, y] = project(light.hub!);
      ctx.strokeStyle = "#243445"; ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 12); ctx.stroke();
      head(ctx, x, y - 22, light);
    }
  } else {
    for (const light of lights) {
      const [ax, ay] = project(light.pts[0]), [bx, by] = project(light.pts[1]);
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 1) continue;
      const nx = (bx - ax) / length, ny = (by - ay) / length;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by);
      ctx.lineWidth = Math.min(5, Math.max(2.7, .7 / resolution));
      ctx.strokeStyle = "#243445d6"; ctx.stroke();
      ctx.lineWidth -= 1.4;
      ctx.strokeStyle = LAMP[light.phase]; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx + nx * 17, by + ny * 17);
      ctx.lineWidth = 1.5; ctx.strokeStyle = "#243445"; ctx.stroke();
      head(ctx, bx + nx * 17, by + ny * 17, light);
    }
  }
  ctx.restore();
}

export function signalIcon(phase: SignalPhase) {
  const bulbs = order.map((key, i) =>
    `<circle cx="8" cy="${6 + i * 8}" r="3.3" fill="${key === phase ? LAMP[key] : "#374553"}"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="38"><path d="M8 24V38" stroke="#243445" stroke-width="2"/><rect x="1.5" y=".5" width="13" height="27" rx="4.5" fill="#101c2b" stroke="white"/>${bulbs}</svg>`;
  return "data:image/svg+xml;base64," + btoa(svg);
}
