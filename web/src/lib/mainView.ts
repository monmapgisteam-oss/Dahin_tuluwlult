// Үндсэн газрын зургийн 2D MapView-г бусад модульд (үерийн симуляци) хуваалцах энгийн бүртгэл.
type View = unknown;
let current: View | null = null;
const subs = new Set<(v: View | null) => void>();
export function setMainView(v: View | null) { current = v; subs.forEach((f) => f(v)); }
export function getMainView() { return current; }
/** Харагдац бэлэн болмогц дуудна (аль хэдийн бэлэн бол шууд). Буцаасан функц нь бүртгэлийг цуцална. */
export function onMainView(f: (v: View | null) => void) { subs.add(f); if (current) f(current); return () => { subs.delete(f); }; }
