/** What the server knows of places and doesn't write into the post, in memory. */
import { pointsToMain } from "../../../document-models/shared/checks.js";
import { isWithdrawn, waitsForLink } from "../../../lib/deliveries.js";
import { publishInput } from "../../../lib/publish-input.js";
import type { Memory, Server } from "./memory-newsroom.js";
import type {
  Delivery,
  KnownPlace,
  KnownPost,
  MayBeOut,
  PlaceCopy,
  PostDoc,
  PostState,
} from "./newsroom.js";
import { addressOf } from "./page-address.js";
import { isPending } from "./places.js";

const OUT = ["SENT", "SENDING", "UNCLEAR"] as const;
const isOut = (status: Delivery["status"]): status is MayBeOut["state"] =>
  OUT.some((one) => one === status);

export const EARLIER_UNSURE =
  "An earlier version of this post may be out here, as nobody can say what became of it. Look at the channel. If it is there, say so, or take it down there. If it isn’t, send this again.";
export const STILL_WAITING =
  "An earlier send of this post to this channel hasn’t ended yet and can still arrive, so Masthead is still waiting for it. Nothing is sent again until it has ended, or whoever runs the Switchboard has restarted it. Then look at the channel, and decide.";

/** What may be out of rounds that the post has forgotten. */
export function createNotes() {
  const notes = new Map<string, Map<string, string>>();
  const docs = new WeakMap<PostDoc, { doc: PostDoc; says: string }>();

  function outOf({ id, state }: PostDoc): MayBeOut[] {
    const now = state.deliveries.flatMap((one): MayBeOut[] => {
      const { channelId, status, at, url } = one;
      const isOff = channelId === "blog" && state.offBlogAt !== null;
      if (isOff || !isOut(status)) return [];
      return [{ channelId, state: status, at, url: url ?? null }];
    });
    const before = [...(notes.get(id) ?? [])]
      .filter(([channelId]) => !now.some((one) => one.channelId === channelId))
      .map(([channelId, at]) => ({
        ...{ channelId, at },
        ...{ state: "UNCLEAR" as const, url: null },
      }));
    return [...now, ...before];
  }

  return {
    /** The post with where it may be. The same object for the same. */
    with(post: PostDoc): PostDoc {
      const mayBeOut = outOf(post);
      if (mayBeOut.length === 0) return post;
      const says = JSON.stringify(mayBeOut);
      const before = docs.get(post);
      if (before?.says === says) return before.doc;
      const doc = { ...post, mayBeOut };
      docs.set(post, { doc, says });
      return doc;
    },
    /** Nobody knows of it, and the post won't say so for long. */
    note(postId: string, channelId: string, at: string) {
      const its = notes.get(postId) ?? new Map<string, string>();
      notes.set(postId, its.set(channelId, at));
    },
    /** What a new round has to ask about before it sends anything there. */
    of: (postId: string): string[] => [...(notes.get(postId)?.keys() ?? [])],
  };
}

/** Whether teasers or copies wait for the link of this place. */
export const isAwaited = (
  { moduleOf }: Pick<Server, "moduleOf">,
  state: PostState,
  channelId: string,
): boolean =>
  state.destinations.some(
    (one) => one.channelId === channelId && one.role === "MAIN",
  ) &&
  state.destinations.some(
    (place) =>
      waitsForLink(place, moduleOf) && isPending(state, place.channelId),
  );

const FINAL = ["SENT", "SKIPPED"];

/** Whether somebody can say that it is there. */
export const canBeThere = (
  { isPublishing }: Pick<Server, "isPublishing">,
  { status }: Delivery,
): boolean =>
  ["UNCLEAR", "NEEDS_ACTION", "FAILED"].includes(status) ||
  (!isPublishing() && !FINAL.includes(status));

/** Whether somebody can leave it out. The blog can take back what it shows. */
export const canSkip = (
  { isPublishing }: Pick<Server, "isPublishing">,
  { channelId, status }: Delivery,
): boolean =>
  !FINAL.includes(status) &&
  (channelId === "blog" || status !== "SENDING" || !isPublishing());

/** As it would be sealed. Nothing changes a post here once it is on its way. */
function copyOf(
  memory: Memory,
  state: PostState,
  channelId: string,
): PlaceCopy | null {
  const module = memory.moduleOf(channelId);
  const place = state.destinations.find((one) => one.channelId === channelId);
  if (!module || !place) return null;
  const main = state.destinations.find(({ role }) => role === "MAIN");
  const url = state.deliveries.find(
    (one) => one.channelId === main?.channelId,
  )?.url;
  const { link, ...input } = publishInput(state, channelId, module, {
    link: url && URL.canParse(url) ? url : null,
    addressOf: ({ ref }) => memory.fileAddress(ref) ?? "",
    deliveryId: channelId,
  });
  // The server gives no text with a {link} left in it.
  if (input.text.includes("{link}")) return null;
  const { title, text, html, excerpt, tags, media } = input;
  return { title, text, html, excerpt, tags, media, link: link ?? null };
}

export function knownOf(memory: Memory, { id, state }: PostDoc): KnownPost {
  const placeOf = (delivery: Delivery): KnownPlace => {
    const { channelId, status, at, error, approved } = delivery;
    const role = state.destinations.find(
      (one) => one.channelId === channelId,
    )?.role;
    const channel = memory.channel(channelId);
    const module = memory.moduleOf(channelId);
    const byHand = module?.delivery.kind === "handoff" ? module.delivery : null;
    const pointsNowhere =
      role !== undefined && pointsToMain(role) && isWithdrawn(state);
    const waits = status === "UNCLEAR" && memory.isStillWaiting(channelId);
    const canConfirm = canBeThere(memory, delivery);
    return {
      ...{ channelId, status, at, error: error ?? null },
      triedAt: status === "QUEUED" || status === "WAITING" ? null : at,
      account: channel?.accountLabel ?? null,
      canRetry:
        (status === "UNCLEAR" || status === "FAILED") &&
        approved &&
        !pointsNowhere &&
        !waits,
      stillWaiting: waits ? STILL_WAITING : null,
      canConfirm: canConfirm && approved,
      needsLink: canConfirm && isAwaited(memory, state, channelId),
      canSkip: canSkip(memory, delivery),
      where: (channel && addressOf(channel)) ?? byHand?.openUrl ?? null,
      steps: status === "NEEDS_ACTION" ? (byHand?.steps ?? []) : [],
      copy: canConfirm ? copyOf(memory, state, channelId) : null,
    };
  };
  const held = memory.held().find(({ postId }) => postId === id) ?? null;
  return { held, places: state.deliveries.map(placeOf) };
}
