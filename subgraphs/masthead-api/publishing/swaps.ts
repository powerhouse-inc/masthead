/**
 * Swaps of two posts' times that a crash has cut in half. The first post has the
 * second one's time then, and the second one still has it, too: both would go
 * out at once. The table `swaps` of `schedule.ts` tells such pairs.
 *
 * Whoever pressed wanted both changes, so the second one is made here. Where
 * that isn't certain any more, both posts wait for a person.
 */
import type { GlobalStateOf } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { publicationLock, settle as settleSlots } from "../access.js";
import { note, takenBy } from "../claims.js";
import { logFailure } from "../errors.js";
import { withLock } from "../locks.js";
import { madeFor } from "../permissions/create.js";
import {
  driveOf,
  findPublication,
  isPostOf,
  type DriveId,
  type PublicationDocument,
} from "../permissions/find.js";
import { switchboard } from "../permissions/switchboard.js";
import type { PostDocument } from "../post-access.js";
import type { PostsDB, PostTables } from "../post-tables.js";
import { requireSettled } from "../replans.js";
import { together } from "../room/news.js";
import { write } from "../writes.js";
import { MOVING_BACK } from "./words.js";

type Schedule = GlobalStateOf<typeof Post>["schedule"];
type Swap = PostsDB["swaps"];

export type Settled = { isDone: true } | { isDone: false; reason: string };

const HALF =
  "The times of this post and another one were being swapped when the Switchboard stopped, and now both have the same. Neither goes out like this: give both their times again.";

const isSame = (one: Schedule, other: Schedule) =>
  one?.slotAt === other?.slotAt && one?.slotId === other?.slotId;

async function postOf(
  id: string,
  publication: PublicationDocument,
): Promise<PostDocument | undefined> {
  const [found] = await switchboard().client.read.getMany([id]);
  return Post.utils.isDocumentOfType(found) &&
    (await isPostOf(found, publication))
    ? found
    : undefined;
}

const isFixed = ({ state }: PostDocument) =>
  ["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(state.global.status);

/** Makes the second change, or says why nobody can tell. */
async function settle(
  db: PostTables,
  swap: Swap,
  publication: PublicationDocument,
): Promise<Settled | undefined> {
  const [first, second] = [swap.first, swap.second].map(
    (time) => JSON.parse(time) as Schedule,
  );
  const [a, b] = await Promise.all(
    [swap.post_a, swap.post_b].map((id) => postOf(id, publication)),
  );
  const over = () =>
    db
      .deleteFrom("swaps")
      .where("post_a", "=", swap.post_a)
      .where("post_b", "=", swap.post_b)
      .execute();
  const isHalf =
    a !== undefined &&
    b !== undefined &&
    isSame(a.state.global.schedule, second) &&
    isSame(b.state.global.schedule, second) &&
    !isSame(first, second);
  if (!isHalf) {
    // Not begun, done, or somebody has given one of them another time since.
    await over();
    return undefined;
  }
  // Without a time, nothing goes out twice.
  if (second === null) {
    await over();
    return undefined;
  }
  if (isFixed(b)) return { isDone: false, reason: HALF };
  const driveId = driveOf(publication);
  try {
    // One of these times may be taken back in a moment.
    const about = { postIds: [swap.post_a, swap.post_b] };
    requireSettled(driveId, { ...about, slotAt: first?.slotAt });
  } catch {
    return { isDone: false, reason: MOVING_BACK };
  }
  const who = { by: { id: swap.by_id }, at: new Date().toISOString() };
  if (first) {
    const claim = {
      publicationId: publication.header.id,
      kind: "slot" as const,
      value: first.slotAt,
      postId: swap.post_b,
    };
    const counts = ({ schedule }: { schedule: Schedule }) =>
      first.slotId !== null || schedule?.slotId != null;
    if (await takenBy(db, claim, [swap.post_a], counts)) {
      return { isDone: false, reason: HALF };
    }
    await note(db, claim);
  }
  const { client: clients } = switchboard();
  const step = first
    ? Post.actions.schedule({ ...first, ...who })
    : Post.actions.unschedule(who);
  await together(driveId, [swap.post_a, swap.post_b], () =>
    write({ clients }, Post, b, [step]),
  );
  await over();
  return { isDone: true };
}

/** For one post that is due. Hold its publication's lock. */
export async function settleSwap(
  db: PostTables,
  postId: string,
  publication: PublicationDocument,
): Promise<Settled | undefined> {
  const rows = await db
    .selectFrom("swaps")
    .selectAll()
    .where((eb) =>
      eb.or([eb("post_a", "=", postId), eb("post_b", "=", postId)]),
    )
    .execute();
  let settled: Settled | undefined;
  for (const row of rows) {
    const one = await settle(db, row, publication);
    if (one?.isDone === false) return one;
    settled ??= one;
  }
  return settled;
}

/** For the start: the calendar is right again before any of them is due. */
export async function settleSwaps(db: PostTables): Promise<void> {
  const rows = await db.selectFrom("swaps").selectAll().execute();
  for (const row of rows) {
    try {
      const { read } = switchboard().client;
      const post = (await read.getMany([row.post_a])).at(0);
      const driveId = post && (madeFor(post) as DriveId | undefined);
      if (!driveId) continue;
      await settleSlots(driveId, true);
      await withLock(publicationLock(driveId), async () => {
        const publication = await findPublication(driveId);
        if (publication) await settle(db, row, publication);
      });
    } catch (error) {
      // It is tried again before either of the two goes out.
      logFailure("A swap of times couldn't be finished yet", error);
    }
  }
}
