/**
 * Moving a post on the board: the one action that it means, what comes of it,
 * and why it isn't possible. The documents decide; this asks the same functions
 * before the drop.
 */
import { approvalState } from "../../../document-models/post/approval.js";
import { blocking, problems } from "../../../lib/compose.js";
import { can } from "../../../lib/roles.js";
import { COLUMN_NAMES, columnOf, STEPS, type Column } from "./board.js";
import { channelStateIn } from "./channel-state.js";
import { freeSlots } from "./gaps.js";
import type { Arrow, MoveRules, Target } from "./moving.js";
import type { PostDoc, PostState } from "./newsroom.js";
import { whyHeld, whyRefused } from "./places.js";
import { needsSlot } from "./plan-look.js";
import type { Room } from "./room.js";
import { isLate } from "./runsheet.js";
import { goesOut, isApproved, slotOf, titleOf } from "./standing.js";
import { capital } from "./time.js";
import { awaitsReviewBy, noWay, waitOf, waitsFor } from "./waiting.js";

/** What a drop does. The screen carries it out. */
export type BoardMove =
  | { kind: "stay" }
  | { kind: "submit" }
  /** Approved, but not by the rules of today. */
  | { kind: "resubmit" }
  | { kind: "withdraw" }
  /** Both open the text. Nobody answers words that they haven't read. */
  | { kind: "approve" }
  | { kind: "ask" }
  | { kind: "schedule"; at: number; slotId: string }
  | { kind: "archive" }
  | { kind: "restore" };

const isColumn = (key: string): key is Column => key in COLUMN_NAMES;
const quoted = (post: PostDoc) => `“${titleOf(post)}”`;

const isOwn = ({ author }: PostState, { me }: Room) => author?.id === me.id;
const mayWork = (state: PostState, room: Room) =>
  can(room.me.role, "submitPost", isOwn(state, room));
const mayArchive = ({ me }: Room) => can(me.role, "archive", false);

// ── who and what stays ────────────────────────────────────────────────────

/** Why this person can do nothing with the post here, or null if they can. */
function whyStays(
  post: PostDoc | undefined,
  room: Room,
  isOnline: boolean,
): string | null {
  if (!post) return "This post isn’t there any more.";
  if (!isOnline) return "You are offline. Move it once the connection is back.";
  const { state } = post;
  const title = quoted(post);
  if (state.status === "PUBLISHING") {
    return `${title} is going out, so nothing can move it now.`;
  }
  if (mayArchive(room)) return null;
  if (state.status === "PUBLISHED") {
    return `${title} is out. Only editors and admins can put it away.`;
  }
  if (state.status === "ARCHIVED") {
    return `${title} was put away. Only editors and admins can bring it back.`;
  }
  if (mayWork(state, room)) return null;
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
  const [first, ...rest] = new Set(found);
  if (first === undefined) return null;
  const more = rest.length === 0 ? "" : ` And ${rest.length} more.`;
  return `It isn’t ready for a review. ${first}${more}`;
}

