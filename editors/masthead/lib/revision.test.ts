import { describe, expect, it } from "vitest";
import { roomFor } from "../dev/testing.js";
import { revisionAfter } from "./revision.js";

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
