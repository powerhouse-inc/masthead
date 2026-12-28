/** Writing and reviewing in memory, under the rules the API will have. */
import { generateId } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { can, type Action as Doing } from "../../../lib/roles.js";
import {
  assertPlace,
  assertPlaces,
  assertReady,
  assertSlugIsFree,
} from "./memory-checks.js";
import type { Memory } from "./memory-newsroom.js";
import {
  emptyPost,
  Refused,
  played,
  TooMuch,
  verdict,
  type PostStep,
} from "./memory-posts.js";
import type {
  Answer,
  PostDoc,
  Refusal,
  RefusalCode,
  Revised,
  ReviewActions,
  Seen,
  SeenStep,
  SeenWithPlaces,
  SlotChoice,
  WritingActions,
} from "./newsroom.js";
import { refusalOf } from "./refusals.js";
import { isSameOut, OUT_MEANWHILE } from "./may-be-out.js";
import { whyImagesWait } from "./outside.js";
import { arePlacesAsSeen, conflictWith, stepSeen } from "./revision.js";
import { factsOf, isUsed, upload } from "./memory-media.js";
import { assertFree, scheduled, slotOf } from "./memory-plan.js";

const { actions } = Post;

/** An action that ends in a refusal. */
export class Failed extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

/** Without a message, the sentence for the code. */
export const fail = (code: RefusalCode, message?: string) =>
  new Failed(refusalOf({ code, message }));

/** Turns what a task throws into an answer, after the time a server takes. */
export async function answer<T>(
  memory: Memory,
  task: () => T | Promise<T>,
): Promise<Answer<T>> {
  // Whoever asks is who does it, also if somebody else is there by then.
  const { id } = memory.me();
  await memory.wait();
  try {
    if (!memory.isOnline()) {
      throw fail("OFFLINE");
    }
    const value = await memory.as(id, task);
    if (memory.losesAnswer()) throw fail("FAILED");
    return { ok: true, value };
  } catch (error) {
    if (error instanceof Failed) return { ok: false, error: error.refusal };
    if (error instanceof TooMuch) {
      const { message } = error;
      return { ok: false, error: refusalOf({ code: "TOO_MUCH", message }) };
    }
    if (error instanceof Refused) {
      return { ok: false, error: refusalOf({ name: error.message }) };
    }
    throw error;
  }
}

/**
 * Finds the post, checks who is asking, and applies the steps. A change names
 * what it was made on: the text, the reviews, or both.
 */
export function change(
  memory: Memory,
  postId: string,
  doing: Doing,
  steps: (who: { by: { id: string }; at: string; post: PostDoc }) => PostStep[],
  on: number | Partial<SeenWithPlaces> = {},
): PostDoc {
  const post = memory.post(postId);
  const me = memory.me();
  if (!can(me.role, doing, post.state.author?.id === me.id)) {
    const message =
      doing === "editPost" || doing === "submitPost"
        ? "This is somebody else’s post. An editor can change it."
        : "Only editors and admins can do that.";
    throw fail("FORBIDDEN", message);
  }
  const { contentRevision, reviews } = post.state;
  const seen: Partial<SeenWithPlaces> =
    typeof on === "number" ? { contentRevision: on } : on;
  const { contentRevision: text = contentRevision } = seen;
  const { seenReviews = reviews.length, seenPlaces = [] } = seen;
  if (text !== contentRevision) throw new Failed(conflictWith(post));
  if (seenReviews !== reviews.length) {
    throw new Failed(conflictWith(post, "review"));
  }
  if (!arePlacesAsSeen(post.state, seenPlaces)) {
    throw new Failed(conflictWith(post, "place"));
  }
  const who = { by: { id: me.id }, at: memory.iso(), post };
  return memory.save(postId, (stored) => played(stored, ...steps(who)));
}

/** Why nobody can have this slot now, or null if somebody can. */
function refusedSlot(memory: Memory, slot: SlotChoice): Refusal | null {
  try {
    assertFree(memory, slot);
    return null;
  } catch (error) {
    if (error instanceof Failed) return error.refusal;
    throw error;
  }
}

/** That it is still where the person saw it, if they say so. */
function assertStep({ state }: PostDoc, seen: SeenStep = stepSeen(state)) {
  if (state.status !== seen.status) throw new Refused("WrongStatus");
}

type Who = Parameters<Parameters<typeof change>[3]>[0];

