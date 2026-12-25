/**
 * Adds up what the calls within one reservation cost. Each counts at its
 * highest price before it starts, and at its real one once that is known. So
 * whatever goes wrong in between, the sum is never too low.
 */
import type { Reservation } from "./budget.js";
import { fromMicros, toMicros } from "./money.js";
import type { Outcome } from "./request.js";

export type Meter = ReturnType<typeof meterOf>;

export function meterOf({ maxUsd, settle, compare }: Reservation) {
  let micros = 0;
  /** Whether every call worked and said what it cost. */
  let isTypical = true;

  /** Whether a call that costs so much is still covered. */
  const covers = (mostUsd: number) =>
    micros + toMicros(mostUsd) <= toMicros(maxUsd);

  return {
    covers,

    async pay<T>(
      mostUsd: number,
      call: () => Promise<Outcome<T>>,
    ): Promise<Outcome<T>> {
      if (!covers(mostUsd)) throw new Error("This call isn't reserved for.");
      const most = toMicros(mostUsd);
      micros += most;
      const outcome = await call();
      isTypical &&= outcome.ok && outcome.costUsd !== null;
      if (outcome.costUsd !== null) {
        micros += toMicros(outcome.costUsd) - most;
        await compare(outcome.costUsd, mostUsd);
      }
      return outcome;
    },

    /** Closes the reservation at the sum. */
    close: () => settle(fromMicros(micros), isTypical),
  };
}