/** Why this person can't answer a post in review, or null if they can. */
function whyNotReview(state: PostState, room: Room): string | null {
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
function isLastYes(state: PostState, { me, rules }: Room): boolean {
  const wait = waitOf(state, rules);
  if ("lacking" in wait || wait.roughly) return false;
  const { needed, ways } = wait;
  return ways.length === 0
    ? needed.length === 1 && needed[0] === me.id
    : needed.length === 0 &&
        ways.some(({ count, from }) => count === 1 && from.includes(me.id));
}

const whoReads = (state: PostState, room: Room, end = ".") => {
  const who = waitsFor(state, room);
  return who === null
    ? (noWay(state, room) ?? "")
    : `It waits for ${who}${end}`;
};

// ── the rules ─────────────────────────────────────────────────────────────

/** With the step that the post was at, to tell later what has happened. */
interface Offer extends Target {
  status: PostState["status"];
}

export type BoardRules = Omit<MoveRules, "drop"> & {
  /** What dropping it there would do. Null if that isn't possible. */
  moveTo(id: string, key: string): BoardMove | null;
};

const VERBS: Record<Exclude<BoardMove["kind"], "stay">, string> = {
  submit: "Ask for review",
  resubmit: "Ask for review again",
  withdraw: "Take it back",
  approve: "Read and approve",
  ask: "Read and send back",
  schedule: "Give it a slot",
  archive: "Archive it",
  restore: "Bring it back",
};

/** The step that comes next, as long as nobody chooses another. */
const NEXT: Partial<Record<Column, Column>> = {
  IDEA: "IN_REVIEW",
  DRAFT: "IN_REVIEW",
  CHANGES_REQUESTED: "IN_REVIEW",
  IN_REVIEW: "APPROVED",
  APPROVED: "OUT",
};

/** Where a post comes back to from the archive. */
const backTo = ({ publishedAt }: PostState): Column =>
  publishedAt ? "OUT" : "DRAFT";

export function boardRules(
  posts: readonly PostDoc[],
  room: Room,
  now: number,
  isOnline: boolean,
  /** How many columns stand side by side. */
  perRow: number,
): BoardRules {
  const { times, me } = room;
  const byId = new Map(posts.map((post) => [post.id, post]));

  /** Out: it goes there by itself, and all that it can lack is a slot. */
  function lookOut({ state }: PostDoc): BoardMove | string {
    if (state.status !== "APPROVED") return "It has to be approved first.";
    if (!isApproved(state, room.rules)) {
      return "It was approved, but not by the rules of today. Somebody has to approve it again first.";
    }
    const at = slotOf(state);
    if (at !== null && !needsSlot(state, room, now)) {
      const when = times.whenAt(at, now);
      if (!goesOut(state, room)) {
        return [`It has its slot ${when}.`, ...whyHeld(state, room)].join(" ");
      }
      return at > now
        ? `It goes out by itself, ${when}.`
        : isLate(at, now)
          ? "It goes out by itself, as soon as the server gets to it."
          : "It goes out by itself, any moment now.";
    }
    const refused = whyRefused(state, room);
    if (refused !== null) return refused;
    if (!can(me.role, "schedule", false)) {
      return "Editors and admins choose the slot.";
    }
    const free = freeSlots(posts, room, now, 1).at(0);
    return free
      ? { kind: "schedule", at: free.at, slotId: free.slot.id }
      : "There is no free slot. An admin sets the weekly slots in the settings.";
  }

  /** What it would do, or why not. */
  function look(post: PostDoc, to: Column): BoardMove | string {
    const { state } = post;
    const from = columnOf(state);
    if (from === to) return { kind: "stay" };
    if (from === "ARCHIVED") {
      const home = backTo(state);
      if (to === home) return { kind: "restore" };
      return home === "OUT"
        ? "It was out already, so it comes back to Out."
        : "It comes back as a draft. Move it to Drafts.";
    }
    if (to === "ARCHIVED") {
      return mayArchive(room)
        ? { kind: "archive" }
        : "Only editors and admins can put a post away.";
    }
    if (from === "OUT")
      return "It is out. What the platforms have stays there.";
    switch (to) {
      case "IDEA":
        return "Only a new post is an idea.";
      case "DRAFT":
        if (from === "IDEA") {
          return "It becomes a draft by itself, as soon as somebody writes its text.";
        }
        if (from === "CHANGES_REQUESTED") {
          return "Its writers have it already. Change the text, then ask for a review again.";
        }
        return { kind: "withdraw" };
      case "IN_REVIEW":
        if (from === "APPROVED" && isApproved(state, room.rules)) {
          return "It is approved. It comes back here by itself if somebody changes the text.";
        }
        return (
          whyNotReady(state, room) ?? {
            kind: from === "APPROVED" ? "resubmit" : "submit",
          }
        );
      case "CHANGES_REQUESTED":
        if (from !== "IN_REVIEW") {
          return "Only a post in review can be sent back.";
        }
        return whyNotReview(state, room) ?? { kind: "ask" };
      case "APPROVED":
        if (from !== "IN_REVIEW") {
          return "Somebody has to review it first. Move it to In review.";
        }
        return whyNotReview(state, room) ?? { kind: "approve" };
      case "OUT":
        return lookOut(post);
    }
  }

  function says({ state }: PostDoc, move: BoardMove): string {
    switch (move.kind) {
      case "stay":
        return "It is here now.";
      case "submit":
        return whoReads(state, room, " then.");
      case "resubmit":
        return `It was approved, but not by the rules of today. ${whoReads(state, room, " then.")}`;
      case "withdraw":
        return state.status === "APPROVED"
          ? "Its approval is gone then. It needs another review before it can go out."
          : "Nobody is asked to read it any more, until it goes to review again.";
      case "approve":
        return isLastYes(state, room)
          ? "Its text opens first, and you approve it there."
          : "Its text opens first, and you approve it there. Somebody else has to approve it, too.";
      case "ask":
        return "Its text opens first, and you say there what should change.";
      case "schedule": {
        const when = times.whenAt(move.at, now);
        const held = whyHeld(state, room);
        return held.length === 0
          ? `It gets the next free one, and goes out ${when}.`
          : [`It gets the next free one, ${when}.`, ...held].join(" ");
      }
      case "archive":
        return archiveSays(state, room, now);
      case "restore":
        return backTo(state) === "OUT"
          ? "It stands with what is out again."
          : "It is a draft again.";
    }
  }

  function target(id: string, key: string): Offer | null {
    const post = byId.get(id);
    if (!post || !isColumn(key)) return null;
    const { status } = post.state;
    const place = COLUMN_NAMES[key];
    const stays = whyStays(post, room, isOnline);
    const move = stays ?? look(post, key);
    if (typeof move === "string") {
      return { key, verb: "", place, says: "", why: move, status };
    }
    const isHome = move.kind === "stay";
    const verb = isHome
      ? ""
      : move.kind === "submit" && status === "CHANGES_REQUESTED"
        ? VERBS.resubmit
        : VERBS[move.kind as keyof typeof VERBS];
    const then = says(post, move);
    return { key, verb, place, says: then, why: null, isHome, status };
  }

  function startOf(id: string): string | null {
    const post = byId.get(id);
    if (!post) return null;
    const from = columnOf(post.state);
    return from === "ARCHIVED" ? backTo(post.state) : (NEXT[from] ?? from);
  }

  return {
    nameOf(id) {
      const post = byId.get(id);
      return post ? titleOf(post) : "This post";
    },
    whyNot: (id) => whyStays(byId.get(id), room, isOnline),
    nowhere: "This post isn’t there any more.",
    startOf,
    next(_, from, arrow: Arrow) {
      const index = (STEPS as readonly string[]).indexOf(from);
      if (index === -1) return null;
      const step = arrow === "left" || arrow === "right" ? 1 : perRow;
      const isOn = arrow === "right" || arrow === "down";
      return STEPS[index + (isOn ? step : -step)] ?? null;
    },
    aside(id) {
      const post = byId.get(id);
      const isPossible =
        post !== undefined &&
        post.state.status !== "ARCHIVED" &&
        mayArchive(room);
      return isPossible ? { key: "ARCHIVED", label: VERBS.archive } : null;
    },
    target,
    news(id, _, before) {
      const post = byId.get(id);
      const was = before && "status" in before ? before.status : undefined;
      return !post || was === undefined || was === post.state.status
        ? "This has just changed."
        : hasMoved(post.state, was, room);
    },
    moveTo(id, key) {
      const post = byId.get(id);
      if (!post || !isColumn(key)) return null;
      if (whyStays(post, room, isOnline) !== null) return null;
      const move = look(post, key);
      return typeof move === "string" ? null : move;
    },
  };
}

/** What others have just done to a post that somebody has in hand. */
function hasMoved(state: PostState, was: unknown, { shortName }: Room): string {
  const { status, reviews } = state;
  const reviewer = reviews.at(-1)?.reviewer.id;
  const who = reviewer === undefined ? "somebody" : shortName(reviewer);
  const has = who === "you" ? "have" : "has";
  switch (status) {
    case "APPROVED":
      return `${capital(who)} ${has} just approved it.`;
    case "CHANGES_REQUESTED":
      return `${capital(who)} ${has} just sent it back.`;
    case "IN_REVIEW":
      return was === "APPROVED"
        ? "It has just gone back to review."
        : "It has just gone to review.";
    case "DRAFT":
      return was === "IDEA"
        ? "It has a text now, so it is a draft."
        : "It is a draft again.";
    case "ARCHIVED":
      return "It was just put away.";
    case "PUBLISHED":
    case "PUBLISHING":
      return "It has just gone out.";
    case "IDEA":
      return "This has just changed.";
  }
}

function archiveSays(state: PostState, { times }: Room, now: number): string {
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

// ── before and after ──────────────────────────────────────────────────────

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
      yes: VERBS.withdraw,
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
    yes: VERBS.archive,
  };
}

/** What to say once it is done. `post` is the one after the move. */
export function movedSays(move: BoardMove, post: PostDoc, room: Room): string {
  const title = quoted(post);
  switch (move.kind) {
    case "submit":
    case "resubmit":
      return `${title} is in review. ${whoReads(post.state, room)}`;
    case "withdraw":
      return `${title} is a draft again.`;
    case "archive":
      return `${title} is in the archive.`;
    case "restore":
      return `${title} is back in ${COLUMN_NAMES[columnOf(post.state)]}.`;
    default:
      return "";
  }
}
