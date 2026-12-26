import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom } from "../dev/sample.js";
import { atDesk, refusal, roomFor, value } from "../dev/testing.js";
import { roomOf } from "./room.js";
import {
  hasApproved,
  mayAsk,
  whyNotApprove,
  whyNotMine,
  whyNotReady,
} from "./verdicts.js";

const [noor, dario, mika] = (["noor", "dario", "mika"] as const).map(roomFor);
// Noor's words, in review.
const kettle = noor.post("kettle").state;

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-26") }));
afterEach(() => void vi.useRealTimers());

describe("a yes", () => {
  it("is for whoever is asked, and the others read why not", () => {
    expect(whyNotApprove(kettle, dario.room)).toBeNull();
    expect(whyNotApprove(kettle, noor.room)).toBe(
      "You can’t approve your own words. It waits for Dario.",
    );
    expect(whyNotMine(kettle, noor.room)).toBe(
      "You can’t approve your own words.",
    );
    expect(whyNotApprove(kettle, mika.room)).toMatch(/^Authors write/);
  });
});

describe("a post that can't go out", () => {
  it("gets no yes, from the page or from the server", async () => {
    const newsroom = sampleNewsroom();
    const { actions } = atDesk(newsroom);
    expect(whyNotReady(kettle, dario.room)).toBeNull();
    await value(actions.setChannelEnabled("x", false));
    const desk = atDesk(newsroom, "dario");
    const room = roomOf(newsroom.snapshot());
    const why = "It can’t go out like this. X is switched off.";
    expect(whyNotReady(desk.post("kettle").state, room)).toContain(why);
    expect(whyNotReady(kettle, room, "mastodon")).toBeNull();
    expect(
      await refusal(desk.actions.approve(desk.post("kettle"))),
    ).toMatchObject({ code: "PROBLEMS" });
    // It can still be sent back.
    await value(desk.actions.requestChanges(desk.post("kettle"), "Not X."));
  });
});

describe("a no", () => {
  it("is for everybody who reviews, whoever wrote it", () => {
    expect(mayAsk(kettle, noor.room)).toBe(true);
    expect(mayAsk(kettle, dario.room)).toBe(true);
    expect(mayAsk(kettle, mika.room)).toBe(false);
    expect(mayAsk({ ...kettle, status: "APPROVED" }, dario.room)).toBe(false);
  });

  it("is still there after one's own yes, and takes that back", async () => {
    const newsroom = sampleNewsroom();
    const { actions } = atDesk(newsroom);
    await value(
      actions.setReviewRules({ requiredApprovals: 2, allowSelfApproval: true }),
    );
    const desk = atDesk(newsroom, "dario");
    await value(desk.actions.approve(desk.post("kettle")));
    const { state } = desk.post("kettle");
    const room = roomOf(newsroom.snapshot());
    expect(state.status).toBe("IN_REVIEW");
    expect(hasApproved(state, room)).toBe(true);
    expect(whyNotMine(state, room)).toBe("You have approved it already.");
    expect(mayAsk(state, room)).toBe(true);
    await value(
      desk.actions.requestChanges(desk.post("kettle"), "One word too many."),
    );
    expect(desk.post("kettle").state.status).toBe("CHANGES_REQUESTED");
  });
});
