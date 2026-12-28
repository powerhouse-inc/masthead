import { describe, expect, it } from "vitest";
import { isFree, TOUCHED_FOR, type Hands } from "./hands.js";

const away: Hands = {
  isPressing: false,
  isCovered: false,
  hasFocus: false,
  isTouch: false,
  isPointedAt: false,
  isInSight: true,
  touchedAt: null,
};
const free = (hands: Partial<Hands>, now = 100_000) =>
  isFree({ ...away, ...hands }, now);

describe("whether something may move", () => {
  it("may while the pointer and the focus are elsewhere", () => {
    expect(free({})).toBe(true);
  });

  it("may not under a pointer, with the focus in it, or during a press", () => {
    expect(free({ isPointedAt: true })).toBe(false);
    expect(free({ hasFocus: true })).toBe(false);
    expect(free({ isPressing: true })).toBe(false);
  });

  it("may not below a question or a menu, which gives the hand back", () => {
    expect(free({ isCovered: true })).toBe(false);
  });

  it("may not on a touch screen as long as it is in sight", () => {
    expect(free({ isTouch: true })).toBe(false);
    expect(free({ isTouch: true, isInSight: false })).toBe(true);
  });

  it("may not either for a few seconds after a finger was on it", () => {
    const hands = { isTouch: true, isInSight: false, touchedAt: 100_000 };
    expect(free(hands, 100_000 + TOUCHED_FOR - 1)).toBe(false);
    expect(free(hands, 100_000 + TOUCHED_FOR)).toBe(true);
    expect(
      free({ ...hands, hasFocus: true }, 100_000 + TOUCHED_FOR),
      "somebody writes in it",
    ).toBe(false);
  });
});
