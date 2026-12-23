const GRAMS_PER_UNIT = { g: 1, kg: 1000 };

/** A weight in grams. */
export function toGrams(amount, unit) {
  const factor = GRAMS_PER_UNIT[unit];
  if (factor === undefined) throw new Error(`Unknown unit: ${unit}`);
  return amount * factor;
}
