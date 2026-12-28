/**
 * Asks the server for what isn't in the snapshot, once for all who show it. The
 * last answer stays until the next one is there, and says what it was about.
 */
import type { Answering } from "./newsroom.js";

export interface Asked<T> {
  /** What the value is about, such as a revision. */
  of: string | null;
  value: T | null;
  /** Why the last question brought nothing, or null. */
  why: string | null;
}

interface Entry<T> extends Asked<T> {
  asking: string | null;
  at: number;
}

const NOTHING = { of: null, value: null, why: null };

export function createAsker<T>(
  ask: (id: string) => Answering<T>,
  now: () => number = () => performance.now(),
) {
  const entries = new Map<string, Entry<T>>();
  const watchers = new Set<() => void>();

  return {
    get: (id: string): Asked<T> => entries.get(id) ?? NOTHING,

    subscribe: (watcher: () => void) => {
      watchers.add(watcher);
      return () => void watchers.delete(watcher);
    },

    /**
     * Asks, unless there is an answer about the same thing that is younger than
     * `maxAge`, or somebody has just asked. An answer that comes after a newer
     * question counts for nobody.
     */
    want(id: string, of: string, maxAge = Infinity) {
      const before = entries.get(id);
      if (before?.asking === of) return;
      if (before && before.of === of && now() - before.at < maxAge) return;
      const kept = before ?? { ...NOTHING, at: -Infinity };
      entries.set(id, { ...kept, asking: of });
      void ask(id).then((answer) => {
        const latest = entries.get(id);
        if (latest?.asking !== of) return;
        entries.set(id, {
          ...(answer.ok
            ? { of, value: answer.value, why: null }
            : { of, value: null, why: answer.error.message }),
          ...{ asking: null, at: now() },
        });
        for (const watcher of [...watchers]) watcher();
      });
    },
  };
}
export type Asker<T> = ReturnType<typeof createAsker<T>>;
