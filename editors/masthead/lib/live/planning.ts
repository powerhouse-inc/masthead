/** When posts go out, and what people decide about a place on its way. */
import { Post } from "../../../../document-models/post/index.js";
import type { PageCopy } from "../../../../lib/page-copy.js";
import type { IntegrationModule } from "../../../../integrations/types.js";
import type {
  Answering,
  Delivery,
  DeliveryActions,
  HeldPost,
  KnownPlace,
  PlanActions,
  PostDoc,
} from "../newsroom.js";
import { problemSays, whyNotNow } from "../now.js";
import type { Problem } from "../../../../lib/compose.js";
import { roomOf } from "../room.js";
import { Refused } from "./errors.js";
import {
  CONFIRM,
  DELIVERIES,
  PUBLISH_NOW,
  RETRY,
  SAVE_LINK,
  SCHEDULE,
  SKIP,
  SWAP,
  TAKE_OFF_BLOG,
  UNSCHEDULE,
} from "./queries.js";
import type { Work } from "./work.js";
import { LATER } from "./writing.js";

const { actions } = Post;

export function planActions(
  work: Work,
  modules: readonly IntegrationModule[],
): PlanActions {
  const { change, copy, post, run } = work;
  const timeOf = (postId: string) => post(postId).state.schedule?.slotAt;
  const roomNow = () => roomOf({ ...copy(), ...copy().publication, modules });

  return {
    schedule: (postId, { at, slotId }) =>
      run(
        async (until) => {
          const time = { slotAt: at.toISOString(), slotId };
          await change(until, SCHEDULE, { postId, ...time });
        },
        { postId, decides: [postId] },
      ),
    unschedule: (postId) =>
      run(async (until) => void (await change(until, UNSCHEDULE, { postId })), {
        ...{ postId, decides: [postId] },
      }),

    swapSlots(postA, postB, given) {
      // Without them, a call whose answer got lost would trade them back.
      const seen = given
        ? { a: given.at?.toISOString(), b: given.otherAt?.toISOString() }
        : null;
      return run(
        async (until) => {
          const now = { a: timeOf(postA), b: timeOf(postB) };
          await change(until, SWAP, { postA, postB, seen: seen ?? now });
        },
        { decides: [postA, postB] },
      );
    },

    publishNow: (postId) =>
      run(
        async (until) => {
          const room = roomNow();
          const why = whyNotNow(post(postId).state, room);
          if (why !== null) throw new Refused(why, "REFUSED");
          const find = ({ posts }: PageCopy) => {
            const status = posts.get(postId)?.state.status;
            const isOn = status === "PUBLISHING" || status === "PUBLISHED";
            return isOn ? { status } : undefined;
          };
          try {
            await change(until, PUBLISH_NOW, { postId }, { find });
          } catch (error) {
            const { problems } = Object(
              error instanceof Refused ? error.more : null,
            ) as { problems?: Problem[] };
            const first = problems?.at(0);
            if (first === undefined) throw error;
            throw new Refused(problemSays(first, room.channelName), "REFUSED");
          }
        },
        { postId, decides: [postId] },
      ),
  };
}

/**
 * Whether a round has ended with nothing of the post out: every place was left
 * out, and it is a draft again, without a word of its places.
 */
const isLeftOut = ({ status, publishRound }: PostDoc["state"]) =>
  status === "DRAFT" && publishRound > 0;

/** Of a post that is on its way. */
export function deliveryActions(work: Work): DeliveryActions {
  const { address, call, change, post, run, send } = work;

  /** One decision, about the place as the person has it before them. */
  function decide(
    query: string,
    postId: string,
    channelId: string,
    seenAt: string,
    isDone: (delivery: Delivery) => boolean,
    more: object = {},
  ): Answering {
    const about = { postId, channelId, seenAt };
    /** Whether an earlier try has worked, whose answer got lost. */
    const find = ({ posts }: PageCopy) => {
      const state = posts.get(postId)?.state;
      if (query === SKIP && state && isLeftOut(state)) {
        return { status: "SKIPPED" };
      }
      const its = state?.deliveries.find((one) => one.channelId === channelId);
      const isMine = its && its.at !== seenAt && isDone(its);
      return isMine ? { status: its.status } : undefined;
    };
    return run(
      async (until) => {
        post(postId);
        await change(until, query, { ...about, ...more }, { find });
      },
      { postId, isPlace: true },
    );
  }

  return {
    knownPlaces: (postId) =>
      run(
        async (until) => {
          const { held, deliveries: places } = await call<{
            held: HeldPost | null;
            deliveries: KnownPlace[];
          }>(until, DELIVERIES, { postId });
          return { held, places };
        },
        { postId },
      ),
    confirmSent: (postId, channelId, seenAt, link) =>
      decide(
        ...([CONFIRM, postId, channelId, seenAt] as const),
        ({ status }) => status === "SENT",
        link,
      ),
    sendAgain: (postId, channelId, seenAt) =>
      decide(...([RETRY, postId, channelId, seenAt] as const), ({ status }) =>
        ["QUEUED", "SENDING", "SENT"].includes(status),
      ),
    saveLink: (postId, channelId, seenAt, link) =>
      decide(
        ...([SAVE_LINK, postId, channelId, seenAt] as const),
        ({ url }) => url === link.url,
        link,
      ),
    skip: (postId, channelId, seenAt) =>
      decide(
        ...([SKIP, postId, channelId, seenAt] as const),
        // What was out already can't be left out, and counts as that.
        ({ status, url }) =>
          status === "SKIPPED" || (status === "SENT" && url === null),
      ),
    changeRefused(postId, channelId, input, seenAt) {
      const step = actions.reopenDestination({
        ...{ channelId, ...input, by: { id: address }, at: LATER },
      });
      const named = { seenPlaces: [{ channelId, at: seenAt }] };
      return run(
        async (until) => void (await send(until, postId, [step], named)),
        { postId, named },
      );
    },
    takeOffBlog: (postId) =>
      run(
        async (until) => {
          const find = ({ posts }: PageCopy) => {
            const state = posts.get(postId)?.state;
            if (!state) return undefined;
            // Before it counted as out, taking it down leaves the blog out.
            const isSkipped = state.deliveries.some(
              ({ channelId, status }) =>
                channelId === "blog" && status === "SKIPPED",
            );
            const isDone =
              state.offBlogAt !== null || isSkipped || isLeftOut(state);
            return isDone || undefined;
          };
          await change(until, TAKE_OFF_BLOG, { postId }, { find });
        },
        { postId, decides: [postId] },
      ),
  };
}
