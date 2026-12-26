/**
 * Compares whom the app names with who can really do something: whom a post
 * waits for, and who is told that it is held up. Part of
 * `lib/same-rules.test.ts`.
 */
import { expect } from "vitest";
import {
  approvalState,
  approvedTooLateAt,
} from "../../../document-models/post/approval.js";
import { Post } from "../../../document-models/post/index.js";
import { can } from "../../../lib/roles.js";
import {
  asDoc,
  played,
  verdict,
  type StoredPost,
} from "../lib/memory-posts.js";
import { needsOf, type Need } from "../lib/needs.js";
import type { Room } from "../lib/room.js";
import { MINUTE } from "../lib/time.js";
import {
  awaitsPlace,
  awaitsReviewBy,
  ledgerOf,
  waitOf,
  waitsFor,
  wayOut,
} from "../lib/waiting.js";
import { seen } from "./compare-posts.js";
import type { RandomNewsroom } from "./random-newsroom.js";
import { after, iso, stateOf, type RealServer } from "./real-server.js";

const { actions } = Post;

/** Whom a post or a place waits for, by letting them approve it. */
export function compareWaiting(
  stored: StoredPost,
  { dice, server }: RandomNewsroom,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const changed = state.deliveries.filter(
    ({ status }) => status === "NEEDS_APPROVAL",
  );
  const matters: (string | undefined)[] = [
    ...(state.status === "IN_REVIEW" ? [undefined] : []),
    ...changed.map(({ channelId }) => channelId),
  ];
  const { rules } = server();
  for (const channelId of matters) {
    const approve = (from: StoredPost, id: string) =>
      after(from, verdict({ by: { id }, at: iso(now), rules }, channelId));
    const isDone = (post: StoredPost) =>
      channelId === undefined
        ? stateOf(post).status === "APPROVED"
        : stateOf(post).deliveries.some(
            (one) => one.channelId === channelId && one.approved,
          );
    /** Whether it is approved once all of these have, in whatever order. */
    const isEnough = (ids: readonly string[]) => {
      let post = stored;
      let left = [...ids];
      while (left.length > 0) {
        const waiting = left;
        for (const id of waiting) {
          const next = approve(post, id);
          if (next === null) continue;
          if (isDone(next)) return true;
          post = next;
          left = left.filter((other) => other !== id);
        }
        // Nobody of those who are left may approve it.
        if (left.length === waiting.length) return false;
      }
      return false;
    };

    // Who approved whose words adds up to what the approval itself counts.
    const ledger = ledgerOf(state, room.rules, channelId);
    for (const { writer, approvedBy, missing, canApprove } of ledger) {
      const { requiredApprovals } = room.rules;
      const about = `${writer}: ${approvedBy.join()} of ${requiredApprovals}`;
      expect(Math.max(0, requiredApprovals - approvedBy.length), about).toBe(
        missing,
      );
      for (const id of canApprove) {
        expect(approvedBy, about).not.toContain(id);
        expect(approve(stored, id), about).not.toBeNull();
      }
    }

    const wait = waitOf(state, room.rules, channelId);
    const names = waitsFor(state, room, channelId);
    if ("lacking" in wait) {
      expect(names).toBeNull();
      expect(isEnough(rules.reviewers)).toBe(false);
      expect(wayOut(state, room.rules, channelId).length).toBeGreaterThan(0);
    } else {
      const { needed, ways, roughly } = wait;
      expect(names).not.toBeNull();
      const some = (count: number, from: readonly string[]) =>
        from
          .map((id) => ({ id, order: dice.upTo(1000) }))
          .sort((one, other) => one.order - other.order)
          .slice(0, count)
          .map(({ id }) => id);
      // Each way is enough, whoever of them it is, and nobody of it too many.
      for (const { count, from } of ways) {
        const chosen = some(count, from);
        expect(isEnough([...needed, ...chosen]), names!).toBe(true);
        expect(isEnough([...needed, ...chosen.slice(1)]), names!).toBe(false);
      }
      if (ways.length === 0 && !roughly) {
        expect(isEnough(needed), names!).toBe(true);
      }
      if (ways.length > 1) seen.severalWays++;
      for (const id of needed) {
        const others = rules.reviewers.filter((other) => other !== id);
        expect(isEnough(others), `${names} without ${id}`).toBe(false);
      }
      // It asks for as few as it can.
      const least = roughly?.least ?? Math.min(...ways.map((way) => way.count));
      if (roughly) {
        expect(isEnough([...needed, ...roughly.from]), names!).toBe(true);
      }
      if (Number.isFinite(least)) {
        const fewer = some(needed.length + least - 1, rules.reviewers);
        expect(isEnough(fewer), names!).toBe(false);
      }
    }

    // Who is asked can answer, and whoever isn't would change nothing.
    for (const { id } of room.publication.members) {
      const asks =
        channelId === undefined
          ? awaitsReviewBy(state, id, room.rules)
          : awaitsPlace(state, channelId, id, room.rules);
      const answered = approve(stored, id);
      if (asks) expect(answered, id).not.toBeNull();
      else if (answered) expect(isDone(answered), id).toBe(false);
    }
  }
}

