import { describe, expect, it } from "vitest";
import { holding, letGo, rowsOf, type Held } from "./held.js";

const row = (key: string) => ({ key });
const [a, b, c, d] = ["a", "b", "c", "d"].map(row);
const none: Held<{ key: string }> = new Map();

describe("rows that are open", () => {
  it("are nothing special while they are in the list", () => {
    const held = holding(none, [a, b, c], "b");
    expect(rowsOf([a, b, c], held)).toEqual([
      { row: a, isGone: false },
      { row: b, isGone: false },
      { row: c, isGone: false },
    ]);
  });

  it("stay where they were when they leave the list", () => {
    const held = holding(none, [a, b, c], "b");
    expect(rowsOf([a, c], held)).toEqual([
      { row: a, isGone: false },
      { row: b, isGone: true },
      { row: c, isGone: false },
    ]);
    // Also when the others leave, or new ones come.
    expect(rowsOf([], held)).toEqual([{ row: b, isGone: true }]);
    expect(rowsOf([d, a, c], held).map(({ row }) => row.key)).toEqual([
      "d",
      "b",
      "a",
      "c",
    ]);
  });

  it("go once they are let go", () => {
    const held = letGo(holding(none, [a, b, c], "b"), "b");
    expect(rowsOf([a, c], held).map(({ row }) => row.key)).toEqual(["a", "c"]);
  });

  it("change nothing for a row that isn't there", () => {
    expect(holding(none, [a], "z")).toBe(none);
    expect(letGo(none, "z")).toBe(none);
  });
});
