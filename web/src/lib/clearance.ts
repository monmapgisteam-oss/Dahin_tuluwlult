import { relocQty, type Unit } from "./model";
import { withRelocation, type Asset } from "./screening";

/** Reconcile cost and inspection views using the same phase, units and asset set. */
export function clearanceQty(scope: Unit[], assets: Asset[], maxPhase: number) {
  const ids = new Set(assets.filter(a=>a.c2!==2).map(a=>a.blk));
  const units = scope.filter(u=>ids.has(u.blk) && u.phase<=maxPhase).map(u=>({...u,redev:true}));
  return relocQty(withRelocation(units,assets),maxPhase);
}
