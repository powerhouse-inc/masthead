/**
 * One after another, for things that must not overlap, such as reading a
 * document and writing it back. The locks are in memory, so they hold within
 * one Switchboard process, which is all Masthead runs on.
 */
const KEY = Symbol.for("masthead.lines");

/** Those who stand in line for a key. */
interface Line {
  /** Settled once the last task that has the key alone is over. */
  alone: Promise<unknown>;
  /** Settled once everybody who has come so far is through. */
  all: Promise<unknown>;
  length: number;
}

/** Kept on `globalThis`, so that a reload of the code doesn't drop them. */
const holder = globalThis as { [KEY]?: Map<string, Line> };
const lines = (holder[KEY] ??= new Map<string, Line>());

type Task<T> = () => Promise<T>;

/**
 * Runs the task once every earlier task with the same key is over. Never ask
 * for a key while holding it: that waits forever.
 */
export const withLock = <T>(key: string, task: Task<T>): Promise<T> =>
  inLine(key, task, false);

/**
 * Runs the task beside others that share the key, but never beside one that has
 * it alone. Nobody overtakes: who wants it alone waits for those before them
 * only.
 */
export const withShared = <T>(key: string, task: Task<T>): Promise<T> =>
  inLine(key, task, true);

async function inLine<T>(
  key: string,
  task: Task<T>,
  shares: boolean,
): Promise<T> {
  const start = Promise.resolve();
  const line = lines.get(key) ?? { alone: start, all: start, length: 0 };
  lines.set(key, line);
  const run = (shares ? line.alone : line.all).then(task);
  // Whoever is next goes on also after a task that failed.
  line.all = Promise.allSettled([line.all, run]);
  if (!shares) line.alone = line.all;
  line.length++;
  try {
    return await run;
  } finally {
    if (--line.length === 0) lines.delete(key);
  }
}
