/**
 * One publication for each address on this Switchboard. The table says whose an
 * address is, and nothing else does: a publication that can't be found for a
 * moment keeps its address. The publication itself says which one it uses.
 *
 * An address is entered before a publication gets it, and the one that it had is
 * given up afterwards. So whatever breaks off leaves one too many at most, never
 * one that is missing, and the next start gives that up (`settleAddress`). An
 * address is `is_pending` until then, so nobody takes one that was never used for
 * an earlier address with links to it.
 */
import { isAnswer, logFailure, problem } from "./errors.js";
import { ownTables } from "./accepted.js";
import {
  ifNotGone,
  isDeleted,
  logOnce,
  requireCurrent,
} from "./permissions/by-id.js";
import { madeFor } from "./permissions/create.js";
import {
  driveOf,
  finishedIds,
  isInPlace,
  isKnown,
  isPublication,
  type PublicationDocument,
} from "./permissions/find.js";
import { postTables, type PostsDB } from "./post-tables.js";

type Row = PostsDB["addresses"];

export interface Holder {
  publicationId: string;
  driveId: string;
}

const beforeIn = (row: Row): Holder | null =>
  row.before_publication_id === null || row.before_drive_id === null
    ? null
    : {
        publicationId: row.before_publication_id,
        driveId: row.before_drive_id,
      };

const holderOf = (publication: PublicationDocument): Holder => ({
  publicationId: publication.header.id,
  driveId: driveOf(publication),
});

/**
 * Which publication has this address, or had it last, for whoever shows
 * something at it. `isFormer` if it has moved away since. Nothing if nobody has.
 * Whether the publication still is there, or is switched on, is another question.
 *
 * `before` is whose links led there until this one took it over, as long as it
 * is known. They can go on until something is out here.
 */
export async function publicationAt(
  { relationalDb }: Parameters<typeof postTables>[0],
  slug: string,
): Promise<
  (Holder & { isFormer: boolean; before: Holder | null }) | undefined
> {
  const db = await postTables({ relationalDb });
  const row = await db
    .selectFrom("addresses")
    .selectAll()
    .where("slug", "=", slug)
    .executeTakeFirst();
  return (
    row && {
      publicationId: row.publication_id,
      driveId: row.drive_id,
      isFormer: row.is_former,
      before: beforeIn(row),
    }
  );
}

/** Whoever has an address, and then whoever had it before, by their ids. */
export type Holders = readonly string[];

/**
 * The same for every address, for whoever is asked too often to look each time.
 */
export async function allAddresses({
  relationalDb,
}: Parameters<typeof postTables>[0]): Promise<Map<string, Holders>> {
  const db = await postTables({ relationalDb });
  const rows = await db
    .selectFrom("addresses")
    .select(["slug", "publication_id", "before_publication_id"])
    .execute();
  return new Map(
    rows.map((row) => [
      row.slug,
      [row.publication_id, row.before_publication_id].filter(
        (id) => id !== null,
      ),
    ]),
  );
}

// ── rows ──────────────────────────────────────────────────────────────────

async function rowAt(slug: string): Promise<Row | undefined> {
  const db = await ownTables();
  return db
    .selectFrom("addresses")
    .selectAll()
    .where("slug", "=", slug)
    .executeTakeFirst();
}

/** Changes the row if it still is as it was read. */
async function replace(was: Row, next: Omit<Row, "slug">): Promise<boolean> {
  const db = await ownTables();
  const done = await db
    .updateTable("addresses")
    .set(next)
    .where("slug", "=", was.slug)
    .where("publication_id", "=", was.publication_id)
    .where("is_former", "=", was.is_former)
    .where("is_pending", "=", was.is_pending)
    .returning("slug")
    .execute();
  return done.length > 0;
}

/** Takes the row away if it still is as it was read. */
async function drop(was: Row): Promise<void> {
  const db = await ownTables();
  await db
    .deleteFrom("addresses")
    .where("slug", "=", was.slug)
    .where("publication_id", "=", was.publication_id)
    .where("is_former", "=", was.is_former)
    .where("is_pending", "=", was.is_pending)
    .execute();
}

const isOf = (row: Row, { publicationId }: Holder) =>
  row.publication_id === publicationId;

/** Whether nobody needs the address any more, for certain. */
const isFree = async ({ publication_id, drive_id }: Row): Promise<boolean> =>
  // Until it is finished, it is anybody's. The permission tables say that.
  !(await isKnown(publication_id)) ||
  (await isDeleted(drive_id)) ||
  (await isDeleted(publication_id));

type Taken =
  | { outcome: "ours"; before: Row | undefined }
  | { outcome: "taken" | "former" };

/**
 * Enters the publication at the address, unless another one has it. The table
 * lets one of two through who want the same at once.
 */
