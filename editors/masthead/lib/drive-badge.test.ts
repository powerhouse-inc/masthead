import { describe, expect, it, vi } from "vitest";
import { badgeOf, createCounts } from "./drive-badge.js";

describe("the badge on a publication's drive", () => {
  it("is the number of things that need the person, and says so", () => {
    expect(badgeOf(5)).toEqual({ count: 5, label: "5 things need you" });
    expect(badgeOf(1)).toEqual({ count: 1, label: "1 thing needs you" });
    expect(badgeOf(0)).toBeNull();
  });

  it("changes with the drive it is about, and only then", () => {
    const counts = createCounts();
    const onChange = vi.fn();
    const stop = counts.subscribe(onChange);
    expect(counts.of("one")).toBe(0);
    counts.set("one", 3);
    counts.set("one", 3);
    expect(counts.of("one")).toBe(3);
    expect(counts.of("two")).toBe(0);
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    counts.set("one", 0);
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
