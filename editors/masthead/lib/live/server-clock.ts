/** What time it is on the server, as well as the page can tell. */

export type ServerClock = ReturnType<typeof createServerClock>;

/** Two clocks part by so much in each millisecond, at most. */
const DRIFT = 1e-4;
/** What people see changes only from here on: the countdown starts anew then. */
const WORTH_SHOWING = 1000;

export function createServerClock(now: () => number) {
  /** The server's clock minus this device's, and how far off that can be. */
  let best: { offset: number; error: number; at: number } | null = null;
  let shown = 0;

  return {
    /** The server's time, from an answer to a question that left at `sent`. */
    hear: (time: string, sent: number): void => {
      const at = now();
      const half = Math.max(0, at - sent) / 2;
      const offset = Date.parse(time) - (sent + at) / 2;
      const known = best && best.error + Math.abs(at - best.at) * DRIFT;
      // Out of what both allow, one of the clocks was set.
      const isOther =
        best === null ||
        known === null ||
        Math.abs(offset - best.offset) > half + known;
      if (isOther || half <= known) best = { offset, error: half, at };
      const next = Math.round(best!.offset);
      if (Math.abs(next - shown) >= WORTH_SHOWING) shown = next;
    },
    /** For the date of what somebody does. */
    now: () => now() + (best?.offset ?? 0),
    /** For the page. It stays the same as long as that is about right. */
    shown: () => shown,
  };
}
