/**
 * What AI may still spend. Every paid call reserves the most that it can cost
 * before it starts, and that counts until its real cost is known. So a crash
 * at any point leaves too much counted, never too little.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { sql, type Transaction } from "kysely";
import { randomUUID } from "node:crypto";
import type { AiDeps, Environment } from "./deps.js";
import { formatUsd, fromMicros, isAmount, toMicros } from "./money.js";
import {
  noPublicationBudget,
  noServerBudget,
  tooManyCalls,
} from "./problems.js";
import type { AiDB, PaidCall } from "./tables.js";
import type { TooDear } from "./too-dear.js";

export type { PaidCall } from "./tables.js";

const DAY = 86_400_000;
const HOUR = 3_600_000;
const TEXTS_PER_HOUR = 40;
const SERVER_BUDGET_USD = 50;
const TYPICAL_CALLS = 20;

/** Only what holds this lock may check a limit and add to what counts. */
const LOCK = 7_266_324_110;

export interface Reservation {
  id: string;
  maxUsd: number;
  /**
   * Counts what it cost, or its maximum if that isn't known. Only the first
   * call of `settle` or `release` counts. Neither throws: if the database
   * fails, the reservation stays open, and its maximum counts. `isTypical` is
   * false for a cost that says nothing about what such a call usually costs.
   */
  settle: (actualUsd: number | null, isTypical?: boolean) => Promise<void>;
  /** For a call that surely cost nothing. */
  release: () => Promise<void>;
  /**
   * Compares one of several calls with its own highest price. A model that
   * costs far more isn't offered any more. It doesn't throw.
   */
  compare: (actualUsd: number, mostUsd: number) => Promise<unknown>;
}

export interface Spending {
  /** The calendar month in UTC, such as 2026-12. */
  month: string;
  usedUsd: number;
  /** What is still running, at its highest price. */
  reservedUsd: number;
  limitUsd: number;
  /** Whether nothing more starts on the server's key this month. */
  serverLimitReached: boolean;
}

export type Budget = ReturnType<typeof createBudget>;

/** `MASTHEAD_AI_MONTHLY_USD`, for everything on the server's key together. */
export function serverBudgetFrom(env: Environment = process.env): number {
  const given = env.MASTHEAD_AI_MONTHLY_USD?.trim();
  if (!given) return SERVER_BUDGET_USD;
  const usd = Number(given);
  if (!isAmount(usd)) {
    throw new Error(
      "MASTHEAD_AI_MONTHLY_USD has to be a number of dollars, such as 50.",
    );
  }
  return usd;
}

