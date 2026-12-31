/**
 * A change of the slots writes one document after the other: each post that
 * moves, and the publication last. What it is about to do is noted before the
 * first of them. If it breaks off, the posts are put back, at once or after the
 * next start, before anybody else changes something there. Once the publication
 * has the new slots, all of it is done.
 *
 * If a post can't be put back, that is tried again and again. Until it is done,
 * nobody can change what belongs to it: `requireSettled`. Everything else goes
 * on.
 */
import type { GlobalStateOf } from "document-model";
import { Post } from "../../document-models/post/index.js";
import type { Publication } from "../../document-models/publication/index.js";
import { clockOf } from "../../lib/planned.js";
import { ownTables } from "./accepted.js";
import { logFailure, problem } from "./errors.js";
import { withLock } from "./locks.js";
import { ifNotGone, requireCurrent } from "./permissions/by-id.js";
import {
  driveOf,
  findPublication,
  type DriveId,
  type PublicationDocument,
} from "./permissions/find.js";
import { switchboard } from "./permissions/switchboard.js";
import type { PostDocument } from "./post-access.js";
import { together } from "./room/news.js";
import { write } from "./writes.js";

type PostState = GlobalStateOf<typeof Post>;
type Schedule = NonNullable<PostState["schedule"]>;
type PublicationState = GlobalStateOf<typeof Publication>;

/** A post that moves, and its time before and after. */
export interface Move {
  postId: string;
  from: Schedule;
  to: Schedule;
}

/** All that says when slots fall, in one form that can be compared. */
export function clockText(
  publication: Pick<PublicationState, "slots" | "timezone">,
): string {
  const { slots, timezone } = clockOf(publication);
  const rows = slots.map(({ id, weekday, time }) => [id, weekday, time]);
  return JSON.stringify([timezone, rows.map((row) => row.join(" ")).sort()]);
}

// ── the posts ─────────────────────────────────────────────────────────────

/**
 * The post, if it has this time. Something else may have happened to it, and
 * that is for certain: refuses while the reactor can't find the post, or shows
 * it as it was a while ago.
 */
async function postAt(
  postId: string,
  { slotAt, slotId }: Schedule,
): Promise<PostDocument | undefined> {
  const post = await ifNotGone(postId);
  if (!Post.utils.isDocumentOfType(post)) return undefined;
  await requireCurrent(post);
  const { schedule } = post.state.global;
  const isThere =
    schedule?.slotAt === slotAt &&
    (schedule.slotId ?? null) === (slotId ?? null);
  return isThere ? post : undefined;
}

/** Gives the post another time, as the Switchboard, for this person. */
const giveTime = (
  post: PostDocument,
  { slotAt, slotId }: Schedule,
  by: string,
): Promise<void> =>
  write({ clients: switchboard().client }, Post, post, [
    Post.actions.schedule({
      ...{ slotAt, slotId, by: { id: by } },
      at: new Date().toISOString(),
    }),
  ]);

/** Nobody can give a post another time any more. */
const FIXED: PostState["status"][] = ["PUBLISHING", "PUBLISHED", "ARCHIVED"];

/**
 * Puts back every post that it can, also if one of them fails. Throws in the
 * end if one did. One that is going out stays, and admins are told which.
 */
