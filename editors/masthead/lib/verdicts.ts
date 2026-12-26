/**
 * Who may say yes or no to a text in review: a post, or one place of it whose
 * text was changed on its way. A yes has to be asked for. A no counts from
 * everybody who reviews, also after their own yes and to words of their own.
 */
import {
  approvalState,
  destinationApprovalState,
} from "../../../document-models/post/approval.js";
import { blocking, problems } from "../../../lib/compose.js";
import { can } from "../../../lib/roles.js";
import { channelStateIn } from "./channel-state.js";
import type { PostState } from "./newsroom.js";
import { problemSays } from "./now.js";
import type { Room } from "./room.js";
import { approversOf } from "./standing.js";
import {
  awaitsPlace,
  awaitsReviewBy,
  isEnoughFrom,
  noWay,
  waitsFor,
  wayOutSays,
} from "./waiting.js";

const mayReview = ({ me }: Room) => can(me.role, "review", false);

/**
 * Who has to say yes to a text that isn't in review yet, and whether this
 * person's yes is all it takes. Then a review is only a step to the approval.
 */
export function beforeReview(
  state: PostState,
  room: Room,
): { isUpToMe: boolean; says: string } {
  const { me, rules } = room;
  // Nobody has written on an empty page yet, and whoever looks at it will.
  const written =
    state.contributors.length > 0
      ? state
      : { ...state, contributors: [{ id: me.id, approvedBy: [] }] };
  if (mayReview(room) && isEnoughFrom(written, me.id, rules)) {
    const says = "You can approve it yourself once it is in review.";
    return { isUpToMe: true, says };
  }
  const who = waitsFor(written, room);
  const inReview = { ...written, status: "IN_REVIEW" as const };
  const says =
    who === null
      ? `Nobody can approve it yet. ${wayOutSays(written, room)}`
      : awaitsReviewBy(inReview, me.id, rules)
        ? `Once it is in review, it waits for ${who}.`
        : "Someone else has to approve it before it can go out.";
  return { isUpToMe: false, says };
}

/** Whether this person can ask for changes now. */
export const mayAsk = (
  state: PostState,
  room: Room,
  channelId?: string,
): boolean =>
  mayReview(room) &&
  (channelId === undefined
    ? state.status === "IN_REVIEW"
    : state.deliveries.some(
        (one) => one.channelId === channelId && one.status === "NEEDS_APPROVAL",
      ));

/** Whether asking for changes takes back what they have said before. */
export const hasApproved = (state: PostState, { me }: Room): boolean =>
  approversOf(state).includes(me.id);

/** Why it can't get this person's yes, for where it says already who can. */
export function whyNotMine(
  state: PostState,
  room: Room,
  channelId?: string,
): string | null {
  const { me, rules } = room;
  const isAsked =
    channelId === undefined
      ? awaitsReviewBy(state, me.id, rules)
      : awaitsPlace(state, channelId, me.id, rules);
  if (isAsked) return null;
  if (!mayReview(room)) return "Authors write. Editors and admins approve.";
  const place = state.deliveries.find((one) => one.channelId === channelId);
  const { contributors } = place ?? state;
  const mine = contributors.filter(({ id }) => id === me.id);
  const own = place
    ? destinationApprovalState(state, { ...place, contributors: mine }, rules)
    : approvalState({ ...state, contributors: mine }, rules);
  // Somebody may have approved the words of others and then changed some.
  return !rules.allowSelfApproval && mine.length > 0 && own.missing > 0
    ? "You can’t approve your own words."
    : "You have approved it already.";
}

/** Why a text in review can't get this person's yes, or null if it can. */
export function whyNotApprove(
  state: PostState,
  room: Room,
  channelId?: string,
): string | null {
  const why = whyNotMine(state, room, channelId);
  if (why === null || !mayReview(room)) return why;
  const who = waitsFor(state, room, channelId);
  return `${why} ${who === null ? noWay(state, room, channelId) : `It waits for ${who}.`}`;
}

/**
 * What would stop the post, or one place of it, although everybody has approved
 * it. A yes says that this may go out, so the server takes none before that.
 */
export function whyNotReady(
  state: PostState,
  room: Room,
  channelId?: string,
): string | null {
  const isWhole = channelId === undefined;
  const hasMain = state.destinations.some(({ role }) => role === "MAIN");
  const first = blocking(
    problems(state, room.moduleOf, channelStateIn(room)),
  ).find((one) => isWhole || one.channelId === channelId);
  const what = first
    ? problemSays(first, room.channelName)
    : isWhole && hasMain && !state.slug
      ? "Give the post an address."
      : null;
  return what && `It can’t go out like this. ${what}`;
}
