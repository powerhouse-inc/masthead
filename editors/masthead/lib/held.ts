/** Keeps rows of a list that somebody is in the middle of. */

interface Row {
  key: string;
}

/** By key: the row as it was when somebody opened it, and its place. */
export type Held<T extends Row> = ReadonlyMap<
  string,
  { row: T; place: number }
>;

export function holding<T extends Row>(
  held: Held<T>,
  rows: readonly T[],
  key: string,
): Held<T> {
  const place = rows.findIndex((row) => row.key === key);
  if (place === -1) return held;
  return new Map(held).set(key, { row: rows[place], place });
}

export function letGo<T extends Row>(held: Held<T>, key: string): Held<T> {
  if (!held.has(key)) return held;
  const rest = new Map(held);
  rest.delete(key);
  return rest;
}

/** The list, with the open rows that have left it back in their places. */
export function rowsOf<T extends Row>(
  rows: readonly T[],
  held: Held<T>,
): { row: T; isGone: boolean }[] {
  const shown = rows.map((row) => ({ row, isGone: false }));
  for (const [key, { row, place }] of held) {
    if (rows.some((one) => one.key === key)) continue;
    shown.splice(place, 0, { row, isGone: true });
  }
  return shown;
}
