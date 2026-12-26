/**
 * Compares what the calendar shows of a post with what the server would do with
 * it, before its slot, at it and after it. Part of `lib/same-rules.test.ts`.
 */
import { expect } from "vitest";
import { approvalState } from "../../../document-models/post/approval.js";
import { followingLook, needsSlot, planLook } from "../lib/plan-look.js";
import type { StoredPost } from "../lib/memory-posts.js";
import type { Room } from "../lib/room.js";
import { isLate } from "../lib/runsheet.js";
import { stateOf, type RealServer } from "./real-server.js";

const MINUTE = 60_000;
/** After a pause of the server, a post still goes out up to this late. */
const PAUSE = 120 * MINUTE;

/** How often each has come up, so that the comparison means something. */
export const seenInCalendar = { sure: 0, held: 0, missed: 0, late: 0 };

/** Now, and later on if nobody touches it and the server stays away. */
export function compareCalendar(
  stored: StoredPost,
  server: RealServer,
  room: Room,
  now: number,
) {
  const { schedule } = stateOf(stored);
  const slot = schedule ? Date.parse(schedule.slotAt) : now;
  compareAt(stored, server, room, now);
  for (const later of [0, 5 * MINUTE, PAUSE + MINUTE]) {
    if (slot + later > now) compareAt(stored, server, room, slot + later);
  }
}

function compareAt(
  stored: StoredPost,
  { rules, started, sending }: RealServer,
  room: Room,
  now: number,
) {
  const state = stateOf(stored);
  const isOut = ["PUBLISHING", "PUBLISHED", "ARCHIVED"].includes(state.status);
  if (isOut) {
    expect(needsSlot(state, room, now)).toBe(false);
    return;
  }
  const slot = state.schedule ? Date.parse(state.schedule.slotAt) : null;
  if (slot === null) {
    expect(needsSlot(state, room, now)).toBe(true);
    return;
  }
  // What the server finds at the slot, or at this moment if that is later.
  const at = Math.max(slot, now);
  const isApproved =
    state.status === "APPROVED" && approvalState(state, rules).approved;
  const begun = isApproved && at - slot <= PAUSE ? started(stored, at) : null;
  const sent = begun ? [...sending(begun, at)] : [];
  const isSure = begun !== null && sent.every(([, when]) => when !== "never");
  const { tone, red, text } = planLook(state, room, now);
  expect(tone === "ink", text).toBe(isSure);
  if (isSure) expect(red).toBe(false);
  if (slot <= now) {
    expect(needsSlot(state, room, now), text).toBe(begun === null);
    const isDue = isSure && !isLate(slot, now);
    expect(text === "Goes out any moment", text).toBe(isDue);
    if (begun === null) {
      seenInCalendar.missed++;
      expect(red).toBe(true);
    } else if (isSure && !isDue) seenInCalendar.late++;
  }
  if (isSure) seenInCalendar.sure++;
  else if (begun) seenInCalendar.held++;
  for (const [channelId, when] of sent) {
    const { tone: its } = followingLook(state, [channelId], room);
    expect(its === "ink", channelId).toBe(when !== "never");
  }
}
