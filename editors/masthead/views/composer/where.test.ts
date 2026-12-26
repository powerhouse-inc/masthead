import { describe, expect, it } from "vitest";
import { roomFor } from "../../dev/testing.js";
import { besideWhat } from "./where.js";

describe("the tab on which a text is", () => {
  const { post } = roomFor("noor");
  const { state } = post("kettle");

  it("is the first one for all that belongs to the post", () => {
    for (const field of ["slug", "excerpt", "tags", "brief"] as const) {
      expect(besideWhat(field, state)).toBe("text:blog");
    }
    expect(besideWhat("title", state)).toBe("title");
    expect(besideWhat("text:x", state)).toBe("text:x");
    expect(besideWhat("slug", { ...state, destinations: [] })).toBe("slug");
  });

  it("is that of a place that has the file", () => {
    const [{ id }] = state.media;
    expect(besideWhat(`alt:${id}`, state)).toBe("text:blog");
    const destinations = state.destinations.map((one) =>
      one.channelId === "x" ? { ...one, mediaId: "other" } : one,
    );
    const own = { ...state, destinations };
    expect(besideWhat("alt:other", own)).toBe("text:x");
    expect(besideWhat("alt:unused", own)).toBe("alt:unused");
  });
});
