/**
 * When posts go out. The Switchboard signs this and not a person: only the API
 * can see that a slot's time holds one post. So the API also checks who asks.
 */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph, type ActionOf, type GlobalStateOf } from "document-model";
import { approvalState } from "../../document-models/post/approval.js";
import { Post } from "../../document-models/post/index.js";
import {
  AlreadyPublishing,
  NotApproved,
} from "../../document-models/post/v1/errors.js";
import type { Publication } from "../../document-models/publication/index.js";
import { rulesOf } from "../../lib/publication.js";
import { slotTimes } from "../../lib/slots.js";
import { requireRole } from "./access.js";
import { note, takenBy } from "./claims.js";
import { logFailure, problem, refusal } from "./errors.js";
import {
  changed,
  POST_ID,
  requirePost,
  withPosts,
  type Asking,
  type AtPost,
} from "./post-access.js";
import { POST_WORDS } from "./post-errors.js";
import { postTables, type PostTables } from "./post-tables.js";
import { requireTurnedOn, wake } from "./publishing/runtime.js";
import { requireReady } from "./ready.js";
import { requireSettled } from "./replans.js";
import { together } from "./room/news.js";
import { MastheadPostChange, MastheadSeenTimesInput } from "./schema.js";
import { now } from "./shared.js";
import { nextDate, rehearse, write } from "./writes.js";

const { actions } = Post;
type Schedule = GlobalStateOf<typeof Post>["schedule"];

/** A time, and the weekly slot it is from, if any. */
export interface Time {
  slotAt: string;
  slotId?: string | null;
}

/** In the one form that is stored and compared. */
const inOneForm = (time: string) => new Date(time).toISOString();

const timeOf = ({ post }: AtPost): Schedule => post.state.global.schedule;

const scheduled = ({ slotAt, slotId }: Time, { actor }: AtPost) =>
  actions.schedule({
    slotAt: inOneForm(slotAt),
    slotId,
    by: { id: actor.id },
    at: now(),
  });

const unscheduled = ({ actor }: AtPost) =>
  actions.unschedule({ by: { id: actor.id }, at: now() });

const isAt = (schedule: Schedule, { slotAt, slotId = null }: Time) =>
  schedule?.slotAt === inOneForm(slotAt) && schedule.slotId === slotId;

// ── the checks ────────────────────────────────────────────────────────────

/** Whether anything can go out at this time: it is to come, and the slot's. */
export function requireTime(
  { slotAt, slotId }: Time,
  { slots, timezone }: GlobalStateOf<typeof Publication>,
): void {
  const from = new Date(slotAt);
  if (from.getTime() <= Date.now()) {
    throw problem("INVALID", "This time has passed. Choose a later one.");
  }
  if (slotId == null) return;
  const to = new Date(from.getTime() + 1);
  const falls = slotTimes(slots, timezone ?? "UTC", from, to);
  if (falls.some((time) => time.slotId === slotId)) return;
  throw problem(
    "INVALID",
    "The weekly slot doesn't fall on this time any more. Choose a new time.",
  );
}

/**
 * Checks that the post can have the time, and notes that it is about to get it.
 * The time of a slot holds one post, whether that names the slot or whoever
 * comes later does. Posts that all name none can go out together.
 *
 * Hold the publication's lock until it has it. Posts in `apart` don't count.
 */
async function reserve(
  db: PostTables,
  { drive, post, publication }: AtPost,
  time: Time,
  apart: readonly string[] = [],
): Promise<void> {
  requireTime(time, publication.state.global);
  requireSettled(drive.id, { slotAt: inOneForm(time.slotAt) });
  const claim = {
    publicationId: publication.header.id,
    kind: "slot" as const,
    value: inOneForm(time.slotAt),
    postId: post.header.id,
  };
  const namesSlot = time.slotId != null;
  const other = await takenBy(
    db,
    claim,
    apart,
    ({ schedule }) => namesSlot || schedule?.slotId != null,
  );
  if (other !== undefined) {
    throw problem(
      "SLOT_TAKEN",
      namesSlot
        ? "Another post has this slot now. Choose another one."
        : "Another post has the weekly slot at this time. Choose another time.",
      { postId: other },
    );
  }
  await note(db, claim);
}

// ── the changes ───────────────────────────────────────────────────────────

