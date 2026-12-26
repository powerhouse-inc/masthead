import { describe, expect, it } from "vitest";
import {
  approvalState as really,
  reviewsOfText as reallyReviews,
} from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import { roomFor } from "../dev/testing.js";
import { approvalState, fingerprintOf, reviewsOfText } from "./of-state.js";

describe("what is remembered about a state", () => {
  it("is what it would be worked out as, for every post and set of rules", () => {
    const { posts, room } = roomFor("noor");
    const strict = { ...room.rules, requiredApprovals: 2 };
    for (const _ of [1, 2]) {
      for (const { state } of posts) {
        expect(fingerprintOf(state)).toBe(fingerprint(state));
        expect(reviewsOfText(state)).toEqual(reallyReviews(state));
        for (const rules of [room.rules, strict]) {
          expect(approvalState(state, rules)).toEqual(really(state, rules));
        }
      }
    }
    const [{ state }] = posts;
    expect(reviewsOfText(state)).toBe(reviewsOfText(state));
    // Another state is another one, however little is different.
    const next = { ...state, title: `${state.title}!` };
    expect(fingerprintOf(next)).toBe(fingerprint(next));
    expect(fingerprintOf(next)).not.toBe(fingerprintOf(state));
  });
});
