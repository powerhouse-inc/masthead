/** Trying again, and saying what keeps going wrong without flooding the log. */
import { logFailure } from "../../subgraphs/masthead-api/errors.js";

/** The waits between the tries of one lookup, in milliseconds. */
export const WAITS = [100, 400, 1600];

/** Waits, without keeping the process alive. */
export const sleep = (ms: number) =>
  new Promise<void>((go) => setTimeout(go, ms).unref());

/** A query that `within` stopped waiting for. */
export class TooLate extends Error {
  override name = "TooLate";
}

/**
 * The task's result, or a failure after `ms`. A query that never returns would
 * hold up everything behind it. It goes on; what waited for it doesn't.
 */
export async function within<T>(task: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, fail) => {
    timer = setTimeout(
      () => fail(new TooLate(`A query took longer than ${ms} ms`)),
      ms,
    );
    timer.unref();
  });
  try {
    return await Promise.race([task, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs the task, and again after each wait. Fails as the last try does. */
export async function patiently<T>(
  task: () => Promise<T>,
  waits: readonly number[] = WAITS,
): Promise<T> {
  for (const wait of waits) {
    try {
      return await task();
    } catch {
      await sleep(wait);
    }
  }
  return task();
}

const HOUR = 60 * 60_000;
/** How many kinds are remembered, and so said, within an hour. */
const MOST_KINDS = 20;
const said = new Map<string, number>();

/** Logs a kind of failure once an hour: without the ids and numbers in it. */
export function sayOnce(what: string, error: unknown): void {
  const { name, message } =
    error instanceof Error ? error : new Error(String(error));
  const kind = `${what} ${name} ${message.replace(/[\w-]{16,}|\d+/g, "*")}`;
  const now = Date.now();
  for (const [known, when] of said) {
    if (now - when >= HOUR) said.delete(known);
  }
  if (said.has(kind) || said.size >= MOST_KINDS) return;
  said.set(kind, now);
  logFailure(what, error);
}
