import { describe, expect, it } from "vitest";
import { roomFor } from "../dev/testing.js";
import type { Delivery } from "./newsroom.js";
import { placeToDo, placeWord } from "./place-words.js";

const { room } = roomFor("noor");
const both = (channelId: string, status: Delivery["status"]) => [
  placeWord({ channelId, status }, room),
  placeToDo({ channelId, status }, room),
];

describe("a place on its way", () => {
  it("failed only if nothing arrived, and may be out if nobody knows", () => {
    expect(both("x", "FAILED")).toEqual(["Failed", "X failed"]);
    expect(both("x", "UNCLEAR")).toEqual(["May be out", "Look if it is on X"]);
    expect(both("blog", "UNCLEAR")[1]).toBe("Look if it is on the blog");
  });

  it("tells publishing by hand from a link that is missing", () => {
    expect(both("substack", "NEEDS_ACTION")).toEqual([
      ...["Publish it there", "Publish it on Substack"],
    ]);
    expect(both("x", "NEEDS_ACTION")).toEqual([
      ...["Needs its link", "Paste the link from X"],
    ]);
  });

  it("asks nobody for anything that goes on by itself", () => {
    for (const status of ["QUEUED", "SENDING", "SENT", "SKIPPED"] as const) {
      expect(placeToDo({ channelId: "x", status }, room)).toBeNull();
    }
  });
});
