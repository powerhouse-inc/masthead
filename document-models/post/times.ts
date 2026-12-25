/** Comparing times as the DateTime scalar accepts them. */

/**
 * The scalar takes UTC with or without seconds, and with any number of
 * decimals: `09:00Z`, `09:00:00Z` and `09:00:00.000Z` are the same moment.
 * This brings them to one form in which text order is time order.
 */
function sortable(time: string): string {
  const [clock, decimals = ""] = time.slice(0, -1).split(".") as [
    string,
    string?,
  ];
  return `${clock.padEnd(19, ":00")}.${decimals.replace(/0+$/, "")}`;
}

/** Whether `time` is later than `other`. */
export function isAfter(time: string, other: string): boolean {
  return sortable(time) > sortable(other);
}
