import { describe, expect, it } from "vitest";
import { createTypeAhead, firstWords } from "./type-ahead.js";

const press = (key: string, more = {}) => ({
  ...{ key, ctrlKey: false, metaKey: false, altKey: false, repeat: false },
  ...more,
});
const typeAll = (ahead: ReturnType<typeof createTypeAhead>, text: string) =>
  text.split("").map((key) => ahead.take(press(key === "\n" ? "Enter" : key)));

describe("what somebody types before the page of a new post is there", () => {
  it("is kept, and the page gets it", () => {
    const ahead = createTypeAhead();
    expect(ahead.take(press("c"))).toBe(false);
    ahead.begin();
    expect(typeAll(ahead, "Idea").every(Boolean)).toBe(true);
    ahead.isFor("p1");
    expect(typeAll(ahead, "s bin").every(Boolean)).toBe(true);
    for (const _ of " bin") ahead.take(press("Backspace"));
    expect(ahead.isAwaited("p1")).toBe(true);
    expect(ahead.isAwaited("p2")).toBe(false);
    expect(ahead.end()).toBe("Ideas");
    // From then on, the keys are somebody else's again.
    expect(ahead.take(press("c"))).toBe(false);
    expect(ahead.isAwaited("p1")).toBe(false);
    expect(ahead.end()).toBe("");
  });

  it("takes new lines, but not the Enter that started it", () => {
    const ahead = createTypeAhead();
    ahead.begin();
    expect(ahead.take(press("Enter", { repeat: true }))).toBe(true);
    typeAll(ahead, "\nOne\nTwo");
    expect(ahead.end()).toBe("One\nTwo");
  });

  it("leaves the keys that aren't letters to the page", () => {
    const ahead = createTypeAhead();
    ahead.begin();
    expect(ahead.take(press("k", { ctrlKey: true }))).toBe(false);
    expect(ahead.take(press("Tab"))).toBe(false);
    expect(ahead.take(press("Escape"))).toBe(false);
    expect(ahead.end()).toBe("");
  });

  it("stops listening once somebody has gone elsewhere, and keeps the words", () => {
    const ahead = createTypeAhead();
    ahead.begin();
    typeAll(ahead, "Half");
    ahead.isFor("p1", false);
    expect(ahead.take(press("c"))).toBe(false);
    expect(ahead.isAwaited("p1")).toBe(true);
    expect(ahead.end()).toBe("Half");
    // Without words, there is nothing to come back for.
    ahead.begin();
    ahead.isFor("p2", false);
    expect(ahead.isAwaited("p2")).toBe(false);
  });
});

describe("where the first words belong", () => {
  it("is the headline until the first Enter, and the text after it", () => {
    expect(firstWords("", false)).toEqual({ title: "", text: null });
    expect(firstWords("Idea", false)).toEqual({ title: "Idea", text: null });
    const all = firstWords("Idea\nOne\nTwo", false);
    expect(all).toEqual({ title: "Idea", text: "One\nTwo" });
    expect(firstWords("Idea\n", false)).toEqual({ title: "Idea", text: "" });
  });

  it("is the text at once if there is a headline", () => {
    expect(firstWords("One\nTwo", true)).toEqual({
      title: "",
      text: "One\nTwo",
    });
  });
});
