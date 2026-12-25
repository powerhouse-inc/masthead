/**
 * One after another, for things that must not overlap, such as reading a
 * document and writing it back. The locks are in memory, so they hold within
 * one Switchboard process, which is all Masthead runs on.
 */
const KEY = Symbol.for("masthead.locks");

/** Kept on `globalThis`, so that a reload of the code doesn't drop them. */
const holder = globalThis as { [KEY]?: Map<string, Promise<void>> };
const locks = (holder[KEY] ??= new Map<string, Promise<void>>());

/**
 * Runs the task once every earlier task with the same key is over. Never ask
 * for a key while holding it: that waits forever.
 */
export async function withLock<T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> {
  const run = (locks.get(key) ?? Promise.resolve()).then(task);
  const over = run.then(
    () => undefined,
    () => undefined,
  );
  locks.set(key, over);
  try {
    return await run;
  } finally {
    if (locks.get(key) === over) locks.delete(key);
  }
}