/** Whatever the text is by now, which is why it says what it was. */
export const revisedIn =
  (memory: Memory) =>
  (
    postId: string,
    step: (who: Who) => PostStep,
    seenReviews?: number,
  ): Revised => {
    const madeOn = memory.post(postId).state.contentRevision;
    const steps = (who: Who) => [step(who)];
    const on = { seenReviews };
    const { state } = change(memory, postId, "editPost", steps, on);
    return { madeOn, contentRevision: state.contentRevision };
  };

export function writingActions(memory: Memory): WritingActions {
  const run = <T>(task: () => T | Promise<T>) => answer(memory, task);
  const revised = revisedIn(memory);
  const edited = (
    postId: string,
    steps: (who: Who) => PostStep[],
    on: number | Partial<SeenWithPlaces>,
  ) => change(memory, postId, "editPost", steps, on).state.contentRevision;
  /** A text doesn't care for what has become of the places. */
  const textOf = (on: number | Seen) =>
    typeof on === "number"
      ? on
      : { contentRevision: on.contentRevision, seenReviews: on.seenReviews };

  return {
    createPost: ({ title, brief, status, destinations, slot, origin }) =>
      run(() => {
        const me = memory.me();
        const by = { id: me.id };
        const at = memory.iso();
        const create = () => {
          // Only somebody faster is no reason to lose the post.
          const refused = slot ? refusedSlot(memory, slot) : null;
          if (refused && refused.code !== "SLOT_TAKEN") {
            throw new Failed(refused);
          }
          const { id: publicationId, driveId } = memory.publication();
          const empty = emptyPost().document.state.global;
          assertPlaces(memory, empty, destinations);
          const ids = { publicationId, driveId };
          const postId = memory.create(
            actions.setUp({ ...ids, title, brief, status, by, at }),
            actions.setDestinations({
              destinations: [...destinations],
              by,
              at,
            }),
          );
          const madeOn = memory.post(postId).state.contentRevision;
          return { postId, madeOn };
        };
        const made = memory.origins.get(origin ?? "") ?? create();
        if (origin) memory.origins.set(origin, made);
        // Also when it is asked for again, as the API does.
        const has = slotOf(memory, made.postId);
        const withoutSlot = slot && !has ? refusedSlot(memory, slot) : null;
        if (slot && !has && !withoutSlot) {
          memory.save(made.postId, (post) =>
            played(post, scheduled(slot, by, at)),
          );
        }
        return { ...made, slot: slotOf(memory, made.postId), withoutSlot };
      }),
    editPost: (postId, input, on) =>
      run(() => {
        assertSlugIsFree(memory, input.slug, postId);
        const step = ({ by, at }: Who) => [
          actions.editContent({ ...input, by, at }),
        ];
        return edited(postId, step, textOf(on));
      }),
    editBrief: (postId, brief, was) =>
      run(() => {
        const post = memory.post(postId);
        if (post.state.brief !== was) throw new Failed(conflictWith(post));
        change(memory, postId, "editPost", ({ by, at }) => [
          actions.editBrief({ brief, by, at }),
        ]);
      }),
    setDestinations: (postId, destinations, on) =>
      run(() => {
        const step = ({ by, at, post }: Who) => {
          assertPlaces(memory, post.state, destinations);
          return [
            actions.setDestinations({
              destinations: [...destinations],
              by,
              at,
            }),
          ];
        };
        return edited(postId, step, on);
      }),
    editDestination: (postId, channelId, input, on) =>
      run(() => {
        const step = ({ by, at, post }: Who) => {
          assertPlace(memory, post.state, channelId);
          return [actions.editDestination({ channelId, ...input, by, at })];
        };
        return edited(postId, step, textOf(on));
      }),
    removeDestination: (postId, channelId, on) =>
      run(() => {
        const step = ({ by, at }: Who) => [
          actions.removeDestination({ channelId, by, at }),
        ];
        return edited(postId, step, textOf(on));
      }),
    addMedia: (postId, file, about, options) =>
      run(async () => {
        await upload(memory, file, options);
        const id = generateId();
        const ref = `attachment://v1:${id}` as const;
        const media = { id, ref, ...(await factsOf(file)), ...about };
        const done = revised(
          postId,
          ({ by, at }) => actions.addMedia({ ...media, by, at }),
          options?.seenReviews,
        );
        memory.keepFile(ref, file);
        isUsed(file);
        return { mediaId: id, ...done };
      }),
    describeMedia: (postId, id, alt, on) =>
      run(() => {
        const step = ({ by, at }: Who) => [
          actions.updateMedia({ id, alt, by, at }),
        ];
        return edited(postId, step, textOf(on));
      }),
    removeMedia: (postId, id, on) =>
      run(() => {
        const step = ({ by, at }: Who) => [actions.removeMedia({ id, by, at })];
        return edited(postId, step, textOf(on));
      }),
    setCover: (postId, mediaId, seenReviews) =>
      run(() => {
        const step = ({ by, at }: Who) => actions.setCover({ mediaId, by, at });
        return revised(postId, step, seenReviews);
      }),
    submit: (postId, on) =>
      run(() => {
        const steps = ({ by, at, post }: Who) => {
          assertReady(memory, post);
          return [actions.submit({ by, at })];
        };
        change(memory, postId, "submitPost", steps, on);
      }),
    resubmit: (postId, seen) =>
      run(() => {
        const steps = ({ by, at, post }: Who) => {
          assertStep(post, seen);
          assertReady(memory, post);
          return [actions.withdraw({ by, at }), actions.submit({ by, at })];
        };
        change(memory, postId, "submitPost", steps, seen);
      }),
    withdraw: (postId, seen) =>
      run(() => {
        const steps = ({ by, at, post }: Who) => {
          assertStep(post, seen);
          return [actions.withdraw({ by, at })];
        };
        change(memory, postId, "submitPost", steps, seen);
      }),
    copyAgain: (postId, url) =>
      run(() => {
        // Only whether they may: nothing of the post is changed.
        change(memory, postId, "editPost", () => []);
        if (!memory.copyAgain(postId, url)) {
          throw fail("REFUSED", refusalOf({ code: "IMAGE_NOT_FOUND" }).message);
        }
      }),
    archive: (postId, seen) =>
      run(() => {
        const steps = ({ by, at, post }: Who) => {
          assertStep(post, seen);
          return [actions.archive({ by, at })];
        };
        change(memory, postId, "archive", steps, seen);
      }),
    restore: (postId) =>
      run(() => {
        change(memory, postId, "archive", ({ by, at }) => [
          actions.restore({ by, at }),
        ]);
      }),
    comment: (postId, text) =>
      run(() => {
        change(memory, postId, "comment", ({ by, at }) => [
          actions.addComment({ id: generateId(), text, by, at }),
        ]);
      }),
    removeComment: (postId, id) =>
      run(() => {
        // Everybody may comment, and the reducer checks whose comment it is.
        change(memory, postId, "comment", ({ by, at }) => [
          can(memory.me().role, "removeComment", false)
            ? actions.removeComment({ id, by, at })
            : actions.removeOwnComment({ id, by, at }),
        ]);
      }),
  };
}

