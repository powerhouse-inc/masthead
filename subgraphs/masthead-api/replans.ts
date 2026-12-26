/**
 * A change of the slots writes one document after the other: each post that
 * moves, and the publication last. What it is about to do is noted before the
 * first of them. If it breaks off, the posts are put back, at once or after the
 * next start, before anybody else changes something there. Once the publication
 * has changed, all of it is done.
 */
import type { GlobalStateOf } from "document-model";
import { Post } from "../../document-models/post/index.js";
import { keptTables } from "./accepted.js";
import { logFailure } from "./errors.js";
import { withLock } from "./locks.js";
import {
  findPublication,
  type DriveId,
  type PublicationDocument,
} from "./permissions/find.js";
import { switchboard } from "./permissions/switchboard.js";
import { together } from "./room/news.js";
import { write } from "./writes.js";

type Schedule = NonNullable<GlobalStateOf<typeof Post>["schedule"]>;

/** A post that moves, and its time before and after. */
export interface Move {
  postId: string;
  from: Schedule;
  to: Schedule;
}

const isAt = (
  schedule: Schedule | null | undefined,
  { slotAt, slotId }: Schedule,
) =>
  schedule?.slotAt === slotAt && (schedule.slotId ?? null) === (slotId ?? null);

/** Gives the post another time, as the Switchboard, for this person. */
async function giveTime(
  postId: string,
  from: Schedule,
  to: Schedule,
  by: string,
): Promise<void> {
  const { client } = switchboard();
  const [post] = await client.read.getMany([postId]);
  if (!Post.utils.isDocumentOfType(post)) {
    throw new Error(`Post ${postId} can't be read`);
  }
  // Moved already, or something else has happened to it since.
  if (!isAt(post.state.global.schedule, from)) return;
  await write({ clients: client }, Post, post, [
    Post.actions.schedule({
      ...{ slotAt: to.slotAt, slotId: to.slotId },
      ...{ by: { id: by }, at: new Date().toISOString() },
    }),
  ]);
}

/**
 * Moves the posts, and then changes the publication with `change`, all of it or
 * nothing. Hold the publication's lock alone.
 */
export async function moveAll(
  driveId: DriveId,
  publication: PublicationDocument,
  moves: readonly Move[],
  by: string,
  change: () => Promise<void>,
): Promise<void> {
  const { id } = publication.header;
  if (moves.length === 0) return change();
  const db = await keptTables();
  await db
    .insertInto("replans")
    .values({
      ...{ publication_id: id, by_id: by, moves: JSON.stringify(moves) },
      revision: publication.header.revision.global,
    })
    .execute();
  await together(
    driveId,
    [id, ...moves.map(({ postId }) => postId)],
    async () => {
      try {
        for (const { postId, from, to } of moves) {
          await giveTime(postId, from, to, by);
        }
        await change();
      } catch (error) {
        settled.delete(driveId);
        if (await putRight(driveId, true)) return;
        throw error;
      }
      await forget(id);
    },
  );
}

const forget = async (publicationId: string) => {
  const db = await keptTables();
  await db
    .deleteFrom("replans")
    .where("publication_id", "=", publicationId)
    .execute();
};

/**
 * Finishes what is noted for a publication, if anything is: puts the posts back,
 * unless the publication has changed, which came last. Says whether it had.
 */
async function putRight(
  driveId: DriveId,
  /** Whether nobody sees the posts until this is over. */
  isTogether: boolean,
): Promise<boolean> {
  const publication = await findPublication(driveId);
  if (!publication) return false;
  const { id, revision } = publication.header;
  const db = await keptTables();
  const row = await db
    .selectFrom("replans")
    .selectAll()
    .where("publication_id", "=", id)
    .executeTakeFirst();
  if (!row) return false;
  const isDone = revision.global > row.revision;
  if (!isDone) {
    const moves = JSON.parse(row.moves) as Move[];
    const back = async () => {
      for (const { postId, from, to } of moves) {
        await giveTime(postId, to, from, row.by_id);
      }
    };
    const ids = moves.map(({ postId }) => postId);
    await (isTogether ? back() : together(driveId, ids, back));
  }
  await forget(id);
  settled.add(driveId);
  return isDone;
}

/** The drives where nothing is left to finish, as far as is known here. */
const settled = new Set<DriveId>();

/** For tests: forgets it, as a restart does. */
export const forgetSettled = (): void => settled.clear();

/**
 * Call it before anything else happens in a publication, without a lock. It does
 * something only once after each start, and after a failure. If it can't, the
 * publication is used all the same, and the next one tries again.
 */
export async function settleReplan(
  driveId: DriveId,
  lock: string,
): Promise<void> {
  if (settled.has(driveId)) return;
  await withLock(lock, async () => {
    if (settled.has(driveId)) return;
    try {
      await putRight(driveId, false);
      settled.add(driveId);
    } catch (error) {
      logFailure(`The posts of drive ${driveId} aren't put back yet`, error);
    }
  });
}
