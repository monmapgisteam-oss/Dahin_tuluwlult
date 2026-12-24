import type { Dw } from "../store";
import { BASE_YEAR } from "./soilStore";

type Hint = [id: number, buildingYear: number | null, decisionYear: number | null];
export type HistoryData = { version: 1; base: number; rows: Hint[]; other: Hint[] };
type Home = Pick<Dw, "kind" | "lat" | "lon" | "blk">;
export type History = ReturnType<typeof buildHistory>;

/** Recorded years describe buildings and land decisions, not the dates pits opened.
 * Reconstruct the current stock only. Do not use evidence from inferred neighbours. */
export function buildHistory(dw: readonly Home[], data: HistoryData) {
  if (data?.version !== 1 || data.base !== BASE_YEAR || data.rows.length !== dw.length)
    throw Error("Mismatched dwelling history");
  const year = (v: unknown) => v == null || (Number.isInteger(v) && Number(v) >= 1900 && Number(v) <= BASE_YEAR);
  function validate([id, built, decision]: Hint) {
    if (!Number.isInteger(id) || id < 1 || !year(built) || !year(decision)) throw Error("Invalid history row");
  }
  data.rows.forEach(validate);
  data.other.forEach(validate);

  const counts = { built: 0, parcel: 0, inferred: 0 };
  const dated = data.rows.map(([, b, p]) => b ?? p);
  const starts = dw.map((w, i) => {
    const hint = dated[i];
    if (hint != null) {
      if (data.rows[i][1] != null) counts.built++;
      else counts.parcel++;
      return hint;
    }
    counts.inferred++;
    const cos = Math.cos(w.lat * Math.PI / 180);
    const neighbors: { year: number; otherBlock: boolean; distance: number }[] = [];
    dw.forEach((d, j) => {
      const y = dated[j];
      if (d.kind !== w.kind || y == null) return;
      neighbors.push({ year: y, otherBlock: d.blk !== w.blk,
        distance: ((d.lon - w.lon) * cos) ** 2 + (d.lat - w.lat) ** 2 });
    });
    // Prefer same-block observations, then the closest of the same type.
    const years = neighbors.sort((a, b) => Number(a.otherBlock) - Number(b.otherBlock) || a.distance - b.distance)
      .slice(0, 5).map(n => n.year).sort((a, b) => a - b);
    return years[Math.floor(years.length / 2)] ?? BASE_YEAR;
  });

  function hidden(year: number) {
    const gers: number[] = [], buildings: number[] = [];
    data.rows.forEach(([id], i) => {
      if (starts[i] > year) (dw[i].kind === "ger" ? gers : buildings).push(id);
    });
    // Buildings without residents are context only. No invented construction date.
    for (const [id, built, decision] of data.other)
      if ((built ?? decision ?? BASE_YEAR) > year) buildings.push(id);
    return { year, gers, buildings };
  }
  return { starts, counts, hidden };
}
