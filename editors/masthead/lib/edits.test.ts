import { describe, expect, it } from "vitest";
import { changedIn, theirsIn, typedInto, type Edits } from "./edits.js";

const now = { name: "Put Right", tagline: "" };
const none: Edits<typeof now> = { typed: {}, from: {} };

describe("what somebody has typed over what is there", () => {
  it("is only what really differs", () => {
    const edits = typedInto(none, now, { name: "Put Left" });
    expect(changedIn(edits, now)).toEqual({ name: "Put Left" });
    const back = typedInto(edits, now, { name: "Put Right" });
    expect(changedIn(back, now)).toEqual({});
  });

  it("stays when somebody else changes another field", () => {
    const edits = typedInto(none, now, { name: "Put Left" });
    const later = { ...now, tagline: "Mend it" };
    expect(changedIn(edits, later)).toEqual({ name: "Put Left" });
    expect(theirsIn(edits, later)).toEqual({});
  });

  it("says what a colleague has put there since, and is never lost", () => {
    const first = typedInto(none, now, { name: "Put L" });
    const later = { ...now, name: "Put Straight" };
    const edits = typedInto(first, later, { name: "Put Left" });
    expect(changedIn(edits, later)).toEqual({ name: "Put Left" });
    expect(theirsIn(edits, later)).toEqual({ name: "Put Straight" });
  });

  it("is settled once a colleague has typed the same", () => {
    const edits = typedInto(none, now, { name: "Put Left" });
    const later = { ...now, name: "Put Left" };
    expect(changedIn(edits, later)).toEqual({});
    expect(theirsIn(edits, later)).toEqual({});
  });
});
