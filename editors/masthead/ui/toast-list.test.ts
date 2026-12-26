import { describe, expect, it } from "vitest";
import {
  isAnother,
  lastUndo,
  letIn,
  MOST,
  nextUndo,
  unspoken,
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
  it("never pushes a refusal out before something else", () => {
    let all = say([], "No.", { isRefusal: true });
    for (const text of ["1", "2", "3"]) all = say(all, text, { undo });
    expect(texts(all)).toEqual(["No.", "2", "3"]);
    all = say(all, "Nor that.", { isRefusal: true });
    all = say(all, "And not that.", { isRefusal: true });
    expect(texts(all)).toEqual(["No.", "Nor that.", "And not that."]);
    // There is no room for anything else until one is closed.
    expect(texts(say(all, "4", { undo }))).toEqual(texts(all));
    // Among themselves the oldest goes first.
    all = say(all, "Or that.", { isRefusal: true });
    expect(texts(all)).toEqual(["Nor that.", "And not that.", "Or that."]);
  });
  it("comes in as far as there is room for it", () => {
    const toast = (id: number, more = {}) => ({ id, text: `${id}`, ...more });
    const come = letIn({
      shown: [toast(1, { undo })],
      waiting: [toast(2), toast(3, { undo })],
    });
    expect(texts(come.shown)).toEqual(["1", "3"]);
    expect(come.waiting).toEqual([]);
    const refusals = [1, 2, 3].map((id) => toast(id, { isRefusal: true }));
    const full = letIn({
      shown: refusals,
      waiting: [toast(4, { undo }), toast(5)],
    });
    expect(full.shown).toEqual(refusals);
    // What can be pressed waits for room, and what only says something doesn't.
    expect(texts(full.waiting)).toEqual(["4"]);
    const freed = letIn({ ...full, shown: refusals.slice(1) });
    expect(texts(freed.shown)).toEqual(["2", "3", "4"]);
  });
  it("is for somebody else only if both are known", () => {
    expect(isAnother("noor", "dario")).toBe(true);
    expect(isAnother("noor", "noor")).toBe(false);
    // Signed out, or not there yet, is nobody.
    expect(isAnother(null, "noor")).toBe(false);
    expect(isAnother("noor", null)).toBe(false);
  });
  it("is read out at once if it waits and only says something", () => {
    const waiting = [
      { id: 1, text: "Moved.", undo },
      { id: 2, text: "Undone." },
      { id: 3, text: "No.", isRefusal: true },
    ];
    expect(unspoken(waiting, 0)).toEqual(waiting[1]);
    expect(unspoken(waiting, 2)).toBeNull();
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
