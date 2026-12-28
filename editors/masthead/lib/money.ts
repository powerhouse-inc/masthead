/** US dollars, since that is what OpenRouter counts in. */

export function usd(amount: number): string {
  if (amount === 0) return "$0";
  if (amount < 0.001) return "less than $0.001";
  const digits = amount < 0.1 ? 3 : 2;
  return `$${amount.toFixed(digits)}`;
}

/** The most that something can cost: rounded up, never less than it is. */
export const atMost = (amount: number): string =>
  // A hair less, for what a computer makes of 0.24 times 100.
  `$${(Math.ceil(amount * 100 - 1e-9) / 100).toFixed(2)}`;

/** What somebody typed as an amount, or null if it is none. */
export function budgetIn(typed: string): number | null {
  const text = typed
    .trim()
    .replace(/^\$\s*/, "")
    .replace(",", ".");
  return /^\d{1,6}(\.\d{1,4})?$/.test(text) ? Number(text) : null;
}
