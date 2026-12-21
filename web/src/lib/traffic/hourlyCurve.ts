export const STEPS_PER_HOUR = 12;

/** Цагийн дундаж M-ийг яг :30 дээр, интегралыг нь тухайн цагтаа хадгална.
 * Хоёр цагийн зааг дээрх налуу тэг тул жигд алхамтай куб хэсгүүдийн
 * интеграл нь трапецуудын нийлбэртэй тэнцэнэ. */
export function hourlyCurve(means: readonly number[], ceiling = Infinity): number[] {
  const half = STEPS_PER_HOUR / 2;
  const n = half - 1;
  const boundaries = means.map((right, h) => {
    const left = means[(h + 23) % 24];
    // Оргил цагийн дундаж 100% бол уг цагийн хоёр зааг ч 100% байна.
    const low = Math.max(0, (n + 1) * Math.max(left, right) - n * ceiling);
    const high = Math.min(ceiling, (n + 1) * Math.min(left, right));
    const prev = means[(h + 22) % 24], next = means[(h + 1) % 24];
    const a = left - prev, b = next - right;
    // Дараалан өсөх, буурах үед огцом өөрчлөлтийг хоёр цагт налуугаар нь хуваана.
    const fraction = a * b > 0 && a * (right - left) > 0 ? a / (a + b) : 0.5;
    return Math.min(high, Math.max(low, left + fraction * (right - left)));
  });
  const curve = means.flatMap((mean, h) => {
    const left = boundaries[h], right = boundaries[(h + 1) % 24];
    // :30 руу ойртох тусам засварыг шугаман багасгана. Хоёр талын
    // жингийн нийлбэр n тул заагуудын зөрүү бүтэн цагт яг цуцлагдана.
    const correction = (2 * mean - left - right) / (2 * n);
    const center = mean + correction;
    const before = mean - left, after = right - mean;
    const rise = before * after <= 0 ? 0 : Math.sign(before) *
      Math.min(Math.abs(before), Math.abs(after), center, ceiling - center);
    return Array.from({ length: STEPS_PER_HOUR }, (_, i) => {
      const t = (i - half) / half;
      return i === 0 ? left : mean + correction * Math.abs(t) + rise * t;
    });
  });
  curve.push(curve[0]);
  return curve;
}
