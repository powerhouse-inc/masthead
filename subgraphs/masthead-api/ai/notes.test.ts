import { KEY_CHANGE, PRICE_CHANGE } from "./notes.js";
import { privacyOf } from "./privacy.js";

const OPENROUTER = {};

describe("privacyOf", () => {
  it.each(["text", "image"] as const)(
    "promises for %s what OpenRouter does, with its exception",
    (kind) => {
      const { text, source, readOn } = privacyOf(kind, OPENROUTER);
      expect(text).toMatch(/only .*providers that agree not to keep prompts/);
      expect(text).toMatch(/may keep .*flag.* abuse/);
      expect(source).toMatch(/^https:\/\/openrouter\.ai\/docs\//);
      expect(readOn).toBe("2026-12-25");
    },
  );

  it("promises nothing for a video", () => {
    const { text, source } = privacyOf("video", OPENROUTER);
    expect(text).toMatch(/no such promise/i);
    expect(source).toContain("video");
  });

  it("doesn't speak for another service", () => {
    const { text, source } = privacyOf("text", {
      MASTHEAD_AI_BASE_URL: "https://models.example.com/v1",
      MASTHEAD_AI_API_KEY: "k",
    });
    expect(text).toContain("models.example.com");
    expect(text).not.toMatch(/OpenRouter|agree/);
    expect(source).toBeNull();
  });
});

describe("notes", () => {
  it("are one plain sentence each", () => {
    for (const note of [PRICE_CHANGE, KEY_CHANGE]) {
      expect(note).toMatch(/^[A-Z][^.]*\.$/);
    }
  });
});
