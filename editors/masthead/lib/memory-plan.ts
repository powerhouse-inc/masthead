/** Slots and deliveries in memory, under the rules the API will have. */
import { Post } from "../../../document-models/post/index.js";
import { blocking, problems } from "../../../lib/compose.js";
import { whereLeads } from "../../../lib/new-channel.js";
import { can } from "../../../lib/roles.js";
import { slotAt } from "../../../lib/slots.js";
import { answer, change, fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import type { DeliveryActions, PlanActions, SlotChoice } from "./newsroom.js";
import { addressOf, shortAddress } from "./page-address.js";
import { isApproved, titleOf } from "./standing.js";

const { actions } = Post;

export const scheduled = (slot: SlotChoice, by: { id: string }, at: string) =>
  actions.schedule({
    slotAt: slot.at.toISOString(),
    slotId: slot.slotId,
    by,
    at,
  });

/** One slot holds one post, and the past holds none. */
export function assertFree(
  memory: Memory,
  { at, slotId }: SlotChoice,
  ...own: string[]
) {
  if (!can(memory.me().role, "schedule", false)) {
    throw fail("FORBIDDEN", "Editors and admins choose the slot.");
  }
  if (at.getTime() <= memory.now()) {
    throw fail("INVALID", "This time has passed. Choose a later one.");
  }
  const other = memory
    .posts()
    .find(
      ({ id, state }) =>
        !own.includes(id) &&
        state.status !== "ARCHIVED" &&
        state.schedule?.slotAt === at.toISOString(),
    );
  if (slotId !== undefined && !memory.hasSlotAt(slotId, at)) {
    throw fail("INVALID", "The slot has moved. Reload the page.");
  }
  if (slotId !== undefined && other) {
    const message = `“${titleOf(other)}” has this slot now.`;
    throw fail("SLOT_TAKEN", message);
  }
}

/** The time that the post has, with the slot that falls on it now. */
export function slotOf(memory: Memory, postId: string): SlotChoice | null {
  const { schedule: planned } = memory.post(postId).state;
  if (!planned) return null;
  const at = new Date(planned.slotAt);
  const { slots, timezone } = memory.publication().state;
  return { at, slotId: slotAt(slots, timezone ?? "UTC", at) };
}

function assertStillAt(
  memory: Memory,
  postId: string,
  slot: SlotChoice | null,
  seen: Date | null,
) {
  if (slot?.at.getTime() === seen?.getTime()) return;
  const title = titleOf(memory.post(postId));
  throw fail(
    "REFUSED",
    `Somebody has just moved “${title}”. Look where it is now, and try again.`,
  );
}

export function planActions(memory: Memory): PlanActions {
  const schedule = (postId: string, slot: SlotChoice, ...own: string[]) => {
    assertFree(memory, slot, postId, ...own);
    change(memory, postId, "schedule", ({ by, at }) => [
      scheduled(slot, by, at),
    ]);
  };
  const unschedule = (postId: string) =>
    change(memory, postId, "schedule", ({ by, at }) => [
      actions.unschedule({ by, at }),
    ]);
  return {
    schedule: (postId, slot) => answer(memory, () => schedule(postId, slot)),
    unschedule: (postId) => answer(memory, () => void unschedule(postId)),
    swapSlots: (postId, otherId, seen) =>
      answer(memory, () => {
        // Both times are checked before anything is changed.
        const [mine, theirs] = [
          slotOf(memory, postId),
          slotOf(memory, otherId),
        ];
        if (seen) {
          assertStillAt(memory, postId, mine, seen.at);
          assertStillAt(memory, otherId, theirs, seen.otherAt);
        }
        if (!theirs) throw fail("INVALID", "The other post has no slot.");
        if (mine) assertFree(memory, mine, postId, otherId);
        schedule(postId, theirs, otherId);
        if (mine) schedule(otherId, mine, postId);
        else unschedule(otherId);
      }),
    publishNow: (postId) =>
      answer(memory, () => {
        const { state } = memory.post(postId);
        if (!isApproved(state, memory.rules())) {
          throw fail("REFUSED", "Only an approved post can go out.");
        }
        const [problem] = blocking(
          problems(state, memory.moduleOf, memory.channelState),
        );
        if (problem as typeof problem | undefined) {
          throw fail("REFUSED", problem.message);
        }
        change(memory, postId, "publishNow", ({ by, at }) => [
          actions.schedule({ slotAt: at, by, at }),
        ]);
      }),
  };
}

export function deliveryActions(memory: Memory): DeliveryActions {
  const record = (
    postId: string,
    channelId: string,
    status: "SENT" | "QUEUED" | "SKIPPED",
    url?: string,
  ) =>
    answer(memory, () => {
      change(memory, postId, "handleDelivery", ({ by, at, post }) => {
        const attempts =
          post.state.deliveries.find((one) => one.channelId === channelId)
            ?.attempts ?? 0;
        return [
          actions.recordDelivery({ channelId, status, url, attempts, by, at }),
        ];
      });
    });
  return {
    confirmSent: (postId, channelId, url) =>
      record(postId, channelId, "SENT", url),
    sendAgain: (postId, channelId) => record(postId, channelId, "QUEUED"),
    skip: (postId, channelId) => record(postId, channelId, "SKIPPED"),
    saveLink: async (postId, channelId, url) => {
      const refusal = linkProblem(memory, channelId, url);
      if (refusal === null) return record(postId, channelId, "SENT", url);
      return answer(memory, () => {
        throw fail("INVALID", refusal);
      });
    },
    changeRefused: (postId, channelId, input) =>
      answer(memory, () => {
        change(memory, postId, "handleDelivery", ({ by, at }) => [
          actions.reopenDestination({ channelId, ...input, by, at }),
        ]);
      }),
    takeOffBlog: (postId) =>
      answer(memory, () => {
        change(memory, postId, "takeOffBlog", ({ by, at }) => [
          actions.takeOffBlog({ by, at }),
        ]);
      }),
  };
}

/** Why this can't be the link of the published post, or null if it can. */
function linkProblem(memory: Memory, channelId: string, url: string) {
  if (URL.parse(url)?.protocol !== "https:") {
    return "The link has to start with https://";
  }
  const channel = memory.channel(channelId);
  // Without an address, all that is known is that it can't be a start page.
  const page = (channel && addressOf(channel)) ?? new URL(url).origin;
  const leads = whereLeads(url, page);
  if (leads === "there") return null;
  return leads === "start"
    ? "That is the start page. Paste the link of the post itself."
    : `This link is not on ${shortAddress(page)}, the address set for ${channel?.name}.`;
}