async function putBack(
  publicationId: string,
  moves: readonly Move[],
  by: string,
): Promise<void> {
  const failures: unknown[] = [];
  for (const { postId, from, to } of moves) {
    try {
      const post = await postAt(postId, to);
      if (!post) continue;
      if (FIXED.includes(post.state.global.status)) {
        await noteLeft(publicationId, post, to);
      } else await giveTime(post, from, by);
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new Error(`${failures.length} of ${moves.length} posts failed`, {
      cause: failures[0],
    });
  }
}

// ── what is known of a drive ──────────────────────────────────────────────

/** The drives where nothing is left to finish, as far as is known here. */
const settled = new Set<DriveId>();

/** Where something is, though it was tried. */
const broken = new Map<
  DriveId,
  {
    /** Null if not even the note could be read. */
    moves: readonly Move[] | null;
    since: number;
    triedAt: number;
  }
>();

function isSettled(driveId: DriveId): void {
  settled.add(driveId);
  broken.delete(driveId);
}

function isBroken(driveId: DriveId, moves: readonly Move[] | null): void {
  settled.delete(driveId);
  const now = Date.now();
  const { since = now } = broken.get(driveId) ?? {};
  broken.set(driveId, { moves, since, triedAt: now });
}

/** For tests: forgets it, as a restart does. */
export function forgetSettled(): void {
  settled.clear();
  broken.clear();
  left.clear();
}

/**
 * Refuses what belongs to a change of the slots that couldn't be put right yet.
 * Without `about` that is the slots and the time zone; otherwise the times of
 * its posts, those they had and those they were to get. Hold the publication's
 * lock.
 */
export function requireSettled(
  driveId: DriveId,
  about?: { postIds?: readonly string[]; slotAt?: string },
): void {
  if (settled.has(driveId)) return;
  const moves = broken.get(driveId)?.moves;
  const isApart =
    about &&
    moves?.every(
      ({ postId, from, to }) =>
        !about.postIds?.includes(postId) &&
        about.slotAt !== from.slotAt &&
        about.slotAt !== to.slotAt,
    );
  if (isApart) return;
  throw problem(
    "BUSY",
    "A change of the slots broke off, and Masthead hasn't put all of its posts back yet. Until then slots, the time zone and the times of these posts can't change. Nothing was changed. Try again in a moment. If that doesn't help, ask whoever looks after your workspace to look at Masthead's log.",
  );
}

/**
 * Whether the post may have its time only until a change of the slots is taken
 * back, so that it must not go by that. Hold the publication's lock, and call
 * `settle` before that.
 */
export function mayMoveBack(
  driveId: DriveId,
  postId: string,
  slotAt: string,
): boolean {
  if (settled.has(driveId)) return false;
  const moves = broken.get(driveId)?.moves;
  // Not even the note could be read.
  if (!moves) return true;
  return moves.some((one) => one.postId === postId && one.to.slotAt === slotAt);
}

// ── the change ────────────────────────────────────────────────────────────

/**
 * Moves the posts, and then changes the publication with `change`, all of it or
 * nothing. `after` is what the publication's clock is once it is done. Hold the
 * publication's lock alone.
 */
export async function moveAll(
  driveId: DriveId,
  publication: PublicationDocument,
  { moves, after, by }: { moves: readonly Move[]; after: string; by: string },
  change: () => Promise<void>,
): Promise<void> {
  const { id } = publication.header;
  if (moves.length === 0) return change();
  const end = { isPutRight: false };
  try {
    const db = await ownTables();
    await db
      .insertInto("replans")
      .values({
        ...{ publication_id: id, by_id: by, clock: after },
        moves: JSON.stringify(moves),
      })
      .execute();
    await together(
      driveId,
      [id, ...moves.map(({ postId }) => postId)],
      async () => {
        try {
          for (const { postId, from, to } of moves) {
            const post = await postAt(postId, from);
            if (post) await giveTime(post, to, by);
          }
          await change();
        } catch (error) {
          end.isPutRight = true;
          if (!(await tryPutRight(driveId, true))) throw error;
        }
      },
    );
  } catch (error) {
    // Nothing has moved, or it is known already how that ended.
    if (!end.isPutRight) isBroken(driveId, moves);
    throw error;
  }
  if (!end.isPutRight) await forget(driveId, id, moves);
}

/** All is done, or put back. If the note stays, the next one takes it away. */
async function forget(
  driveId: DriveId,
  publicationId: string,
  moves: readonly Move[],
): Promise<void> {
  try {
    const db = await ownTables();
    await db
      .deleteFrom("replans")
      .where("publication_id", "=", publicationId)
      .execute();
    isSettled(driveId);
  } catch (error) {
    logFailure(`A note about the slots of drive ${driveId} stays`, error);
    isBroken(driveId, moves);
  }
}

/**
 * Finishes what is noted for a publication, if anything is: puts the posts back,
 * unless the publication has the new slots, which came last. Says whether it
 * had.
 */
async function putRight(
  driveId: DriveId,
  /** Whether nobody sees the posts until this is over. */
  isTogether: boolean,
): Promise<boolean> {
  const publication = await findPublication(driveId);
  // There is none, or it can't be found for a moment: that settles nothing.
  if (!publication) return false;
  const db = await ownTables();
  const row = await db
    .selectFrom("replans")
    .selectAll()
    .where("publication_id", "=", publication.header.id)
    .executeTakeFirst();
  if (!row) {
    isSettled(driveId);
    return false;
  }
  const moves = JSON.parse(row.moves) as Move[];
  isBroken(driveId, moves);
  const { id } = publication.header;
  // An earlier state of it would have the old slots, or once more the new ones.
  await requireCurrent(publication);
  // Not by its revision: that goes up with every change of anything.
  const isDone = clockText(publication.state.global) === row.clock;
  if (!isDone) {
    const back = () => putBack(id, moves, row.by_id);
    const ids = moves.map(({ postId }) => postId);
    await (isTogether ? back() : together(driveId, ids, back));
  }
  await forget(driveId, id, moves);
  return isDone;
}

/** The same, and a failure is only logged: it is tried again. */
async function tryPutRight(
  driveId: DriveId,
  isTogether: boolean,
): Promise<boolean> {
  try {
    return await putRight(driveId, isTogether);
  } catch (error) {
    const { cause = error } = error as Error;
    logFailure(`The posts of drive ${driveId} aren't put back yet`, cause);
    isBroken(driveId, broken.get(driveId)?.moves ?? null);
    return false;
  }
}

/** So long after a failure, whoever only reads doesn't try again. */
const AGAIN_MS = 10_000;

/**
 * Call it before anything else happens in a publication, without a lock. It does
 * something only once after each start, and after a failure. If it can't, the
 * publication is used all the same, but for what `requireSettled` refuses.
 */
export async function settleReplan(
  driveId: DriveId,
  lock: string,
  /** Whether it is tried again at once, for somebody who may need it. */
  isNeeded: boolean,
): Promise<void> {
  const canWait = () => {
    if (settled.has(driveId)) return true;
    const { triedAt = -Infinity } = broken.get(driveId) ?? {};
    return !isNeeded && Date.now() - triedAt < AGAIN_MS;
  };
  if (canWait()) return;
  await withLock(lock, async () => {
    if (!canWait()) await tryPutRight(driveId, false);
  });
}

/** So long, a change that isn't put right is nobody's trouble. */
const BROKEN_IS_NEWS = 5 * 60_000;

/** For admins: that a change of the slots isn't put right for a while already. */
export function brokenWarning(publication: PublicationDocument): string | null {
  const { since = Infinity } = broken.get(driveOf(publication)) ?? {};
  if (Date.now() - since < BROKEN_IS_NEWS) return null;
  return "A change of the slots broke off, and Masthead hasn't put all of its posts back yet. Until then slots, the time zone and the times of these posts can't change, and none of them goes out at a time that it only got by that change. Masthead tries again all the time. If this lasts, ask whoever looks after your workspace to look at Masthead's log.";
}

// ── what stayed where it was ──────────────────────────────────────────────

/** So long admins are told. */
const TOLD_MS = 7 * 24 * 60 * 60_000;

interface Left {
  title: string;
  slot_at: string;
  noted_at: string;
}

/** By publication, so that not every question of a page asks the table. */
const left = new Map<string, Promise<Left[]>>();

async function noteLeft(
  publicationId: string,
  { header, state }: PostDocument,
  { slotAt }: Schedule,
): Promise<void> {
  const db = await ownTables();
  const note = {
    ...{ title: state.global.title, slot_at: slotAt },
    noted_at: new Date().toISOString(),
  };
  await db
    .insertInto("left_behind")
    .values({ post_id: header.id, publication_id: publicationId, ...note })
    // It can stay behind a second time, and admins hear of that as well.
    .onConflict((conflict) => conflict.column("post_id").doUpdateSet(note))
    .execute();
  left.delete(publicationId);
}

async function readLeft(publicationId: string): Promise<Left[]> {
  const db = await ownTables();
  return db
    .selectFrom("left_behind")
    .select(["title", "slot_at", "noted_at"])
    .where("publication_id", "=", publicationId)
    .orderBy("slot_at")
    .execute();
}

/**
 * For admins: which posts have kept a time that no slot has, because they were
 * going out when a change of the slots was taken back. Null if there are none.
 */
export async function leftWarning({
  header: { id },
  state,
}: PublicationDocument): Promise<string | null> {
  const reading = left.get(id) ?? readLeft(id);
  left.set(id, reading);
  let all: Left[];
  try {
    all = await reading;
  } catch (error) {
    // The next one tries again, and the page works without it.
    left.delete(id);
    logFailure("Which posts kept their times couldn't be read", error);
    return null;
  }
  const told = all.filter(
    ({ noted_at }) => Date.now() - Date.parse(noted_at) < TOLD_MS,
  );
  if (told.length === 0) return null;
  const { timezone: timeZone } = clockOf(state.global);
  const day = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone });
  const time = new Intl.DateTimeFormat("en-GB", {
    ...({ timeStyle: "short", timeZone } as const),
  });
  const posts = told.map(({ title, slot_at }) => {
    const at = new Date(slot_at);
    const name = title.trim() ? `“${title.trim()}”` : "A post without a title";
    return `${name} (${day.format(at)} at ${time.format(at)})`;
  });
  return `A change of the slots broke off and was taken back. What was going out already has kept its new time: ${posts.join(", ")}.`;
}