export function reviewActions(memory: Memory): ReviewActions {
  const judge = (read: PostDoc, comment?: string, channelId?: string) => {
    const waits =
      comment === undefined ? whyImagesWait(memory.post(read.id)) : null;
    if (waits !== null) throw fail("REFUSED", waits);
    const now = memory.post(read.id).mayBeOut;
    const isYes = comment === undefined && channelId === undefined;
    if (isYes && !isSameOut(read.mayBeOut, now)) {
      throw fail("REFUSED", OUT_MEANWHILE);
    }
    // As the server does: a yes says that this may go out.
    if (comment === undefined) {
      assertReady(memory, memory.post(read.id), channelId);
    }
    return change(memory, read.id, "review", ({ by, at }) => [
      verdict(
        { by, at, comment, rules: memory.rules(), read: read.state },
        channelId,
      ),
    ]);
  };
  return {
    approve: (read) =>
      answer(memory, () =>
        judge(read).state.status === "APPROVED" ? "approved" : "waiting",
      ),
    requestChanges: (read, comment) =>
      answer(memory, () => void judge(read, comment)),
    approveDestination: (read, channelId) =>
      answer(memory, () => {
        const { deliveries } = judge(read, undefined, channelId).state;
        const place = deliveries.find((one) => one.channelId === channelId);
        return place?.approved ? "approved" : "waiting";
      }),
    requestDestinationChanges: (read, channelId, comment) =>
      answer(memory, () => void judge(read, comment, channelId)),
  };
}
