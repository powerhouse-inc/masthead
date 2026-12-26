/**
 * What stands in the way of moving a post on the board: who may do it, what the
 * post still lacks, and whom it waits for.
 */
import { approvalState } from "../../../document-models/post/approval.js";
import { blocking, problems } from "../../../lib/compose.js";
import { can } from "../../../lib/roles.js";
import { channelStateIn } from "./channel-state.js";
import { OFFLINE } from "./moving-slots.js";
import type { PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { titleOf } from "./standing.js";
import { awaitsReviewBy, noWay, waitOf, waitsFor } from "./waiting.js";

export const quoted = (post: PostDoc) => `“${titleOf(post)}”`;

const isOwn = ({ author }: PostState, { me }: Room) => author?.id === me.id;
const mayWork = (state: PostState, room: Room) =>
  can(room.me.role, "submitPost", isOwn(state, room));
export const mayArchive = ({ me }: Room) => can(me.role, "archive", false);

/** Why this person can do nothing with the post here, or null if they can. */
export function whyStays(
  post: PostDoc | undefined,
  room: Room,
  isOnline: boolean,
): string | null {
  if (!post) return "This post isn’t there any more.";
  const { state } = post;
  const title = quoted(post);
  if (state.status === "PUBLISHING") {
    return `${title} is going out, so nothing can move it now.`;
  }
  const paused = isOnline ? null : OFFLINE;
  if (mayArchive(room)) return paused;
  if (state.status === "PUBLISHED") {
    return `${title} is out. Only editors and admins can put it away.`;
  }
  if (state.status === "ARCHIVED") {
    return `${title} was put away. Only editors and admins can bring it back.`;
  }
  if (mayWork(state, room)) return paused;
  const writer = state.author ? room.shortName(state.author.id) : "somebody";
  return `This is ${writer}’s post. ${state.author ? writer : "They"} and the editors can move it.`;
}

/** What is still in the way of a review, or null if nothing is. */
export function whyNotReady(state: PostState, room: Room): string | null {
  const found = blocking(
    problems(state, room.moduleOf, channelStateIn(room)),
  ).map(({ channelId, code, message }) => {
    const name = channelId === null ? "" : room.channelName(channelId);
    // A missing title is the post's, wherever it was noticed.
    const isNamed = code === "title-missing" || message.startsWith(name);
    return isNamed ? message : `${name}: ${message}`;
  });
  const hasMain = state.destinations.some(({ role }) => role === "MAIN");
  if (hasMain && !state.slug) found.push("Give the post an address.");
  if (found.length === 0) return null;
  const [first, ...rest] = new Set(found);
  const more = rest.length === 0 ? "" : ` And ${rest.length} more.`;
  return `It isn’t ready for a review. ${first}${more}`;
}

/** Why this person can't answer a post in review, or null if they can. */
export function whyNotReview(state: PostState, room: Room): string | null {
  const { me, rules } = room;
  if (awaitsReviewBy(state, me.id, rules)) return null;
  if (!can(me.role, "review", false)) {
    return "Authors write. Editors and admins approve.";
  }
  const who = waitsFor(state, room);
  const rest = who === null ? noWay(state, room) : `It waits for ${who}.`;
  const mine = state.contributors.filter(({ id }) => id === me.id);
  // Somebody may have approved the words of others and then changed some.
  const lacksOthers =
    mine.length > 0 &&
    approvalState({ ...state, contributors: mine }, rules).missing > 0;
  const why = lacksOthers
    ? "You can’t approve your own words."
    : "You have approved it already.";
  return `${why} ${rest}`;
}

/** Whether the post is approved once this person says yes. */
export function isLastYes(state: PostState, { me, rules }: Room): boolean {
  const wait = waitOf(state, rules);
  if ("lacking" in wait || wait.roughly) return false;
  const { needed, ways } = wait;
  return ways.length === 0
    ? needed.length === 1 && needed[0] === me.id
    : needed.length === 0 &&
        ways.some(({ count, from }) => count === 1 && from.includes(me.id));
}

export const whoReads = (state: PostState, room: Room, end = ".") => {
  const who = waitsFor(state, room);
  return who === null
    ? (noWay(state, room) ?? "")
    : `It waits for ${who}${end}`;
};
