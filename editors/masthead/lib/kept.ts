/** What a browser keeps for a person, on this device only. */

export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** What is kept there, or null if it isn't what `isIt` knows. */
export function readKept<T>(
  store: () => Store,
  key: string,
  isIt: (value: unknown) => value is T,
): T | null {
  try {
    const value: unknown = JSON.parse(store().getItem(key) ?? "null");
    return isIt(value) ? value : null;
  } catch {
    return null;
  }
}

/** Null forgets it. A browser that keeps nothing is no reason to stop. */
export function keep(store: () => Store, key: string, value: unknown) {
  try {
    if (value === null) store().removeItem(key);
    else store().setItem(key, JSON.stringify(value));
  } catch {
    // It is full, or switched off. Then it lasts as long as the page does.
  }
}

/** Until the tab is closed, also over a reload. */
export const forTheTab = () => sessionStorage;
/** Until somebody clears it. */
export const forGood = () => localStorage;
