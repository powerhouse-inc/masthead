/** Before and after a move on the board: what gets lost, and the way back. */
import type { BoardMove } from "./board-moves.js";
import { COLUMN_NAMES, columnOf, isOlder } from "./board.js";
import { whoReads, whyNotReady } from "./board-why.js";
import type { PostDoc, PostState } from "./newsroom.js";
import type { Room } from "./room.js";
import { isOnBlog, quoted, slotOf } from "./standing.js";

export function archiveSays(
  state: PostState,
  { times }: Room,
  now: number,
): string {
  if (state.status === "PUBLISHED") {
    return "It stays online, and is out of the way here.";
  }
  const at = slotOf(state);
  const slot =
    at === null
      ? "Nothing goes out."
      : at > now
        ? `It loses its slot ${times.whenAt(at, now)}, and doesn’t go out.`
        : "It doesn’t go out.";
  return `${slot} Brought back, it is a draft.`;
}

/** Another action that puts the post back exactly as it was. */
export type WayBack = "withdraw" | "submit" | "restore" | "archive";

export function wayBack(
  { state }: PostDoc,
  { kind }: BoardMove,
  room: Room,
): WayBack | null {
  const { status, schedule } = state;
  switch (kind) {
    case "submit":
      return status === "DRAFT" && !state.returnReason ? "withdraw" : null;
    case "withdraw":
      // The way back asks for all that the first way asked for.
      return status === "IN_REVIEW" &&
        !state.returnReason &&
        whyNotReady(state, room) === null
        ? "submit"
        : null;
    case "archive":
      return status === "PUBLISHED" || (status === "DRAFT" && !schedule)
        ? "restore"
        : null;
    case "restore":
      return "archive";
    default:
      return null;
  }
}

/**
 * Whether nobody has gone on with the post since it was moved. A comment is no
 * reason to refuse Undo.
 */
export const isAsLeft = ({ state: left }: PostDoc, { state }: PostDoc) =>
  state.status === left.status &&
  state.contentRevision === left.contentRevision &&
  state.reviews.length === left.reviews.length &&
  state.schedule?.slotAt === left.schedule?.slotAt;

/** Why an Undo of a step stays away from it, or null if it is as it was left. */
export const goneOnSays = (left: PostDoc, now: PostDoc): string | null =>
  isAsLeft(left, now)
    ? null
    : `Somebody has gone on with ${quoted(now)} since, so it stays where it is.`;

export interface Question {
  title: string;
  says: string;
  yes: string;
}

/** What to ask first, because it is lost for good. Null if nothing is. */
export function sureOf(
  post: PostDoc,
  move: BoardMove,
  room: Room,
  now: number,
): Question | null {
  const { state } = post;
  if (move.kind === "withdraw" && state.status === "APPROVED") {
    const at = slotOf(state);
    const when =
      at !== null && at > now
        ? ` Without one, it doesn’t go out ${room.times.whenAt(at, now)}.`
        : "";
    return {
      title: "Take it back to drafts?",
      says: `The approval of ${quoted(post)} is gone then, and it needs another review.${when}`,
      yes: "Take it back",
    };
  }
  if (move.kind !== "archive") return null;
  const isSmall =
    state.status === "PUBLISHED" ||
    ((state.status === "DRAFT" || state.status === "IDEA") && !state.schedule);
  if (isSmall) return null;
  const review =
    state.status === "APPROVED" || state.status === "IN_REVIEW"
      ? " It needs a review again after that."
      : "";
  return {
    title: "Put it away?",
    says: `${quoted(post)}: ${archiveSays(state, room, now)}${review}`,
    yes: "Archive it",
  };
}

/** What to say once it is done. `post` is the one after the move. */
export function movedSays(
  move: BoardMove,
  post: PostDoc,
  room: Room,
  now: number,
): string {
  const title = quoted(post);
  switch (move.kind) {
    case "submit":
    case "resubmit":
      return `${title} is in review. ${whoReads(post.state, room)}`;
    case "withdraw":
      return `${title} is a draft again.`;
    case "archive":
      // Putting it away takes nothing from its readers.
      return isOnBlog(post.state)
        ? `${title} is in the archive. It stays on the blog.`
        : `${title} is in the archive.`;
    case "restore": {
      const place = COLUMN_NAMES[columnOf(post.state)];
      const where = isOlder(post.state, room, now)
        ? ", among the older posts"
        : "";
      return `${title} is back in ${place}${where}.`;
    }
    default:
      return "";
  }
}
