import { relocQty, type Reloc, type Unit } from "./model";
import { isGone, planHa, type Site } from "./planLand";
import { STATES, withRelocation, type Asset } from "./screening";
import areas from "@/config/cleared.json";

// Project boundary and both alternatives come from the same polygons as the map.
export const CLEARANCE = {
  ...areas,
  added: areas.B - areas.A,
  baseColor: "#14b8a6",
  reviewColor: STATES[1].c,
};

/** Reconcile cost and inspection views using the same phase, units and asset set. */
export function clearanceQty(scope: Unit[], assets: Asset[], maxPhase: number) {
  const ids = new Set(assets.filter(a=>a.c2!==2).map(a=>a.blk));
  const units = scope.filter(u=>ids.has(u.blk) && u.phase<=maxPhase).map(u=>({...u,redev:true}));
  return relocQty(withRelocation(units,assets),maxPhase);
}

/** Хувилбарын нүүлгэлт: төлөвлөх газарт байгаа чөлөөлөх гэр, 1–2 давхар сууц, туслах барилга, тэдгээрийн нэгж талбар (planLand.json → sites.<талбай>.gone). */
export function planReloc(site: Site, scope: Unit[], assets: Asset[]): Reloc {
  const gone = assets.filter(a => isGone(site, a.k, a.id));
  const ids = new Set(gone.map(a => a.blk));
  const units = scope.filter(u => ids.has(u.blk)).map(u => ({ ...u, redev: true, phase: 0 }));
  const q = relocQty(withRelocation(units, gone, () => false), 0);
  q.ha = scope.reduce((ha, u) => ha + planHa(site, u.blk), 0);
  return q;
}
