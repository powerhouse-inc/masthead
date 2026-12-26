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
  verdict,
  type PostStep,
} from "./memory-posts.js";
import type {
  Answer,
  PostDoc,
  PostState,
  Refusal,
  RefusalCode,
  Revised,
  ReviewActions,
  SlotChoice,
  WritingActions,
} from "./newsroom.js";
import { refusalOf } from "./refusals.js";
import { conflictWith } from "./revision.js";
import { factsOf, upload } from "./memory-media.js";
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
    if (error instanceof Refused) {
      return { ok: false, error: refusalOf({ name: error.message }) };
    }
    throw error;
  }
}

/**
 * Finds the post, checks who is asking, and applies the steps. An edit names
 * the `contentRevision` it was made on.
 */
export function change(
  memory: Memory,
  postId: string,
  doing: Doing,
  steps: (who: { by: { id: string }; at: string; post: PostDoc }) => PostStep[],
  contentRevision?: number,
): PostDoc {
  const post = memory.post(postId);
  const me = memory.me();
  if (!can(me.role, doing, post.state.author?.id === me.id)) {
    const message =
      doing === "editPost" || doing === "submitPost"
        ? "This is somebody else's post. An editor can change it."
        : "Only editors and admins can do that.";
    throw fail("FORBIDDEN", message);
  }
  if (
    contentRevision !== undefined &&
    contentRevision !== post.state.contentRevision
  ) {
    throw new Failed(conflictWith(post));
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

/** Where the person saw it, if they say so. */
function assertStep({ state }: PostDoc, seen?: PostState["status"]) {
  if (seen !== undefined && state.status !== seen) {
    throw new Refused("WrongStatus");
  }
}

export function writingActions(memory: Memory): WritingActions {
  const run = <T>(task: () => T | Promise<T>) => answer(memory, task);
  /** Whatever the text is by now, which is why it says what it was. */
  const revised = (postId: string, step: (who: Who) => PostStep): Revised => {
    const madeOn = memory.post(postId).state.contentRevision;
    const { state } = change(memory, postId, "editPost", (who) => [step(who)]);
    return { madeOn, contentRevision: state.contentRevision };
  };
  const edit = (postId: string, step: (who: Who) => PostStep) =>
    run(() => revised(postId, step));
  type Who = Parameters<Parameters<typeof change>[3]>[0];
  const edited = (
    postId: string,
    steps: (who: Who) => PostStep[],
    contentRevision: number,
  ) =>
    change(memory, postId, "editPost", steps, contentRevision).state
      .contentRevision;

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
    editPost: (postId, input, contentRevision) =>
      run(() => {
        assertSlugIsFree(memory, input.slug, postId);
        const step = ({ by, at }: Who) => [
          actions.editContent({ ...input, by, at }),
        ];
        return edited(postId, step, contentRevision);
      }),
    editBrief: (postId, brief) =>
      run(() => {
        change(memory, postId, "editPost", ({ by, at }) => [
          actions.editBrief({ brief, by, at }),
        ]);
      }),
    setDestinations: (postId, destinations, contentRevision) =>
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
        return edited(postId, step, contentRevision);
      }),
    editDestination: (postId, channelId, input, contentRevision) =>
      run(() => {
        const step = ({ by, at, post }: Who) => {
          assertPlace(memory, post.state, channelId);
          return [actions.editDestination({ channelId, ...input, by, at })];
        };
        return edited(postId, step, contentRevision);
      }),
    removeDestination: (postId, channelId, contentRevision) =>
      run(() => {
        const step = ({ by, at }: Who) => [
          actions.removeDestination({ channelId, by, at }),
        ];
        return edited(postId, step, contentRevision);
      }),
    addMedia: (postId, file, about, options) =>
      run(async () => {
        await upload(memory, options);
        const id = generateId();
        const ref = `attachment://v1:${id}` as const;
        const media = { id, ref, ...(await factsOf(file)), ...about };
        const done = revised(postId, ({ by, at }) =>
          actions.addMedia({ ...media, by, at }),
        );
        memory.keepFile(ref, file);
        return { mediaId: id, ...done };
      }),
    describeMedia: (postId, id, alt) =>
      edit(postId, ({ by, at }) => actions.updateMedia({ id, alt, by, at })),
    removeMedia: (postId, id) =>
      edit(postId, ({ by, at }) => actions.removeMedia({ id, by, at })),
    setCover: (postId, mediaId) =>
      edit(postId, ({ by, at }) => actions.setCover({ mediaId, by, at })),
    submit: (postId) =>
      run(() => {
        change(memory, postId, "submitPost", ({ by, at, post }) => {
          assertReady(memory, post);
          return [actions.submit({ by, at })];
        });
      }),
    resubmit: (postId) =>
      run(() => {
        change(memory, postId, "submitPost", ({ by, at, post }) => {
          assertReady(memory, post);
          return [actions.withdraw({ by, at }), actions.submit({ by, at })];
        });
      }),
    withdraw: (postId, seen) =>
      run(() => {
        change(memory, postId, "submitPost", ({ by, at, post }) => {
          assertStep(post, seen);
          return [actions.withdraw({ by, at })];
        });
      }),
    archive: (postId, seen) =>
      run(() => {
        change(memory, postId, "archive", ({ by, at, post }) => {
          assertStep(post, seen);
          return [actions.archive({ by, at })];
        });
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
  const judge = (read: PostDoc, comment?: string, channelId?: string) =>
    change(memory, read.id, "review", ({ by, at }) => [
      verdict(
        { by, at, comment, rules: memory.rules(), read: read.state },
        channelId,
      ),
    ]);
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
