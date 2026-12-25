/**
 * Calls that cost more than they can by the price list, for example because a
 * model thinks beyond its limit. What is reserved for such a model can't be
 * trusted, so it isn't used for a week.
 *
 * Nobody can take a model away from others: a call on a publication's own key
 * counts for that publication only. On the server's key it takes two calls,
 * and the default is never blocked for everybody, because then nothing would
 * work. Whoever runs the server reads about it in the log instead.
 */
import { randomUUID } from "node:crypto";
import { defaultFor } from "./defaults.js";
import type { AiDeps, Environment } from "./deps.js";
import { fromMicros, toMicros } from "./money.js";
import type { Kind, PaidCall } from "./tables.js";

const WEEK = 7 * 86_400_000;
/** Providers round, and prices change within the hour. More is no accident. */
const TOLERANCE = 1.1;
/** On the server's key, within a week. */
const CALLS_TO_BLOCK = 2;

const KINDS: readonly Kind[] = ["text", "image", "video"];

export interface PaidBy extends PaidCall {
  publicationId: string;
  /** Whether it went on the publication's own key. */
  own: boolean;
}

export type TooDear = ReturnType<typeof createTooDear>;

export function createTooDear(
  { db, now, log }: Pick<AiDeps, "db" | "now" | "log">,
  env: Environment = process.env,
) {
  const aWeekAgo = () => new Date(now().getTime() - WEEK).toISOString();

  /**
   * The ids of the models that may not be used now, for a publication or,
   * without one, for everybody.
   */
  async function blockedFor(
    kind: Kind,
    publicationId?: string,
  ): Promise<ReadonlySet<string>> {
    const rows = await db
      .selectFrom("too_dear")
      .select((eb) => ["model", "own", eb.fn.countAll<string>().as("calls")])
      .where("kind", "=", kind)
      .where("noted_at", ">", aWeekAgo())
      .where((eb) =>
        publicationId === undefined
          ? eb("own", "=", false)
          : eb.or([
              eb("own", "=", false),
              eb("publication_id", "=", publicationId),
            ]),
      )
      .groupBy(["model", "own"])
      .execute();
    const spared = defaultFor(kind, env);
    const blocked = rows.filter(
      ({ model, own, calls }) =>
        own || (model !== spared && Number(calls) >= CALLS_TO_BLOCK),
    );
    return new Set(blocked.map(({ model }) => model));
  }

  return {
    blockedFor,

    /**
     * Compares what a call cost with the most that it could, and notes it if
     * it was far more. `priceNow` reads the price list again, because a price
     * that went up meanwhile is no fault of the model. It doesn't throw.
     */
    async check(
      { kind, model, publicationId, own }: PaidBy,
      actualUsd: number,
      maxUsd: number,
      priceNow: () => Promise<number | null>,
    ): Promise<void> {
      const actual = toMicros(actualUsd);
      const max = toMicros(maxUsd);
      if (actual <= max * TOLERANCE) return;
      const what = `AI model ${model} cost $${fromMicros(actual)} for a call, more than the $${fromMicros(max)} that it can cost by its price list`;
      let current: number | null;
      try {
        current = await priceNow();
      } catch {
        log(`${what}. The list can't be read again now, so it is still used`);
        return;
      }
      if (current !== null && toMicros(current) >= actual) return;
      try {
        await db
          .insertInto("too_dear")
          .values({
            id: randomUUID(),
            kind,
            model,
            publication_id: publicationId,
            own,
            actual_micros: actual,
            max_micros: max,
            noted_at: now().toISOString(),
          })
          .execute();
        const isBlocked = (await blockedFor(kind, publicationId)).has(model);
        if (own)
          log(`${what}. Publication ${publicationId} won't use it for a week`);
        else if (isBlocked) log(`${what}. It isn't used for a week`);
        else if (model === defaultFor(kind, env)) {
          log(`${what}. It is the default, so it is still used`);
        } else log(`${what}. The next such call within a week blocks it`);
      } catch {
        log(`${what}. That couldn't be stored, so it is still used`);
      }
    },

    /** At each start: whether a default costs more than it can. */
    async announce(): Promise<void> {
      for (const kind of KINDS) {
        const model = defaultFor(kind, env);
        const row = await db
          .selectFrom("too_dear")
          .select((eb) => [
            eb.fn.countAll<string>().as("calls"),
            eb.fn.max("actual_micros").as("most"),
          ])
          .where("kind", "=", kind)
          .where("model", "=", model)
          .where("own", "=", false)
          .where("noted_at", ">", aWeekAgo())
          .executeTakeFirst();
        const calls = Number(row?.calls ?? 0);
        if (calls === 0) continue;
        log(
          `AI model ${model} is the default for ${kind}, and cost more than its price list says in ${calls} ${calls === 1 ? "call" : "calls"} of the last week, up to $${fromMicros(Number(row?.most))}. Choose another default, or put up with it`,
        );
      }
    },
  };
}
