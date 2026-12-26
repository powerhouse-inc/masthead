/**
 * Moving a post on the board: the one action that it means, what comes of it,
 * and why it isn't possible. The documents decide; this asks the same functions
 * before the drop.
 */
import { can } from "../../../lib/roles.js";
import { archiveSays } from "./board-after.js";
import {
  isLastYes,
  mayArchive,
  whoReads,
  whyNotReady,
  whyStays,
} from "./board-why.js";
import { COLUMN_NAMES, columnOf, STEPS, type Column } from "./board.js";
import { freeSlots } from "./gaps.js";
import type { Arrow, MoveRules, Target } from "./moving.js";
import { OFFLINE } from "./moving-slots.js";
import type { PostDoc, PostState } from "./newsroom.js";
import { whyHeld, whyRefused } from "./places.js";
import { needsSlot } from "./plan-look.js";
import type { Room } from "./room.js";
import { isLate } from "./runsheet.js";
import { goesOut, isApproved, slotOf, titleOf } from "./standing.js";
import { capital } from "./time.js";
import { hasApproved, mayAsk, whyNotApprove } from "./verdicts.js";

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

/** With the step that the post was at, to tell later what has happened. */
interface Offer extends Target {
  status: PostState["status"];
}

export type BoardRules = Omit<MoveRules, "drop" | "news"> & {
  /** What others have just done to it. `before` is what a drop meant then. */
  news: NonNullable<MoveRules["news"]>;
  /** What dropping it there would do. Null if that isn't possible. */
  moveTo: (id: string, key: string) => BoardMove | null;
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
        return mayAsk(state, room)
          ? { kind: "ask" }
          : "Only editors and admins send a post back.";
      case "APPROVED":
        if (from !== "IN_REVIEW") {
          return "Somebody has to review it first. Move it to In review.";
        }
        return whyNotApprove(state, room) ?? { kind: "approve" };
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
        return hasApproved(state, room)
          ? "Its text opens first, and you say there what should change. That takes your approval back."
          : "Its text opens first, and you say there what should change.";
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
        : VERBS[move.kind];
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
    paused: isOnline ? null : OFFLINE,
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
