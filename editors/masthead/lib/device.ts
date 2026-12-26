/**
 * What this browser keeps. Where storage is switched off, already naming it
 * throws. Then it is empty here, and only keeping something fails, which each
 * place that keeps something has to handle anyway: it may be full, too.
 */
function safe(find: () => Storage): Storage {
  const read = <T>(of: (storage: Storage) => T, or: T): T => {
    try {
      return of(find());
    } catch {
      return or;
    }
  };
  return {
    get length() {
      return read((storage) => storage.length, 0);
    },
    key: (index) => read((storage) => storage.key(index), null),
    getItem: (key) => read((storage) => storage.getItem(key), null),
    removeItem: (key) => read((storage) => storage.removeItem(key), undefined),
    clear: () => read((storage) => storage.clear(), undefined),
    setItem: (key, value) => find().setItem(key, value),
  };
}

/** Until somebody clears it. */
export const onDevice = safe(() => localStorage);
/** Until the tab is closed, also over a reload. */
export const forTheTab = safe(() => sessionStorage);

/** What is kept there, or null if it isn't what `isIt` knows. */
export function readKept<T>(
  storage: Pick<Storage, "getItem">,
  key: string,
  isIt: (value: unknown) => value is T,
): T | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "null");
    return isIt(value) ? value : null;
  } catch {
    return null;
  }
}

/** Null forgets it. False if it is full, or keeps nothing. */
export function keepIn(
  storage: Pick<Storage, "setItem" | "removeItem">,
  key: string,
  value: unknown,
): boolean {
  try {
    if (value === null) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
