import { describe, expect, it } from "vitest";
import {
  hrefOfBoard,
  PLAIN_VIEW,
  viewIn,
  type BoardView,
} from "./board-view.js";
import { placeIn } from "./place.js";

const there = (href: string) => viewIn(placeIn(href).search);

describe("the board's address", () => {
  it("is short as long as nothing is chosen", () => {
    expect(hrefOfBoard(PLAIN_VIEW)).toBe("#/board");
    expect(there("#/board")).toEqual(PLAIN_VIEW);
  });

  it("holds all that somebody has chosen, whatever they typed", () => {
    const view: BoardView = {
      find: "50 % off? a/b & “ünï” #1 + 2",
      channel: "x",
      person: "0x9273",
      tag: "déjà vu",
      needsMe: true,
      showsOlder: true,
      showsArchived: true,
    };
    expect(there(hrefOfBoard(view))).toEqual(view);
    expect(placeIn(hrefOfBoard(view))).toMatchObject({
      view: "board",
      id: null,
    });
  });

  it("can be read by people", () => {
    expect(
      hrefOfBoard({ ...PLAIN_VIEW, find: "sewing machine", channel: "x" }),
    ).toBe("#/board?find=sewing+machine&channel=x");
  });

  it("says whose needs they are: those of whoever opens it", () => {
    expect(hrefOfBoard({ ...PLAIN_VIEW, needsMe: true })).toBe(
      "#/board?needs=me",
    );
    expect(there("#/board?needs=noor")).toEqual(PLAIN_VIEW);
  });

  it("doesn't care about what it doesn't know", () => {
    expect(there("#/board?tag=&colour=red&older=perhaps")).toEqual(PLAIN_VIEW);
    expect(there("#/board?find=%E0%A4%A")).toMatchObject({ channel: null });
  });
});
