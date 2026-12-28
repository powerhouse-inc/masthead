import { describe, expect, it } from "vitest";
import { roomFor, SAMPLE_AT } from "../dev/testing.js";
import { maybeOutOf, maybeOutSays } from "./may-be-out.js";
import type { MayBeOut, PostDoc } from "./newsroom.js";
import { shownOf } from "./outside.js";
import { plannedSays } from "./said.js";
import { newSays, whatIsNew } from "./what-is-new.js";

const { room, post } = roomFor("noor");
const unclear: MayBeOut = {
  ...{ channelId: "x", state: "UNCLEAR", url: null },
  at: "2027-01-12T08:00:00.000Z",
};
const inReview = post("kettle");
const with_ = (...mayBeOut: MayBeOut[]): PostDoc => ({
  ...{ ...inReview, mayBeOut },
  state: { ...inReview.state, status: "IN_REVIEW" },
});

describe("a post that may be out already", () => {
  it("says where, since when, and what an approval does", () => {
    const doc = with_(unclear);
    const says = maybeOutSays(unclear, doc, room, SAMPLE_AT);
    expect(says).toMatch(/^This post may be out on X already\. .*today, \d\d:/);
    expect(says).toContain("nobody knows whether it arrived. Look there first");
    expect(says).toMatch(/asks an editor before it sends anything to X again/);
    // Nowhere does it say that it wasn't sent.
    expect(says).not.toMatch(/wasn’t sent|not sent/);
    const elsewhere = { ...unclear, channelId: "blog", at: null };
    const gone = { ...doc, state: { ...doc.state, destinations: [] } };
    expect(maybeOutSays(elsewhere, gone, room, SAMPLE_AT)).toMatch(
      /sent before, and nobody .* This time it doesn’t go to the blog\.$/,
    );
  });

  it("is a part of what a reviewer has to read, and only of a review", () => {
    const { parts, onlySpace } = whatIsNew(with_(unclear), room);
    const part = parts.find(({ key }) => key === "out:x");
    expect(part).toMatchObject({ isHidden: true, name: "X" });
    expect(onlySpace).toBe(false);
    expect(newSays(whatIsNew(with_(unclear), room))).toContain(
      "X, may be out there already",
    );
    const draft = with_(unclear);
    draft.state = { ...draft.state, status: "DRAFT" };
    const isThere = (doc: PostDoc) =>
      whatIsNew(doc, room).parts.some(({ key }) => key.startsWith("out:"));
    expect(isThere(draft)).toBe(false);
    // Whoever writes sees it all the same.
    expect(maybeOutOf(draft)).toHaveLength(1);
  });

  it("isn't told once its places say it themselves, but for one of them", () => {
    const doc = with_(unclear);
    doc.state = { ...doc.state, status: "PUBLISHING" };
    expect(maybeOutOf(doc)).toEqual([]);
    expect(maybeOutOf(doc, "x")).toEqual([unclear]);
    expect(maybeOutOf(doc, "blog")).toEqual([]);
  });

  it("is said wherever the post is said to go out", () => {
    const doc = post("sewing");
    const says = plannedSays({ ...doc, mayBeOut: [unclear] }, room, SAMPLE_AT);
    expect(says).toMatch(/goes out today at 10:00\. .* asks an editor before/);
    expect(plannedSays(doc, room, SAMPLE_AT)).not.toMatch(/asks/);
  });

  it("comes into a text that somebody is reading already", () => {
    const read = with_();
    const now = with_(unclear);
    expect(shownOf(read, now)?.mayBeOut).toEqual([unclear]);
    expect(shownOf(read, read)).toBe(read);
  });
});
