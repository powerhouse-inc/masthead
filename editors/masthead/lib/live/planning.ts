/** When posts go out, and what people decide about a place on its way. */
import { Post } from "../../../../document-models/post/index.js";
import type { PageCopy } from "../../../../lib/page-copy.js";
import type { IntegrationModule } from "../../../../integrations/types.js";
import type {
  Answering,
  Delivery,
  DeliveryActions,
  PlanActions,
} from "../newsroom.js";
import { problemSays, whyNotNow } from "../now.js";
import type { Problem } from "../../../../lib/compose.js";
import { roomOf } from "../room.js";
import { Refused } from "./errors.js";
import {
  CONFIRM,
  COPY_IMAGE,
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
        { postId },
      ),
    unschedule: (postId) =>
      run(async (until) => void (await change(until, UNSCHEDULE, { postId })), {
        postId,
      }),

    swapSlots(postA, postB, given) {
      // Without them, a call whose answer got lost would trade them back.
      const seen = given
        ? { a: given.at?.toISOString(), b: given.otherAt?.toISOString() }
        : null;
      return run(async (until) => {
        const now = { a: timeOf(postA), b: timeOf(postB) };
        await change(until, SWAP, { postA, postB, seen: seen ?? now });
      });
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
            const [first] = problems ?? [];
            if (first === undefined) throw error;
            throw new Refused(problemSays(first, room.channelName), "REFUSED");
          }
        },
        { postId },
      ),
  };
}

/** Of a post that is on its way. The publisher brings the calls. */
export function deliveryActions(work: Work): DeliveryActions & {
  copyAgain: (postId: string, url: string) => Answering;
} {
  const { address, change, post, run, send } = work;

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
      const its = posts
        .get(postId)
        ?.state.deliveries.find((one) => one.channelId === channelId);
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
        ({ status }) => status === "SKIPPED",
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
          const find = ({ posts }: PageCopy) =>
            posts.get(postId)?.state.offBlogAt ?? undefined;
          await change(until, TAKE_OFF_BLOG, { postId }, { find });
        },
        { postId },
      ),
    copyAgain: (postId, address) =>
      run(
        async (until) =>
          void (await change(until, COPY_IMAGE, { postId, address })),
        { postId },
      ),
  };
}
