export const nf = (v: number | null | undefined, d = 0) =>
  v == null || !Number.isFinite(v) ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
/** Мөнгө: сая / тэрбум төгрөг */
export const mnt = (v: number) => {
  const a = Math.abs(v);
  if (a >= 1e12) return `${nf(v / 1e12, 2)} их наяд ₮`;
  if (a >= 1e9) return `${nf(v / 1e9, 1)} тэрбум ₮`;
  return `${nf(v / 1e6, 0)} сая ₮`;
};
export const usdM = (v: number) => `${v < 0 ? "−" : ""}$${nf(Math.abs(v) / 1e6, 1)} сая`;
export const pct = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : `${nf(v, d)}%`);
