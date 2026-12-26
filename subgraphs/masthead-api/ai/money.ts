/** Amounts in whole micro-dollars, because sums of floats drift. */

const MICROS = 1_000_000;

/**
 * Rounded up, so that nothing ever counts for less than it cost. The noise in
 * the last digits of a float is taken off first: 0.1 dollars are 100,000.
 */
export const toMicros = (usd: number): number =>
  Math.ceil(Number((usd * MICROS).toFixed(3)));

export const fromMicros = (micros: number): number => micros / MICROS;

export const isAmount = (usd: unknown): usd is number =>
  typeof usd === "number" && Number.isFinite(usd) && usd >= 0;

/** Whether a price that somebody accepted covers the highest one. */
export const covers = (acceptedUsd: number, maxUsd: number): boolean =>
  isAmount(acceptedUsd) && toMicros(acceptedUsd) >= toMicros(maxUsd);

/** For people, rounded up to the cent, as in `$0.51`. */
export const formatUsd = (usd: number): string =>
  `$${(Math.ceil(toMicros(usd) / 10_000) / 100).toFixed(2)}`;