async function take(
  holder: Holder,
  slug: string,
  { takeOver = false, isPending = false } = {},
): Promise<Taken> {
  const db = await ownTables();
  const next = {
    publication_id: holder.publicationId,
    drive_id: holder.driveId,
    ...{ is_former: false, is_pending: isPending },
    ...{ before_publication_id: null, before_drive_id: null },
  };
  for (let tries = 0; tries < 5; tries++) {
    const entered = await db
      .insertInto("addresses")
      .values({ slug, ...next })
      .onConflict((conflict) => conflict.doNothing())
      .returning("slug")
      .execute();
    if (entered.length > 0) return { outcome: "ours", before: undefined };
    const before = await rowAt(slug);
    if (!before) continue;
    if (isOf(before, holder)) {
      // One that it has, or had, needn't be given back if this breaks off.
      const kept = {
        before_publication_id: before.before_publication_id,
        before_drive_id: before.before_drive_id,
      };
      const isNew = isPending && before.is_pending;
      const mine = { ...next, ...kept, is_pending: isNew };
      if (await replace(before, mine)) return { outcome: "ours", before };
      continue;
    }
    const wasFree = await isFree(before);
    if (!wasFree && !(before.is_former && takeOver)) {
      return { outcome: before.is_former ? "former" : "taken" };
    }
    const mine: Row = {
      ...{ slug, ...next },
      ...(!wasFree && {
        before_publication_id: before.publication_id,
        before_drive_id: before.drive_id,
      }),
    };
    if (!(await replace(before, mine))) continue;
    // It can have been finished since it was looked at, and count on its address.
    if (!wasFree || (await isFree(before))) return { outcome: "ours", before };
    const { slug: _, ...back } = before;
    await replace(mine, back);
    return { outcome: "taken" };
  }
  return { outcome: "taken" };
}

/** The publication doesn't have this address, or not any more. */
async function giveUp(row: Row, hadReaders: boolean): Promise<void> {
  const { slug: _, ...rest } = row;
  // It never had it, or nobody can have a link to it there.
  if (row.is_pending || !hadReaders) {
    const before = beforeIn(row);
    if (!before) return drop(row);
    await replace(row, {
      ...{ publication_id: before.publicationId, drive_id: before.driveId },
      ...{ is_former: true, is_pending: false },
      ...{ before_publication_id: null, before_drive_id: null },
    });
    return;
  }
  await replace(row, {
    ...{ ...rest, is_former: true },
    ...{ before_publication_id: null, before_drive_id: null },
  });
}

/** The publication has the address `slug`, so it gives up the others. */
async function giveUpOthers(
  { publicationId }: Holder,
  slug: string,
  hadReaders: boolean,
): Promise<void> {
  const db = await ownTables();
  const rows = await db
    .selectFrom("addresses")
    .selectAll()
    .where("publication_id", "=", publicationId)
    .where("is_former", "=", false)
    .execute();
  for (const row of rows) {
    if (row.slug !== slug) await giveUp(row, hadReaders);
    else if (row.is_pending) {
      const { slug: _, ...rest } = row;
      await replace(row, { ...rest, is_pending: false });
    }
  }
}

/** For a publication that is deleted, or was never finished. */
export async function giveUpAll(publicationId: string): Promise<void> {
  const db = await ownTables();
  await db
    .deleteFrom("addresses")
    .where("publication_id", "=", publicationId)
    .execute();
}

// ── those from before the table ───────────────────────────────────────────

/** Says that two have the same address. The one that was entered keeps it. */
const tellShared = (publicationId: string, slug: string, other: string) =>
  logOnce(
    `Publication ${publicationId}`,
    `publication ${other} has its address "${slug}" as well, and had it first. So the address leads there. An admin of this one has to choose another in its settings`,
  );

async function enter(publication: PublicationDocument): Promise<void> {
  const { slug } = publication.state.global;
  if (!slug) return;
  await requireCurrent(publication);
  const holder = holderOf(publication);
  // It uses the address, whoever had it before.
  const { outcome } = await take(holder, slug, { takeOver: true });
  if (outcome === "ours") {
    // It can have moved away since it was read, and given up what it had then.
    const now = await ifNotGone(holder.publicationId);
    if (now && isPublication(now) && now.state.global.slug !== slug) {
      const row = await rowAt(slug);
      if (row && isOf(row, holder) && !row.is_former) await giveUp(row, false);
    }
    return;
  }
  const other = await rowAt(slug);
  if (other) tellShared(holder.publicationId, slug, other.publication_id);
}

/**
 * Enters the publications that aren't in the table, the oldest first. Nobody may
 * get an address before that. Once all are in, it costs two short queries. One
 * that can't be found is tried again each time. Nobody can tell its address
 * until then, so that one isn't protected yet.
 */
