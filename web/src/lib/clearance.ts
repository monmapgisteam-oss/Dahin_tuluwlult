import { relocQty, type Unit } from "./model";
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
