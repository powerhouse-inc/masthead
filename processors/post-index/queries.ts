/**
 * What the index is asked. A row is a hint, never proof: read the document and
 * check it before acting on it, with `isPostOf` for a post. Only documents that
 * the API has made have rows, so strangers' copies take no slot, no slug and no
 * place in a list.
 */
import type { IRelationalQueryBuilder } from "@powerhousedao/shared/processors";
import { asStored, text } from "./rows.js";
import type { DB } from "./schema.js";

/** `PostIndex.query(driveId, relationalDb)`, or the processor's own store. */
export type Index = Pick<IRelationalQueryBuilder<DB>, "selectFrom">;

/** The most that one call gives. */
export const MOST = 500;

/** As stored. A wrong one would find nothing, and say that a slot is free. */
function time(value: Date | string): string {
  const stored = asStored(value);
  if (stored === null) throw new RangeError(`"${String(value)}" isn't a time`);
  return stored;
}

/** A row of `duePosts`, after which to go on. */
export interface After {
  nextLookAt: string;
  id: string;
}

/**
 * The posts to look at now: approved with a slot that has come, or going out
 * with a delivery whose time has come. The longest waiting come first. Give the
 * last row's place as `after` to get those that follow it.
 */
export async function duePosts(
  db: Index,
  now: Date | string,
  limit: number,
  after?: After,
) {
  let query = db
    .selectFrom("posts")
    .selectAll()
    .where("next_look_at", "<=", time(now));
  if (after) {
    const at = time(after.nextLookAt);
    query = query.where((eb) =>
      eb.or([
        eb("next_look_at", ">", at),
        eb.and([eb("next_look_at", "=", at), eb("id", ">", text(after.id))]),
      ]),
    );
  }
  return query.orderBy("next_look_at").orderBy("id").limit(limit).execute();
}

/** What `markMissed` is for, besides an approval that came too late. */
const NOT_APPROVED = ["IDEA", "DRAFT", "IN_REVIEW", "CHANGES_REQUESTED"];

/**
 * The posts whose slot has passed without an approval, the oldest first. Give
 * the last row's place as `after` to get those that follow it.
 */
export async function passedPosts(
  db: Index,
  now: Date | string,
  limit: number,
  after?: { scheduleAt: string; id: string },
) {
  let query = db
    .selectFrom("posts")
    .selectAll()
    .where("status", "in", NOT_APPROVED)
    .where("schedule_at", "<=", time(now));
  if (after) {
    const at = time(after.scheduleAt);
    query = query.where((eb) =>
      eb.or([
        eb("schedule_at", ">", at),
        eb.and([eb("schedule_at", "=", at), eb("id", ">", text(after.id))]),
      ]),
    );
  }
  return query.orderBy("schedule_at").orderBy("id").limit(limit).execute();
}

/** A publication's posts with a slot from `from` to before `to`, in order. */
export async function scheduledPosts(
  db: Index,
  publicationId: string,
  from: Date | string,
  to: Date | string,
  limit = MOST,
) {
  return db
    .selectFrom("posts")
    .selectAll()
    .where("publication_id", "=", text(publicationId))
    .where("schedule_at", ">=", time(from))
    .where("schedule_at", "<", time(to))
    .where("status", "!=", "ARCHIVED")
    .orderBy("schedule_at")
    .orderBy("id")
    .limit(Math.min(limit, MOST))
    .execute();
}

/** Whether a post other than `except` has the publication's time. */
export async function slotTaken(
  db: Index,
  publicationId: string,
  at: Date | string,
  except?: string,
): Promise<boolean> {
  const found = await db
    .selectFrom("posts")
    .select("id")
    .where("publication_id", "=", text(publicationId))
    .where("schedule_at", "=", time(at))
    .where("status", "!=", "ARCHIVED")
    .where("id", "!=", text(except ?? ""))
    .limit(1)
    .executeTakeFirst();
  return found !== undefined;
}

/** Whether a post other than `except` has the slug, archived ones too. */
export async function slugTaken(
  db: Index,
  publicationId: string,
  slug: string,
  except?: string,
): Promise<boolean> {
  const found = await db
    .selectFrom("posts")
    .select("id")
    .where("publication_id", "=", text(publicationId))
    .where("slug", "=", text(slug))
    .where("id", "!=", text(except ?? ""))
    .limit(1)
    .executeTakeFirst();
  return found !== undefined;
}

/** The publication that was made for the drive, if the index knows it. */
export async function publicationOfDrive(
  db: Index,
  driveId: string,
): Promise<string | undefined> {
  const found = await db
    .selectFrom("publications")
    .select("id")
    .where("drive_id", "=", text(driveId))
    .orderBy("id")
    .limit(1)
    .executeTakeFirst();
  return found?.id;
}

/**
 * When the last sweep that looked at everything ended. The index sweeps every
 * `SWEEP_EVERY`: after much longer, it can't be relied on.
 */
export async function lastSweep(db: Index): Promise<Date | undefined> {
  try {
    const found = await db
      .selectFrom("notes")
      .select("value")
      .where("name", "=", "last-sweep")
      .executeTakeFirst();
    return found && new Date(found.value);
  } catch (error) {
    // An index that never started has no tables, and so no sweep.
    if (isMissingTable(error)) return undefined;
    throw error;
  }
}

/**
 * The posts and publications that the reactor hasn't been able to find since
 * before then, the first ones first. They aren't known to be deleted, so their
 * rows stay, and nothing of them goes out until they are found.
 */
export async function missingSince(db: Index, before: Date) {
  try {
    return await db
      .selectFrom("missing")
      .selectAll()
      .where("since", "<=", before.toISOString())
      .orderBy("since")
      .orderBy("id")
      .execute();
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

/** Whether Postgres says that there is no such table, or schema. */
export const isMissingTable = (error: unknown) =>
  (error as { code?: string }).code === "42P01";

// ── for those who have no database at hand ────────────────────────────────

/** Kept on `globalThis`: processors and subgraphs may be separate bundles. */
const KEY = Symbol.for("masthead.post-index");
const global = globalThis as { [KEY]?: Index };

/** The processor hands over its tables, once they are there. */
export function shareIndex(db: Index): void {
  global[KEY] = db;
}

/** The tables of this process's index, if it has one. */
export const sharedIndex = (): Index | undefined => global[KEY];

type Look = (id: string) => void;

const LOOKERS = Symbol.for("masthead.post-index.look-again");
const lookers = ((globalThis as { [LOOKERS]?: Set<Look> })[LOOKERS] ??=
  new Set<Look>());

/** A running processor offers to look at documents, until it takes that back. */
export function shareLookAgain(look: Look): () => void {
  lookers.add(look);
  return () => void lookers.delete(look);
}

/**
 * For the API, after each write of its own: the index looks at the document
 * again, as after an operation. Call it only once the write can be read, after
 * `await handle.readable`, as `write()` of the API does: before, the old state
 * would be read, and stay until the next sweep. The host stops delivering to a processor that
 * it gave up on, and this still arrives. Not waited for, never fails, and does
 * nothing without a running index.
 */
export function lookAgain(id: string): void {
  for (const look of lookers) look(id);
}