export async function enterMissing(): Promise<void> {
  const db = await ownTables();
  const rows = await db
    .selectFrom("addresses")
    .select("publication_id")
    .where("is_former", "=", false)
    .execute();
  const entered = new Set(rows.map((row) => row.publication_id));
  const missing: PublicationDocument[] = [];
  for (const id of await finishedIds()) {
    if (entered.has(id)) continue;
    try {
      const document = await ifNotGone(id);
      if (!document || !isPublication(document)) continue;
      if (await isDeleted(madeFor(document) ?? "")) continue;
      if (await isInPlace(document)) missing.push(document);
    } catch (error) {
      logOnce(`The address of publication ${id} isn't known yet`, error);
    }
  }
  const age = ({ header }: PublicationDocument) =>
    `${header.createdAtUtcIso} ${header.id}`;
  for (const publication of missing.toSorted((a, b) =>
    age(a) < age(b) ? -1 : 1,
  )) {
    try {
      await enter(publication);
    } catch (error) {
      logOnce(
        `The address of publication ${publication.header.id} isn't known yet`,
        error,
      );
    }
  }
}

/**
 * For the start: gives up what a crash has left. Hold the publication's lock. An
 * address is only given up if the publication certainly doesn't use it.
 */
export async function settleAddress(
  publication: PublicationDocument,
  hadReaders = false,
): Promise<void> {
  const { slug } = publication.state.global;
  if (!slug) return;
  const holder = holderOf(publication);
  const db = await ownTables();
  const rows = await db
    .selectFrom("addresses")
    .select(["slug", "is_pending"])
    .where("publication_id", "=", holder.publicationId)
    .where("is_former", "=", false)
    .execute();
  const [first] = rows;
  if (rows.length === 1 && first.slug === slug && !first.is_pending) return;
  await enter(publication);
  await giveUpOthers(holder, slug, hadReaders);
}

/** What the admins of a publication hear whose address another one has. */
export async function sharedWarning(
  publication: PublicationDocument,
): Promise<string | null> {
  const { slug } = publication.state.global;
  const row = slug ? await rowAt(slug) : undefined;
  if (!row || row.is_former || row.publication_id === publication.header.id) {
    return null;
  }
  return `Another publication on this Switchboard has the address "${slug}", too, and had it first. So it doesn't lead to this one. Choose another address in the settings.`;
}

// ── getting one ───────────────────────────────────────────────────────────

/**
 * The first of these addresses that is free, which the publication has then. For
 * one that is being made. Hold `CREATIONS`.
 */
export async function firstFree(
  holder: Holder,
  slugs: Iterable<string>,
): Promise<string> {
  for (const slug of slugs) {
    const { outcome } = await take(holder, slug);
    if (outcome !== "ours") continue;
    await giveUpOthers(holder, slug, false);
    return slug;
  }
  throw new Error("There is no address left");
}

export interface Move {
  /** Takes an address that led to another publication before. */
  takeOver?: boolean;
  /**
   * Whether anybody can have a link to the present address. It goes on leading to
   * the publication then, and nobody else gets it by accident.
   */
  hadReaders?: boolean;
}

/**
 * Gives the publication another address, which `change` writes into it. Hold the
 * publication's lock. Nobody else's address waits for this.
 */
export async function moveTo(
  publication: PublicationDocument,
  slug: string,
  change: () => Promise<void>,
  { takeOver = false, hadReaders = false }: Move = {},
): Promise<void> {
  const holder = holderOf(publication);
  await enterMissing();
  const taken = await take(holder, slug, { takeOver, isPending: true });
  if (taken.outcome !== "ours") {
    throw taken.outcome === "taken"
      ? problem(
          "SLUG_TAKEN",
          "This address is taken on this Switchboard. Choose another one.",
        )
      : problem(
          "SLUG_USED_BEFORE",
          "Another publication on this Switchboard had this address before, and its old links still lead there. Choose another address, or say that you want this one all the same.",
        );
  }
  try {
    await change();
  } catch (error) {
    // Anything else may still come through, so the next start looks.
    if (isAnswer(error) && slug !== publication.state.global.slug) {
      await undo(holder, slug, taken.before).catch((another: unknown) =>
        logFailure(`Address "${slug}" is still kept`, another),
      );
    }
    throw error;
  }
  try {
    await giveUpOthers(holder, slug, hadReaders);
  } catch (error) {
    // The publication has moved, and the next start does the rest.
    logFailure(
      `An earlier address of publication ${holder.publicationId} is still kept`,
      error,
    );
  }
}

/** Puts back what was there before the publication was entered. */
async function undo(
  holder: Holder,
  slug: string,
  before: Row | undefined,
): Promise<void> {
  const row = await rowAt(slug);
  if (!row || !isOf(row, holder)) return;
  if (!before) return drop(row);
  const { slug: _, ...rest } = before;
  await replace(row, rest);
}