/** The reasons for which a post stays here until somebody does something. */
function heldUpBy(
  stored: StoredPost,
  { rules, works, fits, started, hopeless }: RealServer,
  now: number,
): string[] {
  const state = stateOf(stored);
  const { status, deliveries, destinations, missedAt } = state;
  if (status === "PUBLISHED" || status === "ARCHIVED") return [];
  const pending = deliveries.filter(
    (one) => one.approved && ["WAITING", "QUEUED"].includes(one.status),
  );
  const isYes = status === "APPROVED" && approvalState(state, rules).approved;
  // At a slot that is still to come, so that only the post itself counts.
  const slotAt = iso(now + MINUTE);
  const again = actions.schedule({ slotAt, by: { id: "ada" }, at: iso(now) });
  const begins = isYes && started(played(stored, again), now + MINUTE) !== null;
  const isLate =
    isYes &&
    state.schedule != null &&
    approvedTooLateAt(state, rules, state.schedule.slotAt) !== null;
  const lost = hopeless(state, now);
  // Neither another text nor a sign-in helps where no link will come.
  const toCome = isYes
    ? destinations
    : pending.filter(({ channelId }) => !lost.includes(channelId));
  const main = destinations.find(({ role }) => role === "MAIN");
  const isOff = state.offBlogAt !== null && main?.channelId === "blog";
  const OPEN = ["UNCLEAR", "FAILED", "NEEDS_ACTION", "NEEDS_APPROVAL"];
  const reasons: [string, boolean][] = [
    [status, status === "IN_REVIEW" || status === "CHANGES_REQUESTED"],
    ["stricter rules", status === "APPROVED" && !isYes],
    ["missed", missedAt !== null],
    ["approved too late", isLate],
    ["the text", isYes && !begins],
    ["the text", toCome.some((one) => !fits(state, one.channelId))],
    ...deliveries.map((one): [string, boolean] => [
      one.status,
      OPEN.includes(one.status),
    ]),
    ["no link", !isOff && lost.length > 0],
    ["off the blog", isOff && lost.length > 0],
    [
      "a channel",
      (status === "PUBLISHING" ||
        (isYes && state.schedule != null && !isLate)) &&
        toCome.some(({ channelId }) => !works(channelId)),
    ],
  ];
  return reasons.filter(([, holds]) => holds).map(([reason]) => reason);
}

/** Whether somebody with this need may do what it asks for. */
function mayAnswer(
  need: Need,
  stored: StoredPost,
  { rules, hopeless }: RealServer,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const { me } = room;
  const isOwn = state.author?.id === me.id;
  const may = (doing: Parameters<typeof can>[1]) => can(me.role, doing, isOwn);
  const by = { by: { id: me.id }, at: iso(now), rules };
  switch (need.kind) {
    case "review":
      return after(stored, verdict(by)) !== null;
    case "review-place":
      return after(stored, verdict(by, need.channelId)) !== null;
    case "unfit":
      if (state.status !== "PUBLISHING") return may("editPost");
      // Locked, until the channel has refused it. Without a link it never does.
      return (
        may("handleDelivery") &&
        !hopeless(state, now).includes(need.channelId ?? "")
      );
    case "changes":
    case "unfinished":
      return may("editPost");
    case "reapprove":
      return may("submitPost");
    case "missed":
      return may("schedule");
    case "no-way":
      return may("manageMembers");
    case "reconnect":
      return may("manageChannels");
    case "alone":
      return may("manageSettings");
    default:
      return may("handleDelivery");
  }
}

/** Whatever is held up is told to somebody who can do something about it. */
export function compareTold(
  stored: StoredPost,
  newsroom: RandomNewsroom,
  now: number,
) {
  const { members } = newsroom.publication();
  const told = members.flatMap(({ id }) => {
    const room = newsroom.roomOf(id);
    const needs = needsOf([asDoc(stored)], room, now);
    for (const need of needs) {
      expect(
        mayAnswer(need, stored, newsroom.server(), room, now),
        `${id}: ${need.kind}`,
      ).toBe(true);
    }
    return needs.map(({ kind }) => kind);
  });
  const { status, author, contributors } = stateOf(stored);
  const isDemoted = members.some(
    ({ id, role }) =>
      role === "AUTHOR" &&
      id !== author?.id &&
      contributors.some((writer) => writer.id === id),
  );
  const why = heldUpBy(stored, newsroom.server(), now);
  if (status === "APPROVED" && isDemoted && why.includes("stricter rules")) {
    seen.writerMayNot++;
  }
  const KINDS: Record<string, Need["kind"][]> = {
    IN_REVIEW: ["review", "no-way", "alone"],
    CHANGES_REQUESTED: ["changes"],
    "stricter rules": ["reapprove"],
    missed: ["missed"],
    "approved too late": ["missed"],
    UNCLEAR: ["unclear"],
    FAILED: ["failed"],
    NEEDS_ACTION: ["handoff"],
    NEEDS_APPROVAL: ["review-place", "no-way", "alone"],
    "no link": [
      "no-link",
      "failed",
      "handoff",
      "unclear",
      "review-place",
      "no-way",
      "alone",
    ],
    "off the blog": ["no-link"],
    "a channel": ["reconnect"],
    "the text": ["unfit"],
  };
  for (const reason of why) {
    const isTold = KINDS[reason].some((kind) => told.includes(kind));
    expect(isTold, `${reason}, and told: ${told.join(", ")}`).toBe(true);
  }
}
