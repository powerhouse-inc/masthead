/**
 * What the app says after somebody has done something. It says what becomes of
 * the post, so it reads the post as it is after the change, never before. And it
 * names the post: by then, another one may be on the screen.
 */
import { asksFirst } from "./may-be-out.js";
import type { PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { strandedPlaces, upcoming } from "./runsheet.js";
import {
  heldPlaces,
  inSentence,
  whyHeld,
  whyRefused,
  whyStuck,
} from "./places.js";
import { isApproved, missedSlotOf, quoted, slotOf } from "./standing.js";
import { joined } from "./time.js";
import { waitsFor } from "./waiting.js";

type Verdict = "approved" | "waiting";

const stillWaits = (
  what: string,
  state: PostState,
  room: Room,
  channelId?: string,
) => {
  const who = waitsFor(state, room, channelId);
  return who === null
    ? `You approved ${what}. Too few others can approve it as well.`
    : `You approved ${what}. It still waits for ${who}.`;
};

/** When an approved post goes out, and which of its places get nothing. */
function goesOutAt(
  state: PostState,
  at: number,
  what: string,
  room: Room,
  now: number,
): string {
  const isHeld = heldPlaces(state, room).length === state.destinations.length;
  const goes = `${what} goes out ${room.times.whenAt(at, now)}.`;
  return [...(isHeld ? [] : [goes]), ...whyHeld(state, room)].join(" ");
}

export function approvedSays(
  verdict: Verdict,
  post: PostDoc,
  room: Room,
  now: number,
): string {
  const { state } = post;
  const title = quoted(post);
  if (verdict === "waiting") return stillWaits(title, state, room);
  if (missedSlotOf(state, room.rules) !== null) {
    return `${title} is approved, but its slot has passed. Choose a new one.`;
  }
  const at = slotOf(state);
  return at === null
    ? [
        `${title} is approved. It still needs a slot.`,
        ...whyHeld(state, room),
      ].join(" ")
    : `${title} is approved. ${goesOutAt(state, at, "It", room, now)}${asksFirst(post, room)}`;
}

/** After somebody has asked for changes: who has to make them. */
export function sentBackSays(post: PostDoc, { me, shortName }: Room): string {
  const { author, contributors } = post.state;
  const title = quoted(post);
  if (author && author.id !== me.id)
    return `Sent ${title} back to ${shortName(author.id)}.`;
  const others = contributors.filter(({ id }) => id !== me.id);
  return others.length > 0
    ? `Sent ${title} back to ${joined(others.map(({ id }) => shortName(id)))}.`
    : `Sent ${title} back. It is yours to change.`;
}

/** After the post got a slot. */
export function plannedSays(post: PostDoc, room: Room, now: number): string {
  const { state } = post;
  const title = quoted(post);
  const at = slotOf(state) ?? now;
  const refused = whyRefused(state, room);
  if (refused !== null) {
    return `${title} has its slot ${room.times.whenAt(at, now)}, and misses it unless it is changed. ${refused}`;
  }
  return isApproved(state, room.rules)
    ? `${goesOutAt(state, at, title, room, now)}${asksFirst(post, room)}`
    : `${title} has its slot ${room.times.whenAt(at, now)}. It goes out if it is approved by then.`;
}

/** After two posts have traded their slots, or one has taken that of the other. */
export function swappedSays(
  post: PostDoc,
  other: PostDoc,
  room: Room,
  now: number,
): string {
  const rest =
    slotOf(other.state) === null
      ? `${quoted(other)} has no slot now.`
      : plannedSays(other, room, now);
  return `${plannedSays(post, room, now)} ${rest}`;
}

/** After Undo. Another post may be open by then. */
export const undoneFor = (title: string): string => `Undone for ${title}.`;

/** The same after a change of its slot, with the post as it is then. */
export const undoneSays = (post: PostDoc): string =>
  slotOf(post.state) === null
    ? `Undone. ${quoted(post)} has no slot again and needs one.`
    : undoneFor(quoted(post));

/**
 * What a slot would mean for the post, before it gets it. `plannedSays` tells
 * the same afterwards.
 */
export function wouldSay({ state }: PostDoc, at: number, room: Room): string {
  const then: PostState = {
    ...state,
    schedule: { slotAt: new Date(at).toISOString(), slotId: null },
    missedAt: null,
    missedReason: null,
  };
  const refused = whyRefused(then, room);
  if (refused !== null) {
    return `It misses this slot unless it is changed. ${refused}`;
  }
  return isApproved(then, room.rules)
    ? ["It stays approved.", ...whyHeld(then, room)].join(" ")
    : "It goes out only if it is approved by then.";
}

/** Whether the place gets it at once, and if not, when or why not. */
function placeOf(
  post: PostDoc,
  channelId: string,
  room: Room,
  now: number,
): { isNow: boolean; says: string } {
  if (strandedPlaces(post.state, room, now).includes(channelId)) {
    const name = inSentence(channelId, room);
    const says = `There is no link to the main post, so ${name} gets nothing. Leave ${name} out.`;
    return { isNow: false, says };
  }
  const why = whyStuck(post.state, channelId, room);
  if (why !== null) return { isNow: false, says: why };
  const place = upcoming(post, room).find((one) => one.channelId === channelId);
  const isNow = place === undefined || (place.at !== null && place.at <= now);
  const when = isNow
    ? "now"
    : place.at === null
      ? "once the link is here"
      : room.times.whenAt(place.at, now);
  return { isNow, says: `It goes to ${room.channelName(channelId)} ${when}.` };
}

/** After a verdict on one place whose text was changed on its way. */
export const approvedPlaceSays = (
  verdict: Verdict,
  post: PostDoc,
  channelId: string,
  room: Room,
  now: number,
): string =>
  verdict === "waiting"
    ? stillWaits(`the change to ${quoted(post)}`, post.state, room, channelId)
    : `The change to ${quoted(post)} is approved. ${placeOf(post, channelId, room, now).says}`;

export function sentAgainSays(
  post: PostDoc,
  channelId: string,
  room: Room,
  now: number,
): string {
  const { isNow, says } = placeOf(post, channelId, room, now);
  return isNow
    ? `${quoted(post)} is on its way to ${room.channelName(channelId)} again.`
    : `${quoted(post)}: ${says}`;
}