type PostAction = ActionOf<typeof Post>;

const change = ({ request }: Asking, { post }: AtPost, action: PostAction) =>
  write(request, Post, post, [action]);

/**
 * Gives the post the time, for somebody who may do that. Hold the locks of the
 * publication and the post.
 */
export async function take(
  asking: Asking,
  at: AtPost,
  time: Time,
): Promise<void> {
  if (isAt(timeOf(at), time)) return;
  const action = scheduled(time, at);
  rehearse(Post, at.post, [action]);
  await reserve(await postTables(asking.subgraph), at, time);
  await change(asking, at, action);
}

const changedFrom = (asking: Asking, { post }: AtPost) =>
  changed(asking, post.header.id, post.state.global.contentRevision);

/** Runs the task for an editor, while the post and its publication stand still. */
const asEditor = (
  call: Asking & { args: { postId: string } },
  task: (at: AtPost) => Promise<void>,
) =>
  withPosts(call, [call.args.postId], "publication", async ([at]) => {
    requireRole(at, "schedule");
    requireSettled(at.drive.id, { postIds: [call.args.postId] });
    await task(at);
    return changedFrom(call, at);
  });

async function publishNow(asking: Asking, at: AtPost): Promise<void> {
  const publication = at.publication.state.global;
  const post = at.post.state.global;
  if (post.status === "PUBLISHING" || post.status === "PUBLISHED") {
    throw refusal(new AlreadyPublishing(), POST_WORDS);
  }
  const { approved } = approvalState(post, rulesOf(publication));
  if (post.status !== "APPROVED" || !approved) {
    throw refusal(new NotApproved(), POST_WORDS);
  }
  requireReady(post, publication);
  // Not before the approval, whose sender's clock may be a little fast.
  const slotAt = new Date(nextDate(at.post)).toISOString();
  await change(asking, at, scheduled({ slotAt }, at));
}

interface Swap extends Asking {
  args: {
    postA: string;
    postB: string;
    seen?: { a?: string | null; b?: string | null } | null;
  };
}

const given = (at: AtPost, time: Schedule) =>
  time ? scheduled(time, at) : unscheduled(at);

const isSame = (one: Schedule, other: Schedule) =>
  one?.slotAt === other?.slotAt && one?.slotId === other?.slotId;

/** Two posts and the times that they had when their swap began. */
type Trade = [a: AtPost, b: AtPost, first: Schedule, second: Schedule];

/**
 * The times change hands together. If the second change fails, so does the
 * first. What a crash leaves in between is noted, so that the same call can
 * finish it.
 */
const swap = (call: Swap) => {
  const { postA, postB } = call.args;
  return withPosts(call, [postA, postB], "publication", ([a, b]) =>
    // Nobody sees one of them with the other's time already.
    together(a.drive.id, [postA, postB], () => exchange(call, a, b)),
  );
};

async function exchange(call: Swap, a: AtPost, b: AtPost) {
  const { postA, postB, seen } = call.args;
  requireRole(a, "schedule");
  requireSettled(a.drive.id, { postIds: [postA, postB] });
  const [first, second] = [timeOf(a), timeOf(b)];
  const db = await postTables(call.subgraph);
  if (postA === postB || !(first || second || seen?.a || seen?.b)) {
    throw problem(
      "INVALID",
      "Neither post has a time that the other one could get. Choose one first.",
    );
  }
  if (seen) {
    const isFrom = (schedule: Schedule, time?: string | null) =>
      (schedule?.slotAt ?? null) === (time ? inOneForm(time) : null);
    const begun = await swapOf(db, postA, postB);
    if (
      begun &&
      isFrom(begun.first, seen.a) &&
      isFrom(begun.second, seen.b) &&
      isSame(first, begun.second) &&
      isSame(second, begun.second)
    ) {
      // Only the first change was made.
      if (begun.first) await reserve(db, b, begun.first, [postA, postB]);
      await change(call, b, given(b, begun.first));
    }
    // Otherwise somebody has pressed twice, and it would trade them back.
    else if (!isFrom(first, seen.b) || !isFrom(second, seen.a)) {
      if (!isFrom(first, seen.a) || !isFrom(second, seen.b)) {
        throw problem(
          "REFUSED",
          "One of the posts has got another time meanwhile. Look at both again.",
        );
      }
      await trade(call, db, [a, b, first, second]);
    }
  } else await trade(call, db, [a, b, first, second]);
  await db
    .deleteFrom("swaps")
    .where("post_a", "=", postA)
    .where("post_b", "=", postB)
    .execute();
  return Promise.all([changedFrom(call, a), changedFrom(call, b)]);
}

