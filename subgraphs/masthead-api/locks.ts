/**
 * One after another, for things that must not overlap, such as reading a
 * document and writing it back. The locks are in memory, so they hold within
 * one Switchboard process, which is all Masthead runs on.
 *
 * A key is never taken away from a task, however long it takes. What the reactor
 * hasn't answered can still come through, dated before whatever others would
 * have changed by then, and it would undo what they were told is done.
 */
import { logFailure, problem } from "./errors.js";

const KEY = Symbol.for("masthead.lines");

/** Whoever has waited that long gets an answer, and their task never runs. */
const PATIENCE_MS = 60_000;

/** Longer than any honest write: the reactor gives one up after four times 30 s. */
const LONGEST_MS = 150_000;

const busy = () =>
  problem(
    "BUSY",
    "Masthead is still busy with an earlier change here, so nothing was changed. Try again in a minute. If that doesn't help, ask whoever looks after your workspace to restart Masthead.",
  );

/** Longer than any honest post is on its way, with all that waits for it. */
const LONGEST_LONG_MS = 2 * 60 * 60_000;

const STUCK_LONG =
  "it hasn't ended for two hours, so nothing else can happen there until it does, or the Switchboard starts again";

const STUCK =
  "the reactor hasn't answered for minutes, so nobody else can change this until it does, or the Switchboard starts again";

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

/**
 * The same as `withLock` for a task that may honestly take many minutes, such as
 * sending a post. It waits as long for others like it, and only the log says so
 * if it never ends.
 */
export const withLongLock = <T>(key: string, task: Task<T>): Promise<T> =>
  inLine(key, task, false, true);

async function inLine<T>(
  key: string,
  task: Task<T>,
  shares: boolean,
  isLong = false,
): Promise<T> {
  const start = Promise.resolve();
  const line = lines.get(key) ?? { alone: start, all: start, length: 0 };
  lines.set(key, line);
  const { promise: gone, reject: go } = Promise.withResolvers<never>();
  let hasGone = false;
  const giveUp = () => {
    hasGone = true;
    go(busy());
  };
  const patience = isLong ? undefined : setTimeout(giveUp, PATIENCE_MS);
  const run = (shares ? line.alone : line.all).then(async () => {
    clearTimeout(patience);
    // Its caller has the answer already that nothing was changed.
    if (hasGone) return gone;
    const watch = isLong
      ? setTimeout(() => logFailure(key, STUCK_LONG), LONGEST_LONG_MS)
      : setTimeout(() => logFailure(key, STUCK), LONGEST_MS);
    try {
      return await task();
    } finally {
      clearTimeout(watch);
    }
  });
  // Whoever is next goes on also after a task that failed.
  const over = Promise.allSettled([line.all, run]);
  line.all = over;
  if (!shares) line.alone = over;
  line.length++;
  // Not when the caller goes: the key is held until the task is over.
  void over.then(() => {
    if (--line.length === 0 && lines.get(key) === line) lines.delete(key);
  });
  return Promise.race([run, gone]);
}
