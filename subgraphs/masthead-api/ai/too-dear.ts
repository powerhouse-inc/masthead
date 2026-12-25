/**
 * Models that cost more than they can by their price list, for example because
 * they think beyond their limit. What was reserved for them can't be trusted,
 * so they aren't used until the next start, and not for a week after a
 * restart either.
 */
import type { AiDeps } from "./deps.js";
import { fromMicros } from "./money.js";
import type { PaidCall } from "./tables.js";

const WEEK = 7 * 86_400_000;
/** Prices change within the hour, and providers round. More is no accident. */
const TOLERANCE = 1.1;

export type TooDear = ReturnType<typeof createTooDear>;

export function createTooDear({
  db,
  now,
  log,
}: Pick<AiDeps, "db" | "now" | "log">) {
  /** Those that this process has seen, for as long as it runs. */
  const seen = new Set<string>();

  return {
    /** The ids of the models that may not be used. */
    async names(): Promise<ReadonlySet<string>> {
      const since = new Date(now().getTime() - WEEK).toISOString();
      const rows = await db
        .selectFrom("too_dear")
        .select("model")
        .where("noted_at", ">", since)
        .execute();
      for (const { model } of rows) seen.add(model);
      return new Set(seen);
    },

    /**
     * Compares what a call cost with the most that it could, in
     * micro-dollars, and says whether it was far more. It doesn't throw.
     */
    async compare(
      { kind, model }: PaidCall,
      actualMicros: number,
      maxMicros: number,
    ): Promise<boolean> {
      if (actualMicros <= maxMicros * TOLERANCE) return false;
      if (!seen.has(model)) {
        seen.add(model);
        log(
          `AI model ${model} cost $${fromMicros(actualMicros)} for a call, more than the $${fromMicros(maxMicros)} that it can cost by its price list, so it isn't offered any more`,
        );
      }
      const figures = {
        actual_micros: actualMicros,
        max_micros: maxMicros,
        noted_at: now().toISOString(),
      };
      try {
        await db
          .insertInto("too_dear")
          .values({ model, kind, ...figures })
          .onConflict((conflict) =>
            conflict.column("model").doUpdateSet(figures),
          )
          .execute();
      } catch {
        log(`AI model ${model}: that it costs too much couldn't be stored`);
      }
      return true;
    },
  };
}
