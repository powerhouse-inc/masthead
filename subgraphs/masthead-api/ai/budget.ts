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
  notCorrectable,
  noPublicationBudget,
  noServerBudget,
  tooManyCalls,
} from "./problems.js";
import type { AiDB, PaidCall } from "./tables.js";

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
  settle: (
    actualUsd: number | null,
    isTypical?: boolean,
  ) => Promise<Settled | null>;
  /** For a call that surely cost nothing. */
  release: () => Promise<Settled | null>;
}

/** What a reservation was for. Null if it was closed before, or can't be. */
export interface Settled {
  model: string;
  own: boolean;
  maxUsd: number;
}

/** A failed video that counts at its highest price: nobody says what it cost. */
export interface FailedVideo {
  /** For `correct`. */
  reservationId: string;
  postId: string;
  countedUsd: number;
  /** What an admin says that it cost. */
  correctedUsd: number | null;
  createdAt: string;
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
  /** The newest first. */
  failedVideos: FailedVideo[];
}

type Store = IRelationalDb<AiDB> | Transaction<AiDB>;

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
}: Pick<AiDeps, "db" | "now" | "settings" | "serverBudgetUsd" | "log">) {
  /** What no limit can be read from allows nothing. */
  const limitOf = (usd: number) => (isAmount(usd) ? toMicros(usd) : 0);
  const serverLimit = limitOf(serverBudgetUsd);

  const publicationLimit = async (publicationId: string) =>
    limitOf((await settings(publicationId)).monthlyBudgetUsd);

  const monthOf = (at: Date) => at.toISOString().slice(0, 7);

  /** What a crash left open counts at its maximum for good, after a day. */
  const closeOld = (store: Store, at: Date) =>
    store
      .updateTable("spends")
      .set((eb) => ({ actual_micros: eb.ref("max_micros"), assumed: true }))
      .where("actual_micros", "is", null)
      .where("created_at", "<", new Date(at.getTime() - DAY).toISOString())
      .execute();

  /**
   * The month's sums for a publication, or else for the server's key. What an
   * admin corrects counts for the publication. The server's budget isn't
   * theirs, so there the highest price stays.
   */
  async function sums(store: Store, month: string, publicationId?: string) {
    const all = store.selectFrom("spends").where("month", "=", month);
    const [rows, used] =
      publicationId === undefined
        ? [all.where("own", "=", false), sql.ref("actual_micros")]
        : [
            all.where("publication_id", "=", publicationId),
            sql`coalesce(corrected_micros, actual_micros)`,
          ];
    const row = await rows
      .select([
        sql<string | null>`sum(${used})`.as("used"),
        sql<
          string | null
        >`sum(case when actual_micros is null then max_micros end)`.as("open"),
      ])
      .executeTakeFirst();
    const settled = Number(row?.used ?? 0);
    const open = Number(row?.open ?? 0);
    return { used: settled, open, all: settled + open };
  }

  /** This month's failed videos whose cost nobody knows, the newest first. */
  async function failedVideos(
    store: Store,
    month: string,
    publicationId: string,
  ): Promise<FailedVideo[]> {
    const rows = await store
      .selectFrom("spends")
      .innerJoin("jobs", "jobs.spend_id", "spends.id")
      .select([
        "spends.id",
        "jobs.post_id",
        "spends.actual_micros",
        "spends.corrected_micros",
        "spends.created_at",
      ])
      .where("spends.publication_id", "=", publicationId)
      .where("spends.month", "=", month)
      .where("spends.guessed", "=", true)
      .where("jobs.state", "=", "FAILED")
      .orderBy("spends.created_at", "desc")
      .execute();
    return rows.map((row) => ({
      reservationId: row.id,
      postId: row.post_id,
      countedUsd: fromMicros(Number(row.actual_micros)),
      correctedUsd:
        row.corrected_micros === null
          ? null
          : fromMicros(Number(row.corrected_micros)),
      createdAt: row.created_at,
    }));
  }

  const room = (counted: number, allowed: number, max: number) =>
    counted < allowed && counted + max <= allowed;

  /** Closes a reservation, unless its real cost is already known. */
  async function close(
    id: string,
    micros: number | null,
    typical: boolean,
  ): Promise<Settled | null> {
    try {
      const row = await db
        .updateTable("spends")
        .set((eb) => ({
          actual_micros: micros ?? eb.ref("max_micros"),
          assumed: false,
          typical,
          guessed: micros === null,
        }))
        .where("id", "=", id)
        .where((eb) =>
          eb.or([eb("actual_micros", "is", null), eb("assumed", "=", true)]),
        )
        .returning(["model", "own", "max_micros"])
        .executeTakeFirst();
      if (!row) return null;
      const most = Number(row.max_micros);
      if (micros !== null && micros > most) {
        log(`AI spend ${id} cost more than its highest price`);
      }
      return { model: row.model, own: row.own, maxUsd: fromMicros(most) };
    } catch {
      log(`AI spend ${id} couldn't be closed, so its highest price counts`);
      return null;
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
          const mine = await sums(trx, month, publicationId);
          if (!room(mine.all, limit, max)) {
            const failed = await failedVideos(trx, month, publicationId);
            const guessed = failed.filter((one) => one.correctedUsd === null);
            throw noPublicationBudget(formatUsd(fromMicros(limit)), {
              videos: guessed.length,
              usd: formatUsd(
                guessed.reduce((sum, { countedUsd }) => sum + countedUsd, 0),
              ),
            });
          }
          if (!own && !room((await sums(trx, month)).all, serverLimit, max)) {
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
              guessed: false,
              corrected_micros: null,
              corrected_by: null,
              corrected_at: null,
              created_at: at.toISOString(),
            })
            .execute();
        });
      return { ...open(id), maxUsd: fromMicros(max) };
    },

    /**
     * Whether such a call would be let through now, as far as money goes. It
     * reserves nothing, so another call can still be first.
     */
    async fits(
      publicationId: string,
      maxUsd: number,
      own: boolean,
    ): Promise<boolean> {
      const at = now();
      const month = monthOf(at);
      await closeOld(db, at);
      const max = toMicros(maxUsd);
      const mine = await sums(db, month, publicationId);
      const limit = await publicationLimit(publicationId);
      if (!room(mine.all, limit, max)) return false;
      return own || room((await sums(db, month)).all, serverLimit, max);
    },

    /**
     * Says what a failed video really cost, if that isn't known otherwise. It
     * counts for the publication's budget, and can be corrected again. The
     * caller checks that the person is an admin of the publication.
     */
    async correct(
      reservationId: string,
      actualUsd: number,
      { publicationId, actorId }: { publicationId: string; actorId: string },
    ): Promise<void> {
      if (!isAmount(actualUsd)) throw notCorrectable();
      const row = await db
        .updateTable("spends")
        .set({
          corrected_micros: toMicros(actualUsd),
          corrected_by: actorId,
          corrected_at: now().toISOString(),
        })
        .where("id", "=", reservationId)
        .where("publication_id", "=", publicationId)
        .where("guessed", "=", true)
        .where("id", "in", (eb) =>
          eb
            .selectFrom("jobs")
            .select("jobs.spend_id")
            .where("jobs.state", "=", "FAILED"),
        )
        .returning("id")
        .executeTakeFirst();
      if (!row) throw notCorrectable();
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
        failedVideos: await failedVideos(db, month, publicationId),
      };
    },
  };
}
