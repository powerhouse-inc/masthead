/** Which questions to the AI can be asked again without paying twice. */
import type { Answering, RefusalCode } from "./actions.js";
import { newNonce } from "./once.js";

/** A new question. What it is about isn't in it. */
export const newRequest = newNonce;

/**
 * After these, the first try may have been paid for, or nothing was sent. So the
 * same `request` goes again. After every other no the server would only say it
 * once more, and somebody who tries again asks something new.
 */
const REPEATED: readonly RefusalCode[] = [
  ...(["UNHEARD", "CANCELLED", "OFFLINE", "SIGNED_OUT"] as const),
];

export const mayRepeat = (code: string): boolean =>
  (REPEATED as readonly string[]).includes(code);

export const GIVEN_UP = {
  code: "CANCELLED",
  message:
    "You stopped waiting. The answer may be on its way all the same, and then it is paid for.",
} as const;

/** Ends as soon as the person has given up, whatever the server does. */
export function unlessGivenUp<T>(
  signal: AbortSignal | undefined,
  answering: Answering<T>,
): Answering<T> {
  if (!signal) return answering;
  return new Promise((resolve) => {
    const giveUp = () => resolve({ ok: false, error: GIVEN_UP });
    if (signal.aborted) return giveUp();
    signal.addEventListener("abort", giveUp, { once: true });
    void answering
      .then(resolve)
      .finally(() => signal.removeEventListener("abort", giveUp));
  });
}
