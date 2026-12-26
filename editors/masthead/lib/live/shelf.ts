/**
 * What is kept on the device, behind one small interface. Any call can fail,
 * where a browser keeps nothing or is full. Whoever uses it does without then.
 */
export interface Shelf {
  get(key: string): Promise<unknown>;
  /** All of them, or none. */
  set(entries: Readonly<Record<string, unknown>>): Promise<void>;
  delete(keys: readonly string[]): Promise<void>;
  keys(): Promise<string[]>;
}

const STORE = "kept";

const done = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("It failed"));
  });

/** In the browser's IndexedDB. */
export function indexedShelf(name = "masthead"): Shelf {
  let opened: Promise<IDBDatabase> | undefined;
  function open(): Promise<IDBDatabase> {
    opened ??= (async () => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      const database = await done(request);
      const forget = () => (opened = undefined);
      database.onclose = forget;
      // Another tab wants to change or delete it.
      database.onversionchange = () => {
        database.close();
        forget();
      };
      return database;
    })();
    // The next one tries again.
    opened.catch(() => (opened = undefined));
    return opened;
  }
  async function within<T>(
    mode: IDBTransactionMode,
    task: (store: IDBObjectStore) => IDBRequest<T> | undefined,
  ): Promise<T | undefined> {
    const transaction = (await open()).transaction(STORE, mode);
    const over = new Promise<void>((resolve, reject) => {
      const fail = () =>
        reject(transaction.error ?? new Error("It wasn't kept"));
      transaction.oncomplete = () => resolve();
      transaction.onabort = fail;
      transaction.onerror = fail;
    });
    const request = task(transaction.objectStore(STORE));
    await over;
    return request?.result;
  }

  return {
    get: (key) => within("readonly", (store) => store.get(key)),
    async set(entries) {
      await within("readwrite", (store) => {
        for (const [key, value] of Object.entries(entries)) {
          store.put(value, key);
        }
        return undefined;
      });
    },
    async delete(keys) {
      await within("readwrite", (store) => {
        for (const key of keys) store.delete(key);
        return undefined;
      });
    },
    keys: async () =>
      ((await within("readonly", (store) => store.getAllKeys())) ?? []).map(
        String,
      ),
  };
}

/** The same in memory, for tests. */
export function memoryShelf(): Shelf & {
  readonly entries: Map<string, unknown>;
} {
  const entries = new Map<string, unknown>();
  return {
    entries,
    get: (key) => Promise.resolve(structuredClone(entries.get(key))),
    set(next) {
      for (const [key, value] of Object.entries(next)) {
        entries.set(key, structuredClone(value));
      }
      return Promise.resolve();
    },
    delete(keys) {
      for (const key of keys) entries.delete(key);
      return Promise.resolve();
    },
    keys: () => Promise.resolve([...entries.keys()]),
  };
}
