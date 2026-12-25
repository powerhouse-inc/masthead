/** Writing and reviewing in memory, under the rules the API will have. */
import { generateId } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import { blocking, problems } from "../../../lib/compose.js";
import { can, type Action as Doing } from "../../../lib/roles.js";
import type { Memory } from "./memory-newsroom.js";
import { played, Refused, verdict, type PostStep } from "./memory-posts.js";
import type {
  Answer,
  PostDoc,
  Refusal,
  ReviewActions,
  WritingActions,
} from "./newsroom.js";
import { assertFree, scheduled } from "./memory-plan.js";

const { actions } = Post;

/** An action that ends in a refusal. */
export class Failed extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

export const fail = (
  code: Exclude<Refusal["code"], "CONFLICT" | "PROBLEMS">,
  message: string,
) => new Failed({ code, message });

/** Turns what a task throws into an answer, after the time a server takes. */
export async function answer<T>(
  memory: Memory,
  task: () => T | Promise<T>,
): Promise<Answer<T>> {
  await memory.wait();
  try {
    if (!memory.isOnline()) {
      throw fail("OFFLINE", "You are offline, so nothing was changed.");
    }
    return { ok: true, value: await task() };
  } catch (error) {
    if (error instanceof Failed) return { ok: false, error: error.refusal };
    if (error instanceof Refused) {
      const refusal = { code: "REFUSED" as const, message: error.message };
      return { ok: false, error: refusal };
    }
    throw error;
  }
}

/** Finds the post, checks who is asking, and applies the steps. */
export function change(
  memory: Memory,
  postId: string,
  doing: Doing,
  steps: (who: { by: { id: string }; at: string; post: PostDoc }) => PostStep[],
  revision?: number,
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
  if (revision !== undefined && revision !== post.revision) {
    const message = "Somebody changed this post at the same time.";
    throw new Failed({ code: "CONFLICT", message, newer: post });
  }
  const who = { by: { id: me.id }, at: memory.iso(), post };
  return memory.save(postId, (stored) => played(stored, ...steps(who)));
}

export function writingActions(memory: Memory): WritingActions {
  const run = <T>(task: () => T | Promise<T>) => answer(memory, task);
  const edit = (postId: string, step: (who: Who) => PostStep) =>
    run(() => void change(memory, postId, "editPost", (who) => [step(who)]));
  type Who = Parameters<Parameters<typeof change>[3]>[0];

  return {
    createPost: ({ title, brief, status, destinations, slot }) =>
      run(() => {
        const me = memory.me();
        const by = { id: me.id };
        const at = memory.iso();
        if (slot) assertFree(memory, slot);
        const { id: publicationId, driveId } = memory.publication();
        const id = memory.create(
          actions.setUp({
            publicationId,
            driveId,
            title,
            brief,
            status,
            by,
            at,
          }),
          actions.setDestinations({ destinations: [...destinations], by, at }),
          ...(slot ? [scheduled(slot, by, at)] : []),
        );
        return id;
      }),
    editPost: (postId, input, revision) =>
      run(() => {
        const step = ({ by, at }: Who) => [
          actions.editContent({ ...input, by, at }),
        ];
        return change(memory, postId, "editPost", step, revision).revision;
      }),
    editBrief: (postId, brief) =>
      edit(postId, ({ by, at }) => actions.editBrief({ brief, by, at })),
    setDestinations: (postId, destinations, revision) =>
      run(() => {
        const step = ({ by, at }: Who) => [
          actions.setDestinations({ destinations: [...destinations], by, at }),
        ];
        return change(memory, postId, "editPost", step, revision).revision;
      }),
    editDestination: (postId, channelId, input, revision) =>
      run(() => {
        const step = ({ by, at }: Who) => [
          actions.editDestination({ channelId, ...input, by, at }),
        ];
        return change(memory, postId, "editPost", step, revision).revision;
      }),
    removeDestination: (postId, channelId) =>
      edit(postId, ({ by, at }) =>
        actions.removeDestination({ channelId, by, at }),
      ),
    addMedia: (postId, file, { alt, aiGenerated }) =>
      run(async () => {
        const id = generateId();
        const kind = file.type.startsWith("video/") ? "VIDEO" : "IMAGE";
        const image = kind === "IMAGE" ? await createImageBitmap(file) : null;
        const media = {
          id,
          ref: `attachment://v1:${id}` as const,
          kind,
          alt,
          mimeType: file.type,
          bytes: file.size,
          width: image?.width,
          height: image?.height,
          aiGenerated,
        } as const;
        change(memory, postId, "editPost", ({ by, at }) => [
          actions.addMedia({ ...media, by, at }),
        ]);
        return id;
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
          const found = blocking(
            problems(post.state, memory.moduleOf, memory.channelState),
          );
          if (found.length > 0) {
            const message = "This post isn't ready for a review yet.";
            throw new Failed({ code: "PROBLEMS", message, problems: found });
          }
          return [actions.submit({ by, at })];
        });
      }),
    withdraw: (postId) =>
      run(() => {
        change(memory, postId, "submitPost", ({ by, at }) => [
          actions.withdraw({ by, at }),
        ]);
      }),
    archive: (postId) =>
      run(() => {
        change(memory, postId, "archive", ({ by, at }) => [
          actions.archive({ by, at }),
        ]);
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
      answer(memory, () => void judge(read, undefined, channelId)),
    requestDestinationChanges: (read, channelId, comment) =>
      answer(memory, () => void judge(read, comment, channelId)),
  };
}
