import { describe, expect, it } from "vitest";
import { NotScheduled } from "../errors.js";
import {
  actions,
  applyTo,
  approved,
  AT,
  bo,
  expectRejected,
  inReview,
  requestChanges,
  schedule,
  setUp,
  SLOT,
  stateOf,
  time,
  written,
} from "./helpers.js";

const missed = actions.markMissed({ reason: "TOO_LATE", at: time("14:01") });
const unschedule = actions.unschedule({ by: bo, at: AT });

describe("Post v1 schedule", () => {
  it("gives a post a slot, or a time without one, before or after approval", () => {
    for (const document of [
      setUp(),
      inReview(),
      inReview(requestChanges(bo)),
      approved(),
    ]) {
      const { status, contentRevision, contributors } = stateOf(document);
      expect(stateOf(applyTo(document, schedule()))).toMatchObject({
        schedule: { slotAt: SLOT, slotId: "slot-1" },
        status,
        contentRevision,
        contributors,
      });
    }
    const free = actions.schedule({ slotAt: SLOT, by: bo, at: AT });
    expect(stateOf(setUp(schedule(), free)).schedule).toStrictEqual({
      slotAt: SLOT,
      slotId: null,
    });
  });

  it("takes the slot away", () => {
    const state = stateOf(approved(schedule(), unschedule));
    expect(state).toMatchObject({ schedule: null, status: "APPROVED" });
    expectRejected(approved(), unschedule, NotScheduled);
  });

  it("records the slot that was missed, and why", () => {
    const state = stateOf(written(schedule(), missed));
    expect(state).toMatchObject({
      schedule: null,
      missedAt: SLOT,
      missedReason: "TOO_LATE",
      contentRevision: 2,
    });
    expectRejected(written(), missed, NotScheduled);
  });

  it("clears the missed mark with a new slot", () => {
    const state = stateOf(written(schedule(), missed, schedule(time("18:00"))));
    expect(state).toMatchObject({
      schedule: { slotAt: time("18:00") },
      missedAt: null,
      missedReason: null,
    });
  });
});
