/** Writing posts: what the person does to one is signed by them. */
import { generateId } from "document-model";
import { Post } from "../../../../document-models/post/index.js";
import { can, type Action as Doing } from "../../../../lib/roles.js";
import type {
  CreatedPost,
  DestinationChoice,
  PostDoc,
  PostState,
  Seen,
  SeenStep,
  SeenWithPlaces,
  WritingActions,
} from "../newsroom.js";
import { newNonce } from "../once.js";
import { Cancelled, Refused } from "./errors.js";
import type { Files } from "./files.js";
import { COPY_IMAGE, CREATE_POST } from "./queries.js";
import { refusalFrom } from "./refusing.js";
import type { Named, Step } from "./sending.js";
import type { Work } from "./work.js";

const { actions } = Post;
/** Stands in for the date, which comes when it is signed. */
export const LATER = new Date(0).toISOString();

/** A rule of the document, by its name. */
export const ruleBroken = (errorName: string) =>
  new Refused(errorName, errorName, { errorName });

const namedOf = (on: number | (Seen & Partial<SeenWithPlaces>)): Named => {
  if (typeof on === "number") return { expectedRevision: on };
  const { contentRevision, seenReviews, seenPlaces } = on;
  return {
    ...{ expectedRevision: contentRevision, seenReviews },
    ...(seenPlaces && {
      seenPlaces: seenPlaces.map(({ channelId, delayMinutes, at }) => ({
        ...{ channelId, delayMinutes, at },
      })),
    }),
  };
};

/** Without the texts that are there already, so that a large post fits. */
const withoutSameTexts = (
  choices: readonly DestinationChoice[],
  { destinations }: PostState,
): DestinationChoice[] =>
  choices.map(({ text, ...choice }) => {
    const { channelId } = choice;
    const now = destinations.find((one) => one.channelId === channelId);
    const isSame = text === undefined || (now && text === now.text);
    return isSame ? choice : { ...choice, text };
  });

interface CreatedAnswer {
  postId: string;
  contentRevision: number;
  slotAt: string | null;
  slotId: string | null;
  withoutSlot: { code: string; message: string } | null;
}

/** What the role allows is known here, too, and nothing has to be sent. */
export const createMay =
  ({ copy, address }: Work) =>
  ({ state }: PostDoc, doing: Doing) => {
    const { role } = copy().me;
    if (can(role, doing, state.author?.id === address)) return;
    const isOwn = doing === "editPost" || doing === "submitPost";
    throw new Refused(
      isOwn
        ? "This is somebody else’s post. An editor can change it."
        : "Only editors and admins can do that.",
      "FORBIDDEN",
    );
  };

