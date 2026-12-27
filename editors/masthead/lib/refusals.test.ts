import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as postErrors from "../../../document-models/post/v1/errors.js";
import * as publicationErrors from "../../../document-models/publication/v1/errors.js";
import { refusalOf } from "./refusals.js";

const declared = [
  ...Object.keys(postErrors),
  ...Object.keys(publicationErrors),
].filter((name) => /^[A-Z]/.test(name));

const API = fileURLToPath(
  new URL("../../../subgraphs/masthead-api", import.meta.url),
);
/** Every code in the API's own source. */
const answers = [
  ...new Set(
    readdirSync(API, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".ts") && !/test/.test(file))
      .flatMap((file) => {
        const code = readFileSync(join(API, file), "utf8");
        return [
          ...code.matchAll(/\bproblem\(\s*"([A-Z][A-Z_]+)"/g),
          ...code.matchAll(/\bcode:\s*"([A-Z][A-Z_]+)"/g),
        ].map(([, name]) => name);
      })
      // A newsroom answers with these two before it asks for words.
      .filter((name) => name !== "CONFLICT" && name !== "PROBLEMS"),
  ),
];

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

  it("knows every code with which the API can answer", () => {
    const unclear: string[] = [];
    expect(answers.length).toBeGreaterThan(60);
    for (const code of answers) {
      const { code: known, message } = refusalOf({ code });
      if (known === "FAILED") unclear.push(code);
      expect(message, code).toMatch(/^[A-Z].*[.!]$/);
      expect(message, code).not.toMatch(/[A-Z]{2,}_|null/);
    }
    // Only these leave it open whether something has happened.
    expect(unclear.toSorted()).toEqual([
      "AI_LOST",
      "AI_UNCLEAR",
      "AI_UNREACHABLE",
      "INCOMPLETE",
      "INTERNAL_SERVER_ERROR",
    ]);
  });

  it("tells what is wrong for good from what passes", () => {
    const codeOf = (code: string) => refusalOf({ code }).code;
    for (const code of ["TOO_MUCH", "INVALID", "INVALID_ORIGIN"]) {
      expect(codeOf(code)).toBe("INVALID");
    }
    const never = ["BAD_ACTION", "SIGNATURE", "NOT_ALLOWED", "POST_NOT_FOUND"];
    for (const code of never) expect(codeOf(code)).toBe("REFUSED");
    for (const code of ["BUSY", "CLOCK", "RULES", "NOT_READY"]) {
      expect(codeOf(code)).toBe("BUSY");
    }
    // What nobody has heard of may have happened or not. Its words are for
    // developers.
    const message = "Cannot read properties of undefined";
    expect(refusalOf({ code: "NEVER_HEARD", message })).toEqual(
      refusalOf({ code: "FAILED" }),
    );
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
