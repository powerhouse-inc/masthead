import { describe, expect, it } from "vitest";
import { roomFor } from "../dev/testing.js";
import { afterConflict, revisionAfter } from "./revision.js";

const newest = roomFor("noor").post("zip");

describe("the revision to name in the next edit", () => {
  it("is the new one, if the change was made on one's own text", () => {
    const revised = { madeOn: 4, contentRevision: 5 };
    expect(revisionAfter(4, revised, newest)).toEqual({ ok: true, value: 5 });
    // A place less doesn't raise it.
    expect(revisionAfter(4, { madeOn: 4, contentRevision: 4 }, newest)).toEqual(
      { ok: true, value: 4 },
    );
  });

  it("is none, if somebody has changed the text in between", () => {
    const revised = { madeOn: 5, contentRevision: 6 };
    expect(revisionAfter(4, revised, newest)).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", newer: newest },
    });
  });
});

describe("a conflict", () => {
  const old = { title: "Old", body: "Old words" };
  const mine = { title: "Old", body: "New words" };

  it("is with oneself, if the text is the one that the edit was made on", () => {
    expect(afterConflict(old, mine, old)).toBe("again");
  });

  it("is with oneself, if the edit is in and its answer got lost", () => {
    expect(afterConflict(old, mine, mine)).toBe("arrived");
    // Nothing is left to send of an edit that changes nothing.
    expect(afterConflict(old, old, old)).toBe("arrived");
  });

  it("is with somebody else, if any of the texts is another one", () => {
    const theirs = { ...old, body: "Their words" };
    expect(afterConflict(old, mine, theirs)).toBe("theirs");
    expect(afterConflict(old, mine, { ...mine, title: "Theirs" })).toBe(
      "theirs",
    );
  });

  it("isn't with somebody else because of a file that has come in", () => {
    const withFile = { "alt:new": "A mill" };
    expect(afterConflict(old, mine, { ...mine, ...withFile })).toBe("arrived");
    expect(afterConflict(old, mine, { ...old, ...withFile })).toBe("again");
  });
});