export function createBudget({
  db,
  now,
  settings,
  serverBudgetUsd,
  log,
  tooDear,
}: Pick<AiDeps, "db" | "now" | "settings" | "serverBudgetUsd" | "log"> & {
  tooDear: Pick<TooDear, "compare">;
}) {
  /** What no limit can be read from allows nothing. */
  const limitOf = (usd: number) => (isAmount(usd) ? toMicros(usd) : 0);
  const serverLimit = limitOf(serverBudgetUsd);

  const publicationLimit = async (publicationId: string) =>
    limitOf((await settings(publicationId)).monthlyBudgetUsd);

  const monthOf = (at: Date) => at.toISOString().slice(0, 7);

  /** What a crash left open counts at its maximum for good, after a day. */
  const closeOld = (store: IRelationalDb<AiDB> | Transaction<AiDB>, at: Date) =>
    store
      .updateTable("spends")
      .set((eb) => ({ actual_micros: eb.ref("max_micros"), assumed: true }))
      .where("actual_micros", "is", null)
      .where("created_at", "<", new Date(at.getTime() - DAY).toISOString())
      .execute();

  /** The month's sums for a publication, or else for the server's key. */
  async function sums(
    store: IRelationalDb<AiDB> | Transaction<AiDB>,
    month: string,
    publicationId?: string,
  ) {
    const all = store.selectFrom("spends").where("month", "=", month);
    const row = await (
      publicationId === undefined
        ? all.where("own", "=", false)
        : all.where("publication_id", "=", publicationId)
    )
      .select([
        sql<string | null>`sum(actual_micros)`.as("used"),
        sql<
          string | null
        >`sum(case when actual_micros is null then max_micros end)`.as("open"),
      ])
      .executeTakeFirst();
    const used = Number(row?.used ?? 0);
    const open = Number(row?.open ?? 0);
    return { used, open, all: used + open };
  }

  /** Closes a reservation, unless its real cost is already known. */
  async function close(id: string, micros: number | null, typical: boolean) {
    try {
      const row = await db
        .updateTable("spends")
        .set((eb) => ({
          actual_micros: micros ?? eb.ref("max_micros"),
          assumed: false,
          typical,
        }))
        .where("id", "=", id)
        .where((eb) =>
          eb.or([eb("actual_micros", "is", null), eb("assumed", "=", true)]),
        )
        .returning(["kind", "model", "max_micros"])
        .executeTakeFirst();
      if (!row || micros === null) return;
      const most = Number(row.max_micros);
      const isFarMore = await tooDear.compare(row, micros, most);
      if (micros > most && !isFarMore) {
        log(`AI spend ${id} cost more than its highest price`);
      }
    } catch {
      log(`AI spend ${id} couldn't be closed, so its highest price counts`);
    }
  }

  /** The reservation with this id, such as one from before a restart. */
  const open = (
    id: string,
  ): Pick<Reservation, "id" | "settle" | "release"> => ({
    id,
    settle: (usd, isTypical = true) =>
      isAmount(usd)
        ? close(id, toMicros(usd), isTypical)
        : close(id, null, false),
    release: () => close(id, 0, false),
  });

  async function assertBelowHourly(
    trx: Transaction<AiDB>,
    actorId: string,
    at: Date,
  ) {
    const row = await trx
      .selectFrom("spends")
      .select((eb) => eb.fn.countAll<string>().as("count"))
      .where("actor_id", "=", actorId)
      .where("kind", "=", "text")
      .where("created_at", ">", new Date(at.getTime() - HOUR).toISOString())
      .executeTakeFirst();
    if (Number(row?.count ?? 0) >= TEXTS_PER_HOUR) {
      throw tooManyCalls(TEXTS_PER_HOUR);
    }
  }

  return {
    open,

    /**
     * Sets aside the most that a call can cost, or refuses it. `own` is for a
     * call on the publication's own key, which the server's budget leaves out.
     */
    async reserve(
      publicationId: string,
      actorId: string,
      maxUsd: number,
      own: boolean,
      { kind, model }: PaidCall,
    ): Promise<Reservation> {
      if (!isAmount(maxUsd)) throw new Error("A price has to be 0 or more.");
      const max = toMicros(maxUsd);
      const limit = await publicationLimit(publicationId);
      const id = randomUUID();
      // One statement sees what the one before it committed, so that whoever
      // waited for the lock counts what was reserved meanwhile.
      await db
        .transaction()
        .setIsolationLevel("read committed")
        .execute(async (trx) => {
          await sql`select pg_advisory_xact_lock(${sql.lit(LOCK)})`.execute(
            trx,
          );
          const at = now();
          const month = monthOf(at);
          if (kind === "text") await assertBelowHourly(trx, actorId, at);
          await closeOld(trx, at);
          const fits = (counted: number, allowed: number) =>
            counted < allowed && counted + max <= allowed;
          const mine = await sums(trx, month, publicationId);
          if (!fits(mine.all, limit)) {
            throw noPublicationBudget(formatUsd(fromMicros(limit)));
          }
          if (!own && !fits((await sums(trx, month)).all, serverLimit)) {
            throw noServerBudget();
          }
          await trx
            .insertInto("spends")
            .values({
              id,
              publication_id: publicationId,
              actor_id: actorId,
              kind,
              model,
              own,
              month,
              max_micros: max,
              actual_micros: null,
              assumed: false,
              typical: false,
              created_at: at.toISOString(),
            })
            .execute();
        });
      return {
        ...open(id),
        maxUsd: fromMicros(max),
        compare: (actualUsd, mostUsd) =>
          tooDear.compare(
            { kind, model },
            toMicros(actualUsd),
            toMicros(mostUsd),
          ),
      };
    },

    /**
     * What a publication's last calls with a model cost, newest first, beside
     * the most that each could have cost. Only those that worked count.
     */
    async typical(
      publicationId: string,
      { kind, model }: PaidCall,
    ): Promise<{ usd: number; maxUsd: number }[]> {
      const rows = await db
        .selectFrom("spends")
        .select(["actual_micros", "max_micros"])
        .where("publication_id", "=", publicationId)
        .where("kind", "=", kind)
        .where("model", "=", model)
        .where("typical", "=", true)
        .where("actual_micros", ">", 0)
        .orderBy("created_at", "desc")
        .limit(TYPICAL_CALLS)
        .execute();
      return rows.map(({ actual_micros, max_micros }) => ({
        usd: fromMicros(Number(actual_micros)),
        maxUsd: fromMicros(Number(max_micros)),
      }));
    },

    /** For the settings screen. It says nothing of other publications. */
    async spending(publicationId: string): Promise<Spending> {
      const at = now();
      const month = monthOf(at);
      await closeOld(db, at);
      const mine = await sums(db, month, publicationId);
      const server = await sums(db, month);
      return {
        month,
        usedUsd: fromMicros(mine.used),
        reservedUsd: fromMicros(mine.open),
        limitUsd: fromMicros(await publicationLimit(publicationId)),
        serverLimitReached: server.all >= serverLimit,
      };
    },
  };
}
