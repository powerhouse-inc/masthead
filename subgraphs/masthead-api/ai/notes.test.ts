import { KEY_CHANGE, PRICE_CHANGE } from "./notes.js";
import { privacyOf } from "./privacy.js";

const strict = { providerMayKeep: false };
const loose = { providerMayKeep: true };

describe("privacyOf", () => {
  it.each(["text", "image"] as const)(
    "says for %s what holds for the model",
    (kind) => {
      const none = privacyOf(kind, strict, {});
      expect(none.text).toMatch(/only .*providers that agree not to keep/);
      expect(none.text).not.toMatch(/flagged or not/);
      const some = privacyOf(kind, loose, {});
      expect(some.text).toMatch(/may keep any request .*flagged or not/);
      expect(some.text).not.toMatch(/agree not to keep/);
      for (const { source, readOn } of [none, some]) {
        expect(source).toMatch(/^https:\/\/openrouter\.ai\/docs\//);
        expect(readOn).toBe("2026-12-25");
      }
    },
  );

  it("promises nothing for a video", () => {
    const { text, source } = privacyOf("video", loose, {});
    expect(text).toMatch(/no such promise/i);
    expect(source).toContain("video");
  });

  it("doesn't speak for another service", () => {
    const { text, source } = privacyOf("text", strict, {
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
