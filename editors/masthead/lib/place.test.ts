import { describe, expect, it } from "vitest";
import { hrefOf, placeIn } from "./place.js";

describe("where the app is", () => {
  it("starts at the desk, and goes there from nowhere", () => {
    for (const hash of ["", "#", "#/", "#/nowhere", "#other"]) {
      expect(placeIn(hash)).toEqual({ view: "desk", id: null, detail: null });
    }
  });

  it("reads back what it writes", () => {
    const places = [
      { view: "desk", id: null, detail: null },
      { view: "calendar", id: null, detail: null },
      { view: "post", id: "sewing", detail: "x" },
      { view: "post", id: "a/b #c?", detail: null },
      { view: "new", id: "2027-01-17T10:00:00.000Z", detail: "7-10:00" },
      { view: "integrations", id: "linkedin", detail: null },
    ] as const;
    for (const place of places) {
      expect(placeIn(hrefOf(place.view, place.id, place.detail))).toEqual(
        place,
      );
    }
  });

  it("survives an address that somebody broke", () => {
    expect(placeIn("#/post/%E0%A4%A")).toMatchObject({ view: "desk" });
  });

  it("hands on what a screen keeps after the question mark", () => {
    expect(placeIn("#/board?find=a%3Fb&channel=x")).toEqual({
      view: "board",
      id: null,
      detail: null,
      search: "find=a%3Fb&channel=x",
    });
    expect(placeIn("#/post/a%3Fb?why=?")).toMatchObject({
      id: "a?b",
      search: "why=?",
    });
    expect(placeIn("#/board?")).not.toHaveProperty("search");
  });

  it("needs a post to show one", () => {
    expect(placeIn("#/post")).toMatchObject({ view: "desk" });
  });
});
