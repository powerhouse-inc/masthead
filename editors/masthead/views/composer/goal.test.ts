import { describe, expect, it } from "vitest";
import { goalAt, readGoal } from "./goal.js";

describe("where a problem leads", () => {
  it("is a field of the post, or a part of a place's tab", () => {
    expect(readGoal(goalAt(null, "summary"))).toEqual({
      channelId: null,
      part: "excerpt",
    });
    expect(readGoal(goalAt("x", "tags"))).toEqual({
      channelId: null,
      part: "tags",
    });
    expect(readGoal(goalAt("x", "text"))).toEqual({
      channelId: "x",
      part: "text",
    });
    expect(readGoal(goalAt("x", "place"))).toEqual({
      channelId: "x",
      part: null,
    });
    expect(readGoal(null)).toEqual({ channelId: null, part: "title" });
  });
});
