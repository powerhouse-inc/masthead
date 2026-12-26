/**
 * Many at once, or one alone, for each key. Nobody overtakes: who wants it
 * alone waits for those before them, and whoever comes later waits for that
 * one. In memory, as the locks of `../locks.ts`.
 */
export interface SharedLock {
  /** Beside others that share the key, never beside one that has it alone. */
  shared: <T>(key: string, task: () => Promise<T>) => Promise<T>;
  alone: <T>(key: string, task: () => Promise<T>) => Promise<T>;
}

interface Line {
  /** Settled once the last one that wanted it alone is through. */
  alone: Promise<unknown>;
  /** Settled once everybody who has come so far is through. */
  all: Promise<unknown>;
}

export function createSharedLock(
  lines: Map<string, Line> = new Map(),
): SharedLock {
  async function inLine<T>(
    key: string,
    task: () => Promise<T>,
    shares: boolean,
  ): Promise<T> {
    const free = Promise.resolve();
    const line = lines.get(key) ?? { alone: free, all: free };
    const run = (shares ? line.alone : line.all).then(task);
    const over = run.then(
      () => undefined,
      () => undefined,
    );
    const next = {
      alone: shares ? line.alone : over,
      all: shares ? Promise.all([line.all, over]) : over,
    };
    lines.set(key, next);
    try {
      return await run;
    } finally {
      // The last one through takes the line with them.
      void next.all.then(() => {
        if (lines.get(key) === next) lines.delete(key);
      });
    }
  }
  return {
    shared: (key, task) => inLine(key, task, true),
    alone: (key, task) => inLine(key, task, false),
  };
}
