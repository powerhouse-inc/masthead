import { describe, expect, it } from "vitest";
import { atMost, budgetIn, usd } from "./money.js";

describe("dollars", () => {
  it("are short, and exact where it is less than ten cents", () => {
    expect([0, 0.0004, 0.006, 0.035, 0.24, 6.42, 20].map(usd)).toEqual([
      "$0",
      "less than $0.001",
      "$0.006",
      "$0.035",
      "$0.24",
      "$6.42",
      "$20.00",
    ]);
  });

  it("are rounded up where they are a limit", () => {
    expect([0.0061, 0.055, 0.24, 1.001].map(atMost)).toEqual([
      "$0.01",
      "$0.06",
      "$0.24",
      "$1.01",
    ]);
  });

  it("are read as people type them", () => {
    expect(budgetIn("20")).toBe(20);
    expect(budgetIn(" $12.50 ")).toBe(12.5);
    expect(budgetIn("12,50")).toBe(12.5);
    expect(budgetIn("0")).toBe(0);
    for (const wrong of ["", "-1", "ten", "1,000,000.5.1", "1e9"]) {
      expect(budgetIn(wrong), wrong).toBeNull();
    }
  });
});
