/**
 * What people type, checked and brought to the one form in which it is stored.
 * The API and the browser app share it. Null means that it can't be right.
 */

const WALLET = /^0x[0-9a-f]{40}$/;

/** A wallet address in lower case. */
export function walletAddress(typed: string): string | null {
  const address = typed.trim().toLowerCase();
  return WALLET.test(address) ? address : null;
}

/** An IANA name, such as `Europe/Berlin`. */
export function timezoneName(typed: string): string | null {
  // An offset such as +02:00 is accepted as well, but knows no summer time.
  if (/^[+-]/.test(typed)) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: typed });
    return typed;
  } catch {
    return null;
  }
}

/** A language in its usual spelling, such as `de-DE`. */
export function languageTag(typed: string): string | null {
  try {
    return Intl.getCanonicalLocales(typed)[0] ?? null;
  } catch {
    return null;
  }
}
