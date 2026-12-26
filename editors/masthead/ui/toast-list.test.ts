import { describe, expect, it } from "vitest";
import {
  arrive,
  lastUndo,
  MOST,
  nextUndo,
  onNextPost,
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
  const toast = (id: number, more = {}) => ({ id, text: `${id}`, ...more });
  const refused = { isRefusal: true };
  it("comes in as far as there is room for it", () => {
    const come = arrive(
      {
        shown: [toast(1, { undo })],
        waiting: [toast(2), toast(3, { undo })],
      },
      false,
    );
    expect(texts(come.shown)).toEqual(["1", "3"]);
    expect(come.waiting).toEqual([]);
    const refusals = [1, 2, 3].map((id) => toast(id, refused));
    const full = arrive(
      { shown: refusals, waiting: [toast(4, { undo }), toast(5)] },
      false,
    );
    expect(full.shown).toEqual(refusals);
    // What can be pressed waits for room, and what only says something doesn't.
    expect(texts(full.waiting)).toEqual(["4"]);
    const freed = arrive({ ...full, shown: refusals.slice(1) }, false);
    expect(texts(freed.shown)).toEqual(["2", "3", "4"]);
  });
  it("comes in above the others at once while they are held", () => {
    const shown = [toast(1, { undo }), toast(2), toast(3, { undo })];
    const held = arrive(
      { shown, waiting: [toast(4, refused), toast(5)] },
      true,
    );
    // Nothing is taken away, so nothing moves.
    expect(texts(held.shown)).toEqual(["5", "4", "1", "2", "3"]);
    expect(held.waiting).toEqual([]);
    expect(arrive(held, true)).toBe(held);
    // Once they are free, the oldest go, wherever they are.
    const free = arrive(held, false);
    expect(texts(free.shown)).toEqual(["5", "4", "3"]);
    expect(arrive(free, false)).toBe(free);
    // What was done last is still the first to be taken back.
    const two = [toast(2, { undo }), toast(1, { undo })];
    expect(lastUndo(two)?.id).toBe(2);
    // The oldest makes room, though it isn't at the top.
    const more = withToast([...two, toast(3, { undo })], toast(4, { undo }), 4);
    expect(texts(more)).toEqual(["2", "3", "4"]);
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

describe("once another post is open", () => {
  it("only what one can press is still there", () => {
    const said = (id: number, text: string, more = {}): Shown => ({
      ...{ id, text },
      ...more,
    });
    const undone = said(1, "Moved.", { undo });
    const no = said(2, "No.", { isRefusal: true });
    const approved = said(3, "“One” is approved.");
    const left = onNextPost({
      shown: [undone, no, approved],
      waiting: [said(4, "Saved.")],
    });
    expect(left).toEqual({ shown: [undone, no], waiting: [] });
    // Nothing is drawn again for nothing.
    expect(onNextPost(left)).toBe(left);
  });
});
