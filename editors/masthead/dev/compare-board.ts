/**
 * Compares what the board offers for a post with what the documents and the
 * publication's rules make of it, column by column. Part of
 * `lib/same-rules.test.ts`.
 */
import { expect } from "vitest";
import { approvalState } from "../../../document-models/post/approval.js";
import { Post } from "../../../document-models/post/index.js";
import { can } from "../../../lib/roles.js";
import { boardRules } from "../lib/board-moves.js";
import { cardOf, type Column } from "../lib/board.js";
import { askedFor } from "../lib/happened.js";
import { asDoc, verdict, type StoredPost } from "../lib/memory-posts.js";
import type { PostState } from "../lib/newsroom.js";
import type { Room } from "../lib/room.js";
import { after, iso, stateOf, type RealServer } from "./real-server.js";

const { actions } = Post;
const HOUR = 60 * 60_000;

/** How often each has come up, so that the comparison means something. */
export const seenOnBoard = {
  submit: 0,
  "not ready": 0,
  withdraw: 0,
  resubmit: 0,
  approve: 0,
  "not the last yes": 0,
  "may not approve": 0,
  "may only ask": 0,
  schedule: 0,
  "scheduled and held": 0,
  "by itself": 0,
  "somebody else's": 0,
  "asked in time": 0,
  "asked for nothing": 0,
};

/** Where the documents say it is. */
const placeOf = ({ status }: PostState): Column =>
  status === "PUBLISHING" || status === "PUBLISHED" ? "OUT" : status;

