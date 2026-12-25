/** Comparing times as the DateTime scalar accepts them. */

/**
 * The scalar takes UTC with any number of decimals, so `09:00:00Z` and
 * `09:00:00.000Z` are the same moment but different texts. This brings them to
 * one form in which text order is time order.
 */
function sortable(time: string): string {
  const [seconds, decimals = ""] = time.slice(0, -1).split(".");
  return `${seconds}.${decimals.replace(/0+$/, "")}`;
}

/** Whether `time` is later than `other`. */
export function isAfter(time: string, other: string): boolean {
  return sortable(time) > sortable(other);
}