export function writingActions(work: Work, files: Files): WritingActions {
  const { address, watch, send, run, change, copy } = work;
  const who = { by: { id: address }, at: LATER };

  const assertMay = createMay(work);

  /** Changes a post, and ends in its new `contentRevision`. */
  const edit = (postId: string, step: Step, named: Named) =>
    run(
      async (until) => {
        assertMay(work.post(postId), "editPost");
        const { contentRevision } = await send(until, postId, [step], named);
        return contentRevision;
      },
      { postId, named },
    );

  /**
   * Takes a post on from the step where somebody saw it. The server knows what
   * they name of the text and the reviews. Where the post was, only the page can
   * compare, so it looks once more right before.
   */
  const stepFrom = (
    postId: string,
    doing: Doing,
    steps: readonly Step[],
    seen?: SeenStep,
  ) => {
    const named = seen && namedOf(seen);
    return run(
      async (until) => {
        await watch.fresh(until);
        const post = work.post(postId);
        assertMay(post, doing);
        const { contentRevision, reviews, status } = post.state;
        const isSame =
          !seen ||
          (seen.contentRevision === contentRevision &&
            seen.seenReviews === reviews.length);
        // Otherwise the server answers with the conflict that it is.
        if (isSame && seen && seen.status !== status) {
          throw ruleBroken("WrongStatus");
        }
        await send(until, postId, steps, named);
      },
      { postId, named, ...(!seen && { decides: [postId] }) },
    );
  };

  return {
    createPost: ({ title, brief, status, destinations, slot, origin }) => {
      // Also without one from the page: an answer can get lost.
      const its = origin ?? newNonce();
      return run(async (until): Promise<CreatedPost> => {
        const slotWanted = slot && {
          slotAt: slot.at.toISOString(),
          slotId: slot.slotId,
        };
        const made = await change<CreatedAnswer>(until, CREATE_POST, {
          ...{ origin: its, title, brief, status, slot: slotWanted },
          destinations: destinations.map((place) => ({
            channelId: place.channelId,
            role: place.role,
            delayMinutes: place.delayMinutes,
          })),
        });
        const { postId, contentRevision: madeOn, slotAt, slotId } = made;
        const { code, message } = made.withoutSlot ?? {};
        const other = [...copy().posts.values()].find(
          ({ id, state }) =>
            id !== postId && state.schedule?.slotAt === slotWanted?.slotAt,
        );
        return {
          ...{ postId, madeOn },
          slot: slotAt
            ? { at: new Date(slotAt), slotId: slotId ?? undefined }
            : null,
          withoutSlot:
            code === undefined || message === undefined
              ? null
              : await refusalFrom(
                  new Refused(message, code, { postId: other?.id }),
                  {},
                  {
                    latest: () => Promise.resolve(watch.copy()),
                    isOnline: watch.isOnline,
                  },
                ),
        };
      });
    },

    editPost: (postId, input, on) =>
      edit(postId, actions.editContent({ ...input, ...who }), namedOf(on)),

    editBrief: (postId, brief, was) => {
      const named = { seenBrief: was };
      return run(
        async (until) => {
          assertMay(work.post(postId), "editPost");
          const step = actions.editBrief({ brief, ...who });
          await send(until, postId, [step], named);
        },
        { postId, named },
      );
    },

    setDestinations(postId, choices, on) {
      const named = namedOf(on);
      return run(
        async (until) => {
          const post = work.post(postId);
          assertMay(post, "editPost");
          const destinations = withoutSameTexts(choices, post.state);
          const step = actions.setDestinations({ destinations, ...who });
          return (await send(until, postId, [step], named)).contentRevision;
        },
        { postId, named },
      );
    },
    editDestination: (postId, channelId, input, on) => {
      const step = actions.editDestination({ channelId, ...input, ...who });
      return edit(postId, step, namedOf(on));
    },
    removeDestination: (postId, channelId, on) =>
      edit(
        postId,
        actions.removeDestination({ channelId, ...who }),
        namedOf(on),
      ),

    addMedia(postId, file, about, options = {}) {
      const named = { seenReviews: options.seenReviews };
      return run(
        async () => {
          assertMay(work.post(postId), "editPost");
          const facts = await files.upload(file, options);
          // Also if it was there already, and nothing had to go up.
          if (options.signal?.aborted) throw new Cancelled("Stopped");
          const id = generateId();
          const step = actions.addMedia({ id, ...facts, ...about, ...who });
          // The way up can take long. Its minute begins only now.
          const until = work.now() + work.patience;
          const { madeOn, contentRevision } = await send(
            ...([until, postId, [step], named] as const),
          );
          files.isUsed(file);
          return { mediaId: id, madeOn, contentRevision };
        },
        { postId, named },
      );
    },
    describeMedia: (postId, id, alt, on) =>
      edit(postId, actions.updateMedia({ id, alt, ...who }), namedOf(on)),
    removeMedia: (postId, id, on) =>
      edit(postId, actions.removeMedia({ id, ...who }), namedOf(on)),
    setCover(postId, mediaId, seenReviews) {
      const named = { seenReviews };
      return run(
        async (until) => {
          assertMay(work.post(postId), "editPost");
          const step = actions.setCover({ mediaId, ...who });
          const { madeOn, contentRevision } = await send(
            ...([until, postId, [step], named] as const),
          );
          return { madeOn, contentRevision };
        },
        { postId, named },
      );
    },

    copyAgain: (postId, address) =>
      run(
        async (until) =>
          void (await change(until, COPY_IMAGE, { postId, address })),
        { postId },
      ),

    submit(postId, on) {
      const named = namedOf(on);
      return run(
        async (until) => {
          assertMay(work.post(postId), "submitPost");
          await send(until, postId, [actions.submit(who)], named);
        },
        { postId, named },
      );
    },
    withdraw: (postId, seen) =>
      stepFrom(postId, "submitPost", [actions.withdraw(who)], seen),
    resubmit: (postId, seen) =>
      stepFrom(
        ...([postId, "submitPost"] as const),
        [actions.withdraw(who), actions.submit(who)],
        seen,
      ),
    archive: (postId, seen) =>
      stepFrom(postId, "archive", [actions.archive(who)], seen),
    restore: (postId) => stepFrom(postId, "archive", [actions.restore(who)]),

    comment(postId, text) {
      // However often it goes, it stands there once.
      const step = actions.addComment({ id: generateId(), text, ...who });
      return run(async (until) => void (await send(until, postId, [step])), {
        postId,
      });
    },
    removeComment: (postId, id) =>
      run(
        async (until) => {
          // Everybody may remove their own, and the document knows whose it is.
          const step = can(copy().me.role, "removeComment", false)
            ? actions.removeComment({ id, ...who })
            : actions.removeOwnComment({ id, ...who });
          await send(until, postId, [step]);
        },
        { postId },
      ),
  };
}
