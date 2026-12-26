import { describe, expect, it } from "vitest";
import {
  lastUndo,
  MOST,
  nextUndo,
  withToast,
  type Shown,
} from "./toast-list.js";

const undo = () => undefined;
const say = (all: readonly Shown[], text: string, more = {}) =>
  withToast(all, { text, ...more }, all.length === 0 ? 1 : all.at(-1)!.id + 1);
const texts = (all: readonly Shown[]) => all.map(({ text }) => text);

describe("what was said", () => {
  it("stays as long as there is something to press", () => {
    let all = say([], "One is gone.", { undo });
    all = say(all, "Two is gone.", { undo });
    expect(texts(all)).toEqual(["One is gone.", "Two is gone."]);
    expect(all.every((toast) => toast.undo)).toBe(true);
    // Each is one of its own, also with the same words.
    expect(new Set(all.map(({ id }) => id)).size).toBe(2);
  });
  it("gives way to the next if there is nothing to press", () => {
    let all = say([], "One is gone.", { undo });
    all = say(all, "Undone.");
    all = say(all, "Saved.");
    expect(texts(all)).toEqual(["One is gone.", "Saved."]);
  });
  it("is at most three things, and the oldest goes first", () => {
    let all: Shown[] = [];
    for (const text of ["1", "2", "3", "4", "5"])
      all = say(all, text, { undo });
    expect(MOST).toBe(3);
    expect(texts(all)).toEqual(["3", "4", "5"]);
  });
  it("keeps refusals and links, too", () => {
    let all = say([], "No.", { isRefusal: true });
    all = say(all, "It is there.", { link: { label: "Open it", href: "#/" } });
    all = say(all, "Saved.");
    expect(texts(all)).toEqual(["No.", "It is there.", "Saved."]);
  });
  it("is taken back by the keys from the last one on", () => {
    let all = say([], "One is gone.", { undo });
    all = say(all, "Two is gone.", { undo });
    all = say(all, "Saved.");
    expect(lastUndo(all)?.text).toBe("Two is gone.");
    expect(lastUndo([])).toBeNull();
  });
  it("hands the focus on to the next Undo, or else to the one above", () => {
    let all = say([], "1", { undo });
    all = say(all, "2", { isRefusal: true });
    all = say(all, "3", { undo });
    expect(nextUndo(all, 1)).toBe(3);
    expect(nextUndo(all, 2)).toBe(3);
    expect(nextUndo(all, 3)).toBe(1);
    expect(nextUndo(say([], "Alone.", { undo }), 1)).toBeNull();
  });
});
