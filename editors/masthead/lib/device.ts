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