/** The swap of the two that has begun last, if it isn't over. */
async function swapOf(db: PostTables, postA: string, postB: string) {
  const row = await db
    .selectFrom("swaps")
    .select(["first", "second"])
    .where("post_a", "=", postA)
    .where("post_b", "=", postB)
    .executeTakeFirst();
  return (
    row && {
      first: JSON.parse(row.first) as Schedule,
      second: JSON.parse(row.second) as Schedule,
    }
  );
}

async function trade(
  call: Asking,
  db: PostTables,
  [a, b, first, second]: Trade,
): Promise<void> {
  const [postA, postB] = [a.post.header.id, b.post.header.id];
  for (const [at, time] of [
    [a, second],
    [b, first],
  ] as const) {
    rehearse(Post, at.post, [given(at, time)]);
    if (time) await reserve(db, at, time, [postA, postB]);
  }
  const times = {
    first: JSON.stringify(first),
    second: JSON.stringify(second),
    by_id: a.actor.id,
  };
  await db
    .insertInto("swaps")
    .values({ post_a: postA, post_b: postB, ...times })
    .onConflict((conflict) =>
      conflict.columns(["post_a", "post_b"]).doUpdateSet(times),
    )
    .execute();
  await change(call, a, given(a, second));
  try {
    await change(call, b, given(b, first));
  } catch (error) {
    try {
      const back = await requirePost(call, postA);
      await change(call, back, given(back, first));
    } catch (again) {
      logFailure(`Posts ${postA} and ${postB} have the same time now`, again);
    }
    throw error;
  }
}

/**
 * Gives the answer, and has the publisher look at the posts: one goes out now,
 * or what held it back is over.
 */
async function wakened<T>(postIds: string[], task: Promise<T>): Promise<T> {
  const answer = await task;
  for (const postId of postIds) wake(postId);
  return answer;
}

// ── GraphQL ───────────────────────────────────────────────────────────────

export const scheduleEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadSchedule", {
    description:
      "Sets when a post goes out. It may be approved until then. The time of a weekly slot holds one post: `SLOT_TAKEN` comes with its `postId`. Posts that all name no slot can share a time.",
    args: {
      postId: POST_ID,
      slotAt: ph.DateTime({ required: true }),
      slotId: ph.OID({ description: "The weekly slot that the time is from." }),
    },
    type: ph.ref(MastheadPostChange, { required: true }),
    resolve: (call) =>
      wakened(
        [call.args.postId],
        asEditor(call, (at) => take(call, at, call.args)),
      ),
  }),

  schema.mutation("mastheadUnschedule", {
    description: "Takes a post's time away. It stays as it is otherwise.",
    args: { postId: POST_ID },
    type: ph.ref(MastheadPostChange, { required: true }),
    resolve: (call) =>
      wakened(
        [call.args.postId],
        asEditor(call, async (at) => {
          if (timeOf(at)) await change(call, at, unscheduled(at));
        }),
      ),
  }),

  schema.mutation("mastheadPublishNow", {
    description:
      "Gives an approved post without problems the time that it is now. It goes out within seconds.",
    args: { postId: POST_ID },
    type: ph.ref(MastheadPostChange, { required: true }),
    resolve: (call) =>
      wakened(
        [call.args.postId],
        asEditor(call, (at) => {
          requireTurnedOn();
          return publishNow(call, at);
        }),
      ),
  }),

  schema.mutation("mastheadSwapSlots", {
    description:
      "Two posts trade their times, both or neither. If one has none, it gets the other's.",
    args: {
      postA: POST_ID,
      postB: POST_ID,
      seen: ph.ref(MastheadSeenTimesInput, {
        description:
          "The times that the caller sees. With them, the same call sent twice counts once, and a time that has changed since is left alone.",
      }),
    },
    type: ph.list(ph.ref(MastheadPostChange, { required: true }), {
      required: true,
    }),
    resolve: (call) => wakened([call.args.postA, call.args.postB], swap(call)),
  }),
];
