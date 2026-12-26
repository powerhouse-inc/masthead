import { describe, expect, it } from "vitest";
import * as postErrors from "../../../document-models/post/v1/errors.js";
import * as publicationErrors from "../../../document-models/publication/v1/errors.js";
import { refusalOf } from "./refusals.js";

const declared = [
  ...Object.keys(postErrors),
  ...Object.keys(publicationErrors),
].filter((name) => /^[A-Z]/.test(name));

describe("what people read when something is refused", () => {
  it("is a sentence for every error that the documents declare", () => {
    expect(declared.length).toBeGreaterThan(40);
    for (const name of declared) {
      const { code, message } = refusalOf({ name });
      expect(code).toBe("REFUSED");
      expect(message, name).toMatch(/^[A-Z“].*[.!]$/);
      // Not the generic one, and nothing for developers.
      expect(message, name).not.toBe(refusalOf({ name: "Unheard" }).message);
      expect(message, name).not.toMatch(/\bid\b|[A-Z]{2,}_|null/);
    }
  });

  it("is a sentence for each code of the API", () => {
    for (const code of ["FORBIDDEN", "SLOT_TAKEN", "OFFLINE", "FAILED"]) {
      expect(refusalOf({ code })).toMatchObject({ code });
      expect(refusalOf({ code }).message).toMatch(/\.$/);
    }
    expect(refusalOf({ code: "UNAUTHENTICATED" }).code).toBe("SIGNED_OUT");
  });

  it("prefers the reason that the API gives in words", () => {
    const message = "“Zips” has this slot now.";
    expect(refusalOf({ code: "SLOT_TAKEN", message })).toEqual({
      code: "SLOT_TAKEN",
      message,
    });
  });

  it("never shows what a document says to developers", () => {
    const message = "No channel has id 7f3.";
    expect(refusalOf({ name: "ChannelNotFound", message }).message).toBe(
      "This channel doesn’t exist any more. Reload the page.",
    );
    expect(refusalOf({ name: "Unheard", message }).message).not.toContain(
      "7f3",
    );
  });
});
