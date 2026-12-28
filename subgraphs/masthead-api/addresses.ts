/**
 * One publication for each address on this Switchboard. The table says whose an
 * address is, and nothing else does: a publication that can't be found for a
 * moment keeps its address. The publication itself says which one it uses.
 *
 * An address is entered before a publication gets it, and the one that it had is
 * given up afterwards. So whatever breaks off leaves one too many at most, never
 * one that is missing, and the next start gives that up (`settleAddress`).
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

const holderOf = (publication: PublicationDocument): Holder => ({
  publicationId: publication.header.id,
  driveId: driveOf(publication),
});

/**
 * Which publication has this address, or had it last, for whoever shows
 * something at it. `isFormer` if it has moved away since. Nothing if nobody has.
 * Whether the publication still is there, or is switched on, is another question.
 */
export async function publicationAt(
  { relationalDb }: Parameters<typeof postTables>[0],
  slug: string,
): Promise<(Holder & { isFormer: boolean }) | undefined> {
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
    }
  );
}

/**
 * The publication of every address, for whoever is asked too often to look each
 * time. As `publicationAt` has it.
 */
export async function allAddresses({
  relationalDb,
}: Parameters<typeof postTables>[0]): Promise<Map<string, string>> {
  const db = await postTables({ relationalDb });
  const rows = await db
    .selectFrom("addresses")
    .select(["slug", "publication_id"])
    .execute();
  return new Map(rows.map((row) => [row.slug, row.publication_id]));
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
    .returning("slug")
    .execute();
  return done.length > 0;
}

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
  { publicationId, driveId }: Holder,
  slug: string,
  takeOver = false,
): Promise<Taken> {
  const db = await ownTables();
  const next = {
    publication_id: publicationId,
    drive_id: driveId,
    is_former: false,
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
    const isOurs = before.publication_id === publicationId;
    if (!isOurs && !(before.is_former && takeOver) && !(await isFree(before))) {
      return { outcome: before.is_former ? "former" : "taken" };
    }
    if (await replace(before, next)) return { outcome: "ours", before };
  }
  return { outcome: "taken" };
}

/** The publication has the address `slug`, so it gives up the others. */
async function giveUpOthers(
  { publicationId }: Holder,
  slug: string,
  hadReaders: boolean,
): Promise<void> {
  const db = await ownTables();
  if (hadReaders) {
    await db
      .updateTable("addresses")
      .set({ is_former: true })
      .where("publication_id", "=", publicationId)
      .where("slug", "!=", slug)
      .execute();
    return;
  }
  await db
    .deleteFrom("addresses")
    .where("publication_id", "=", publicationId)
    .where("slug", "!=", slug)
    .where("is_former", "=", false)
    .execute();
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
  const { outcome } = await take(holder, slug, true);
  if (outcome === "ours") return;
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
    .select("slug")
    .where("publication_id", "=", holder.publicationId)
    .where("is_former", "=", false)
    .execute();
  if (rows.length === 1 && rows[0].slug === slug) return;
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
  const taken = await take(holder, slug, takeOver);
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
  { publicationId, driveId }: Holder,
  slug: string,
  before: Row | undefined,
): Promise<void> {
  if (before) {
    const { slug: _, ...rest } = before;
    const now = { slug, publication_id: publicationId, drive_id: driveId };
    await replace({ ...now, is_former: false }, rest);
    return;
  }
  const db = await ownTables();
  await db
    .deleteFrom("addresses")
    .where("slug", "=", slug)
    .where("publication_id", "=", publicationId)
    .execute();
}
