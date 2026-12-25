/**
 * Adds up what the calls within one reservation cost. Each counts at its
 * highest price before it starts, and at its real one once that is known. So
 * whatever goes wrong in between, the sum is never too low.
 */
import type { Reservation } from "./budget.js";
import type { Kit } from "./kit.js";
import { maxPrice, type ModelOf, type OptionsOf } from "./models.js";
import { fromMicros, toMicros } from "./money.js";
import { notTaken } from "./problems.js";
import type { Outcome } from "./request.js";
import type { Kind } from "./tables.js";

/** The most that a call can cost. Refuses one that can't be worked out. */
export function highestPrice<K extends Kind>(
  kind: K,
  model: ModelOf<K>,
  options: OptionsOf<K>,
): number {
  const usd = maxPrice(kind, model, options);
  if (usd === null) throw notTaken();
  return usd;
}

export function meterOf<K extends Kind>(
  { models, tooDear }: Pick<Kit, "models" | "tooDear">,
  { maxUsd, settle }: Reservation,
  paid: { kind: K; model: ModelOf<K>; publicationId: string; own: boolean },
) {
  const { kind, model } = paid;
  let micros = 0;
  /** Whether each call was like any other, and said what it cost. */
  let isTypical = true;

  const mostFor = (options: OptionsOf<K>) =>
    toMicros(highestPrice(kind, model, options));

  /** Whether such a call is still covered. */
  const covers = (options: OptionsOf<K>) =>
    micros + mostFor(options) <= toMicros(maxUsd);

  return {
    covers,

    async pay<T>(
      options: OptionsOf<K>,
      call: () => Promise<Outcome<T>>,
    ): Promise<Outcome<T>> {
      if (!covers(options)) throw new Error("This call isn't reserved for.");
      const most = mostFor(options);
      micros += most;
      const outcome = await call();
      const { ok, costUsd, searched = false } = outcome;
      isTypical &&= ok && costUsd !== null && !searched;
      if (costUsd === null) return outcome;
      micros += toMicros(costUsd) - most;
      // A search that nobody asked for isn't the model's doing.
      if (!searched) {
        await tooDear.check(
          { ...paid, model: model.id },
          costUsd,
          fromMicros(most),
          () => models.priceNow(kind, model.id, options),
        );
      }
      return outcome;
    },

    /** Closes the reservation at the sum. */
    close: () => settle(fromMicros(micros), isTypical),
  };
}