export function compareBoard(
  stored: StoredPost,
  server: RealServer,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const { me } = room;
  const doc = asDoc(stored);
  const board = boardRules([doc], room, now, true, 6);
  const isOwn = state.author?.id === me.id;
  const from = placeOf(state);
  const base = { by: { id: me.id }, at: iso(now) };
  const { rules } = server;

  const isReady =
    state.destinations.every(({ channelId }) =>
      server.takes(state, channelId),
    ) &&
    (state.slug !== null ||
      !state.destinations.some(({ role }) => role === "MAIN"));
  const mayWork = can(me.role, "submitPost", isOwn);
  const mayReview = can(me.role, "review", false);

  /** The post after what a move there would do, or null if it can't be done. */
  function done(to: Column): StoredPost | null {
    if (from === to) return null;
    switch (to) {
      case "IDEA":
        return null;
      case "DRAFT":
        return mayWork ? after(stored, actions.withdraw(base)) : null;
      case "IN_REVIEW": {
        if (!mayWork || !isReady) return null;
        const isOnce =
          state.status === "APPROVED" && !approvalState(state, rules).approved;
        const open = isOnce ? after(stored, actions.withdraw(base)) : stored;
        return open && after(open, actions.submit(base));
      }
      case "CHANGES_REQUESTED":
      case "APPROVED": {
        const comment = to === "APPROVED" ? undefined : "Not like that.";
        const judged = mayReview
          ? after(stored, verdict({ ...base, rules, comment }))
          : null;
        // A yes that changes nothing isn't offered, and a no always counts.
        return to === "CHANGES_REQUESTED" || changes() ? judged : null;
      }
      case "OUT":
        return null;
      case "ARCHIVED":
        return can(me.role, "archive", false)
          ? after(stored, actions.archive(base))
          : null;
    }
  }
  /** Whether a yes of this person brings the post closer to its approval. */
  function changes(): boolean {
    const judged = after(stored, verdict({ ...base, rules }));
    if (judged === null) return false;
    const [was, is] = [state, stateOf(judged)];
    if (is.status === "APPROVED") return true;
    // It may also take back what they asked for, and still need others.
    const asked = (post: PostState) =>
      approvalState(post, rules).changesRequestedBy.length;
    if (asked(is) < asked(was)) return true;
    return state.contributors.some(({ id }) => {
      const lacking = (post: PostState) =>
        approvalState(
          {
            ...post,
            contributors: post.contributors.filter((one) => one.id === id),
          },
          rules,
        ).missing;
      return lacking(is) < lacking(was);
    });
  }
  /** Whether all of it goes out at that time by itself. */
  function goesOut(post: StoredPost, at: number): boolean {
    const begun = server.started(post, at);
    return (
      begun !== null &&
      [...server.sending(begun, at).values()].every((when) => when !== "never")
    );
  }

  const stays = board.whyNot(doc.id);
  if (stays !== null) {
    if (from !== "OUT") seenOnBoard["somebody else's"]++;
    for (const to of ["DRAFT", "IN_REVIEW", "APPROVED", "ARCHIVED"] as const) {
      expect(done(to), `${stays} (${to})`).toBeNull();
    }
    return;
  }

  for (const to of [
    "IDEA",
    "DRAFT",
    "IN_REVIEW",
    "CHANGES_REQUESTED",
    "APPROVED",
    "ARCHIVED",
  ] as const) {
    const target = board.target(doc.id, to)!;
    const move = board.moveTo(doc.id, to);
    const about = `${from} to ${to}: ${target.why ?? target.verb}`;
    expect(target.isHome === true, about).toBe(from === to);
    if (from === to) continue;
    const next = done(to);
    expect(move !== null, about).toBe(next !== null);
    if (to === "IN_REVIEW" && target.why?.includes("ready")) {
      seenOnBoard["not ready"]++;
    }
    if (to === "APPROVED" && from === "IN_REVIEW" && move === null) {
      seenOnBoard["may not approve"]++;
      if (board.moveTo(doc.id, "CHANGES_REQUESTED")) {
        seenOnBoard["may only ask"]++;
      }
    }
    if (move === null || next === null) continue;
    if (move.kind in seenOnBoard) {
      seenOnBoard[move.kind as keyof typeof seenOnBoard]++;
    }
    const isThere = placeOf(stateOf(next)) === to;
    if (move.kind === "approve") {
      if (!isThere) seenOnBoard["not the last yes"]++;
      expect(!target.says.includes("Somebody else"), about).toBe(isThere);
    } else {
      expect(isThere, about).toBe(true);
    }
  }
  compareOut();

  function compareOut() {
    const target = board.target(doc.id, "OUT")!;
    const move = board.moveTo(doc.id, "OUT");
    if (from !== "APPROVED") {
      expect(move === null || from === "OUT").toBe(true);
      return;
    }
    const slot = state.schedule ? Date.parse(state.schedule.slotAt) : null;
    const isSure = slot !== null && goesOut(stored, Math.max(slot, now));
    // After a longer pause, the server gives the slot up.
    if (slot === null || now - slot < HOUR) {
      expect(target.why?.includes("by itself") ?? false, target.why ?? "").toBe(
        isSure,
      );
      if (isSure) {
        seenOnBoard["by itself"]++;
        expect(cardOf(state, room, now).red).toBe(false);
      }
    }
    if (move?.kind !== "schedule") return;
    const { at, slotId } = move;
    const slotAt = iso(at);
    const planned = after(
      stored,
      actions.schedule({ slotAt, slotId, ...base }),
    );
    expect(planned).not.toBeNull();
    const isHeld = !goesOut(planned!, at);
    seenOnBoard[isHeld ? "scheduled and held" : "schedule"]++;
    expect(target.says.includes("and goes out"), target.says).toBe(!isHeld);
  }
}

/** Whether the time that a reviewer reads is one at which something goes out. */
export function compareAsked(
  stored: StoredPost,
  server: RealServer,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const says = askedFor(state, room, now);
  const slot = state.schedule ? Date.parse(state.schedule.slotAt) : null;
  if (says === null || slot === null || slot <= now) return;
  const { rules } = server;
  const approved = rules.reviewers.reduce((post, id) => {
    const read = verdict({ by: { id }, at: iso(now), rules });
    return after(post, read) ?? post;
  }, stored);
  if (stateOf(approved).status !== "APPROVED") return;
  const begun = server.started(approved, slot);
  const sent = begun ? [...server.sending(begun, slot).values()] : [];
  const goesOut = sent.some((when) => when !== "never");
  seenOnBoard[goesOut ? "asked in time" : "asked for nothing"]++;
  expect(says.includes("It goes out"), says).toBe(goesOut);
  if (goesOut) {
    const isWhole = sent.every((when) => when !== "never");
    expect(says.endsWith("if it is approved by then."), says).toBe(isWhole);
  }
}
