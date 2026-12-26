/** Slots and deliveries in memory, under the rules the API will have. */
import { Post } from "../../../document-models/post/index.js";
import { waitsForLink } from "../../../lib/deliveries.js";
import { whereLeads } from "../../../lib/new-channel.js";
import { can } from "../../../lib/roles.js";
import { slotAt } from "../../../lib/slots.js";
import { answer, change, Failed, fail } from "./memory-actions.js";
import type { Memory } from "./memory-newsroom.js";
import { Refused } from "./memory-posts.js";
import type {
  DeliveryActions,
  PlanActions,
  PostLink,
  PostState,
  SlotChoice,
} from "./newsroom.js";
import { arePlacesAsSeen, conflictWith } from "./revision.js";
import { addressOf, shortAddress } from "./page-address.js";
import { whyNotNowIn } from "./now.js";
import { GONE } from "./room.js";
import { titleOf } from "./standing.js";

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
        assertPublishing(memory);
        const { state } = memory.post(postId);
        const why = whyNotNowIn(
          state,
          memory.rules(),
          memory.moduleOf,
          memory.channelState,
          (id) => memory.channel(id)?.name ?? GONE,
        );
        if (why !== null) throw fail("REFUSED", why);
        change(memory, postId, "publishNow", ({ by, at }) => [
          actions.schedule({ slotAt: at, by, at }),
        ]);
      }),
  };
}

/** Nothing goes out while whoever runs the server has stopped it. */
function assertPublishing(memory: Memory) {
  if (!memory.isPublishing()) throw fail("PUBLISHING_OFF");
}

export function deliveryActions(memory: Memory): DeliveryActions {
  /** The place as the person saw it, or a conflict. */
  const seenOf = (postId: string, channelId: string, seenAt: string) => {
    const { state } = memory.post(postId);
    const delivery = state.deliveries.find(
      (one) => one.channelId === channelId,
    );
    if (!delivery) throw new Refused("DestinationNotFound");
    const seen = { seenPlaces: [{ channelId, at: seenAt }] };
    return { state, seen, delivery };
  };
  const record = (
    postId: string,
    channelId: string,
    seenAt: string,
    status: "SENT" | "QUEUED" | "SKIPPED",
    url?: string,
  ) => {
    const { seen, delivery } = seenOf(postId, channelId, seenAt);
    const { attempts } = delivery;
    const steps = ({ by, at }: { by: { id: string }; at: string }) => [
      actions.recordDelivery({ channelId, status, url, attempts, by, at }),
    ];
    change(memory, postId, "handleDelivery", steps, seen);
  };
  /** The places that wait for the link of this one. */
  const waitingFor = (state: PostState, channelId: string) =>
    state.destinations.some(
      (one) => one.channelId === channelId && one.role === "MAIN",
    ) &&
    state.destinations.some(
      (place) =>
        waitsForLink(place, memory.moduleOf) &&
        state.deliveries.some(
          (one) =>
            one.channelId === place.channelId &&
            (one.status === "WAITING" || one.status === "QUEUED"),
        ),
    );
  const assertFresh = (postId: string, channelId: string, seenAt: string) => {
    const { state, seen } = seenOf(postId, channelId, seenAt);
    if (!arePlacesAsSeen(state, seen.seenPlaces)) {
      throw new Failed(conflictWith(memory.post(postId), "place"));
    }
    return state;
  };
  return {
    confirmSent: (postId, channelId, seenAt, link) =>
      answer(memory, () => {
        const state = assertFresh(postId, channelId, seenAt);
        if (link) assertLink(memory, channelId, link);
        else if (waitingFor(state, channelId)) throw fail("LINK_NEEDED");
        record(postId, channelId, seenAt, "SENT", link?.url);
      }),
    sendAgain: (postId, channelId, seenAt) =>
      answer(memory, () => {
        assertPublishing(memory);
        const state = assertFresh(postId, channelId, seenAt);
        const place = state.destinations.find(
          (one) => one.channelId === channelId,
        );
        // What it points to is off the blog.
        const pointsNowhere =
          state.offBlogAt !== null &&
          place !== undefined &&
          waitsForLink(place, memory.moduleOf);
        if (pointsNowhere) throw fail("ONLY_SKIP");
        record(postId, channelId, seenAt, "QUEUED");
      }),
    skip: (postId, channelId, seenAt) =>
      answer(memory, () => record(postId, channelId, seenAt, "SKIPPED")),
    saveLink: (postId, channelId, seenAt, link) =>
      answer(memory, () => {
        assertFresh(postId, channelId, seenAt);
        assertLink(memory, channelId, link);
        record(postId, channelId, seenAt, "SENT", link.url);
      }),
    changeRefused: (postId, channelId, input, seenAt) =>
      answer(memory, () => {
        const { seen } = seenOf(postId, channelId, seenAt);
        const steps = ({ by, at }: { by: { id: string }; at: string }) => [
          actions.reopenDestination({ channelId, ...input, by, at }),
        ];
        change(memory, postId, "handleDelivery", steps, seen);
      }),
    takeOffBlog: (postId) =>
      answer(memory, () => {
        assertPublishing(memory);
        change(memory, postId, "takeOffBlog", ({ by, at }) => [
          actions.takeOffBlog({ by, at }),
        ]);
      }),
  };
}

/** Pretends a page that only subscribers can open. */
const PRIVATE = /subscribers/;

function assertLink(
  memory: Memory,
  channelId: string,
  { url, hasOpened = false }: PostLink,
) {
  const why = linkProblem(memory, channelId, url);
  if (why !== null) throw fail("LINK", why);
  if (PRIVATE.test(url) && !hasOpened) throw fail("LINK_UNSURE");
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
