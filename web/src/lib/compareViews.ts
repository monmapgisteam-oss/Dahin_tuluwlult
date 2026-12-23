import type MapView from "@arcgis/core/views/MapView";
import type { watch } from "@arcgis/core/core/reactiveUtils";

// Сэлбэ · suit/viewSync. Хоёр зурагт ижил масштаб барихын тулд хүрээний
// оронд төв, масштаб, эргэлтийг хамтад нь дамжуулна.
function pose(view: MapView) {
  if (view.destroyed || !view.ready || !view.center) return null;
  const { center: { x, y }, rotation, scale } = view;
  return scale > 0 && [x, y, scale, rotation].every(Number.isFinite) ? { x, y, scale, rotation } : null;
}

export function syncViews(first: MapView, second: MapView, observe: typeof watch) {
  let copying = false;
  function copy(source: MapView, target: MapView) {
    if (copying) return;
    const a = pose(source), b = pose(target);
    if (!a || !b || (Math.abs(a.x - b.x) < 1e-7 && Math.abs(a.y - b.y) < 1e-7 &&
        Math.abs(a.scale - b.scale) < a.scale * 1e-9 && a.rotation === b.rotation)) return;
    copying = true;
    try {
      target.animation?.stop();
      target.viewpoint = source.viewpoint.clone();
    } finally {
      copying = false;
    }
  }
  // Home, goTo, хулганын инерц зэргийг ч дагуулна. Синхрон watch нь
  // өөрийн оноосон байрлалыг буцаан дамжуулахгүй.
  copy(first, second);
  const link = (a: MapView, b: MapView) => observe(() => pose(a), () => copy(a, b), { sync: true });
  const forward = link(first, second), reverse = link(second, first);
  return () => { forward.remove(); reverse.remove(); };
}
