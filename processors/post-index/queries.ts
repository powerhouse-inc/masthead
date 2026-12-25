/**
 * What the index is asked. A row is a hint, never proof: read the document and
 * check it before acting on it, with `isPostOf` for a post. Only documents that
 * the API has made have rows, so strangers' copies take no slot, no slug and no
 * place in a list.
 */
import type { IRelationalQueryBuilder } from "@powerhousedao/shared/processors";
import { asStored } from "./rows.js";
import type { DB } from "./schema.js";

/** `PostIndex.query(driveId, relationalDb)`, or the processor's own store. */
export type Index = Pick<IRelationalQueryBuilder<DB>, "selectFrom">;

/** The most that one call gives. */
export const MOST = 500;

/**
 * The posts to look at now: approved with a slot that has come, or going out
 * with a delivery whose time has come. The longest waiting come first.
 */
export function duePosts(db: Index, now: Date | string, limit: number) {
  return db
    .selectFrom("posts")
    .selectAll()
    .where("next_look_at", "<=", asStored(now))
    .orderBy("next_look_at")
    .orderBy("id")
    .limit(limit)
    .execute();
}

/** A publication's posts with a slot from `from` to before `to`, in order. */
export function scheduledPosts(
  db: Index,
  publicationId: string,
  from: Date | string,
  to: Date | string,
  limit = MOST,
) {
  return db
    .selectFrom("posts")
    .selectAll()
    .where("publication_id", "=", publicationId)
    .where("schedule_at", ">=", asStored(from))
    .where("schedule_at", "<", asStored(to))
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
    .where("publication_id", "=", publicationId)
    .where("schedule_at", "=", asStored(at))
    .where("status", "!=", "ARCHIVED")
    .where("id", "!=", except ?? "")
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
    .where("publication_id", "=", publicationId)
    .where("slug", "=", slug)
    .where("id", "!=", except ?? "")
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
    .where("drive_id", "=", driveId)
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
  const found = await db
    .selectFrom("notes")
    .select("value")
    .where("name", "=", "last-sweep")
    .executeTakeFirst();
  return found && new Date(found.value);
}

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
