import { afterEach, describe, expect, it, vi } from "vitest";
import { cameTo, spotOf } from "./whose.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A page at this address, which changes it without loading anything. */
function pageAt(href: string) {
  const location = { href };
  const history = {
    state: null,
    replaceState: (_: unknown, __: string, next: URL) =>
      void (location.href = next.href),
  };
  vi.stubGlobal("window", { location, history });
  return location;
}

describe("what one person has looked for", () => {
  const BOARD = "https://c.example/d/x#/board?find=battery&needsMe=1";

  it("stays for them, and leaves the address for the next person", () => {
    const location = pageAt(BOARD);
    cameTo("noor");
    cameTo("noor");
    expect(location.href).toBe(BOARD);
    cameTo("mika");
    expect(location.href).toBe("https://c.example/d/x#/board");
  });

  it("keeps their place on the board from others", () => {
    const left = { whose: "noor", search: "", scrollTop: 500 };
    const back = {
      view: "board",
      id: null,
      detail: null,
      from: "post",
      opener: "board",
    } as const;
    expect(spotOf(left, back, "noor")).toBe(left);
    expect(spotOf(left, back, "mika")).toBeNull();
    expect(spotOf(left, { ...back, from: "desk" }, "noor")).toBeNull();
    expect(spotOf(left, { ...back, search: "find=a" }, "noor")).toBeNull();
    expect(spotOf(null, back, "noor")).toBeNull();
    // The post was opened from the Desk, long after the board.
    expect(spotOf(left, { ...back, opener: "desk" }, "noor")).toBeNull();
  });
});
