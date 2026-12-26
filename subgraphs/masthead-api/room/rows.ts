/**
 * The table `room`: which posts a publication has, since when each rests, and
 * whose words it holds. With it a room needn't read thousands of documents after
 * a restart, only those that something can still happen to.
 *
 * A row that says that a post rests has to be right, or nobody would look at the
 * post again. So that is taken back before each change of it, and noted again
 * only by somebody who has read it with nothing changed since.
 */
import { Post } from "../../../document-models/post/index.js";
import type { Authors } from "../../../lib/authors.js";
import { keptTables } from "../accepted.js";
import { withLock } from "../locks.js";
import { driveOf, type PublicationDocument } from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
import type { PostsDB } from "../post-tables.js";

export interface Row {
  postId: string;
  publicationId: string;
  /** -1 while the post is being made. */
  revision: number;
  restsSince: string | null;
  authors: Authors;
  changedBy: string | null;
}

type Listed = Pick<Row, "postId" | "revision" | "restsSince">;
type Stored = PostsDB["room"];

/**
 * How often something has begun to change a post, or has ended, since the start.
 * It only grows, by a number for each post that has changed. That is fine for
 * as long as a Switchboard runs.
 */
const changes = new Map<string, number>();
export const changesOf = (postId: string): number => changes.get(postId) ?? 0;
const count = (postId: string) => changes.set(postId, changesOf(postId) + 1);

/** How many changes of a post are being made right now. */
const underWay = new Map<string, number>();

/** Writes to one row go one after another. */
const inLine = <T>(postId: string, task: () => Promise<T>) =>
  withLock(`room:${postId}`, task);

/**
 * Before a post changes: nobody can say any more that it rests, until the result
 * is called, and also then only somebody who has read it since.
 */
export async function wakeRow(postId: string): Promise<() => void> {
  count(postId);
  underWay.set(postId, (underWay.get(postId) ?? 0) + 1);
  const end = () => {
    count(postId);
    const others = (underWay.get(postId) ?? 1) - 1;
    if (others > 0) underWay.set(postId, others);
    else underWay.delete(postId);
  };
  try {
    const db = await keptTables();
    await inLine(postId, () =>
      db
        .updateTable("room")
        .set({ rests_since: null })
        .where("post_id", "=", postId)
        .where("rests_since", "is not", null)
        .execute(),
    );
  } catch (error) {
    end();
    throw error;
  }
  return end;
}

/** The row of a post of which nothing is known yet. */
const begun = (publicationId: string, postId: string): Stored => ({
  ...{ post_id: postId, publication_id: publicationId, revision: -1 },
  ...{ rests_since: null, authors: "{}", changed_by: null },
});

/** Before a post is made. What comes of it, a room looks up. */
export async function beginRow(
  publicationId: string,
  postId: string,
): Promise<void> {
  const db = await keptTables();
  await db
    .insertInto("room")
    .values(begun(publicationId, postId))
    .onConflict((conflict) => conflict.doNothing())
    .execute();
}

/**
 * Saves what was read of a post. `seen` is what `changesOf` was before it was
 * read, and `before` the row from then.
 */
export async function saveRow(
  { postId, publicationId, revision, restsSince, authors, changedBy }: Row,
  seen: number,
  before: Stored | undefined,
): Promise<void> {
  const row = {
    publication_id: publicationId,
    revision,
    authors: JSON.stringify(authors),
    changed_by: changedBy,
  };
  const isSame =
    before?.revision === revision && before.rests_since === restsSince;
  if (isSame) return;
  const db = await keptTables();
  await inLine(postId, async () => {
    const isStill = changesOf(postId) === seen && !underWay.has(postId);
    const now = { ...row, rests_since: isStill ? restsSince : null };
    await db
      .insertInto("room")
      .values({ post_id: postId, ...now })
      .onConflict((conflict) => conflict.column("post_id").doUpdateSet(now))
      .execute();
  });
}

/** So many documents are looked at, or rows written, at once. */
const PAGE = 100;

/** The posts that hang in the publication's drive, without the table. */
async function postIdsIn(publication: PublicationDocument): Promise<string[]> {
  const { read } = switchboard().client;
  const { id } = publication.header;
  const found: string[] = [];
  let cursor: string | undefined = "0";
  while (cursor !== undefined) {
    const page = await read.getOutgoingRelationshipEdges(
      ...([driveOf(publication), "child", undefined] as const),
      { cursor, limit: PAGE },
    );
    const documents = await read.getMany(
      page.results.map(({ targetId }) => targetId),
    );
    for (const document of documents) {
      const isPost = Post.utils.isDocumentOfType(document);
      if (isPost && document.state.global.publicationId === id) {
        found.push(document.header.id);
      }
    }
    cursor = page.nextCursor;
  }
  return found;
}

/**
 * All posts of a publication. The table is filled once, for a publication from
 * before there was one. Whether they are really ours is checked when they are
 * read.
 */
export async function rowsFor(
  publication: PublicationDocument,
): Promise<Listed[]> {
  const { id } = publication.header;
  const db = await keptTables();
  const filled = await db
    .selectFrom("room_filled")
    .selectAll()
    .where("publication_id", "=", id)
    .executeTakeFirst();
  if (!filled) {
    const ids = await postIdsIn(publication);
    for (let at = 0; at < ids.length; at += PAGE) {
      await db
        .insertInto("room")
        .values(ids.slice(at, at + PAGE).map((postId) => begun(id, postId)))
        .onConflict((conflict) => conflict.doNothing())
        .execute();
    }
    await db
      .insertInto("room_filled")
      .values({ publication_id: id })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
  }
  const rows = await db
    .selectFrom("room")
    .select(["post_id", "revision", "rests_since"])
    .where("publication_id", "=", id)
    .execute();
  return rows.map((row) => ({
    postId: row.post_id,
    revision: row.revision,
    restsSince: row.rests_since,
  }));
}
