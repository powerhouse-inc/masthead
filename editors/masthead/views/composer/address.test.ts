import { describe, expect, it } from "vitest";
import { roomFor } from "../../dev/testing.js";
import type { PostState } from "../../lib/newsroom.js";
import { wordsOf } from "../../lib/words.js";
import { addressFor, isTakenOut, missingAddress } from "./address.js";

const noor = roomFor("noor");
const wren = roomFor("wren");
// Noor's, for the blog.
const kettle: PostState = {
  ...noor.post("kettle").state,
  status: "DRAFT",
  slug: null,
};

describe("the address that a title makes", () => {
  it("is one that no other post has", () => {
    const { posts } = noor;
    expect(addressFor("Größe & Co.", posts)).toBe("grosse-co");
    expect(addressFor("Zips", posts)).toBe("zips-2");
    const both = [
      ...posts,
      { ...posts[0], state: { ...kettle, slug: "zips-2" } },
    ];
    expect(addressFor("Zips", both)).toBe("zips-3");
    expect(addressFor("港", posts)).toBe("");
  });

  it("stays short enough with its number", () => {
    const long = "a".repeat(80);
    const taken = [{ ...noor.posts[0], state: { ...kettle, slug: long } }];
    expect(addressFor(long, taken)).toBe(`${"a".repeat(78)}-2`);
  });
});

describe("a post without an address", () => {
  const missing = (state: PostState, desk = noor) =>
    missingAddress(state, wordsOf(state), desk.room, []);

  it("gets it from its title, once there is some text", () => {
    expect(missing(kettle)).toBe("why-your-kettle-has-no-screws");
    expect(missing({ ...kettle, title: " " })).toBeNull();
    // An idea that somebody only looks at stays as it is.
    const idea = {
      ...kettle,
      body: "",
      destinations: kettle.destinations.map((one) => ({ ...one, text: null })),
    };
    expect(missing(idea)).toBeNull();
  });

  it("keeps the one that it has", () => {
    expect(missing({ ...kettle, slug: "mine" })).toBeNull();
  });

  it("needs none off the blog", () => {
    const destinations = kettle.destinations.filter(
      ({ channelId }) => channelId !== "blog",
    );
    expect(missing({ ...kettle, destinations })).toBeNull();
  });

  it("gets none by somebody who hasn’t written any of it", () => {
    // They would count as one of its writers then, and couldn't approve it.
    expect(missing(kettle, wren)).toBeNull();
  });

  it("gets none that would take back what somebody has read", () => {
    expect(missing({ ...kettle, status: "IN_REVIEW" })).toBeNull();
    expect(missing({ ...kettle, status: "APPROVED" })).toBeNull();
  });
});

describe("an address that somebody has taken out", () => {
  it("is one that the title would make, and not one that went with the title", () => {
    expect(isTakenOut({ title: "Zips", slug: "" })).toBe(true);
    expect(isTakenOut({ title: "Zips", slug: "zips" })).toBe(false);
    expect(isTakenOut({ title: "", slug: "" })).toBe(false);
    // A title without Latin letters makes none, so nobody has taken it out.
    expect(isTakenOut({ title: "港", slug: "" })).toBe(false);
  });
});
