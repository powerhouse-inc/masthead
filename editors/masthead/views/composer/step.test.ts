import { describe, expect, it } from "vitest";
import { roomFor, withChannel } from "../../dev/testing.js";
import type { PostState } from "../../lib/newsroom.js";
import { SAMPLE_NOW } from "../../dev/sample.js";
import { allProblems } from "./advice.js";
import { asksHere, obstaclesOf, stepOf, withoutApproval } from "./step.js";

const noor = roomFor("noor");
const dario = roomFor("dario");
const kettle = noor.post("kettle").state;

describe("the next step", () => {
  it("is a verdict only for those whose approval is missing", () => {
    expect(stepOf(kettle, dario.room)).toBe("judge");
    expect(stepOf(kettle, noor.room)).toBe("wait");
    expect(withoutApproval(kettle, noor.room, SAMPLE_NOW)).toBe(
      "If nobody approves it by tomorrow, 12:00, it won’t go out.",
    );
  });

  it("is another review if the rules have become stricter", () => {
    const { state } = noor.post("sewing");
    expect(stepOf(state, noor.room)).toBe("approved");
    const rules = { ...noor.room.rules, requiredApprovals: 3 };
    expect(stepOf(state, { ...noor.room, rules })).toBe("resubmit");
  });
});

describe("whether the review asks this person for something", () => {
  const asks = (who: typeof noor, id: string) =>
    asksHere(who.post(id), who.room, SAMPLE_NOW);

  it("does while their approval is missing", () => {
    expect(asks(dario, "kettle")).toBe(true);
    expect(asks(noor, "kettle")).toBe(false);
  });

  it("doesn't while they write, also after a request for changes", () => {
    expect(noor.post("cafe").state.status).toBe("CHANGES_REQUESTED");
    expect(asks(noor, "cafe")).toBe(false);
    expect(asks(roomFor("mika"), "zip")).toBe(false);
  });

  it("does while a place waits for them, and not for those who can't help", () => {
    expect(asks(dario, "glue")).toBe(true);
    expect(asks(dario, "letter41")).toBe(true);
    expect(asks(roomFor("mika"), "glue")).toBe(false);
  });

  it("doesn't once nobody is asked any more", () => {
    expect(asks(dario, "sewing")).toBe(false);
    expect(asks(dario, "hinge")).toBe(false);
  });
});

describe("what stands in the way of a review", () => {
  it("is said once, with the places it is about and where to change it", () => {
    const state: PostState = {
      ...kettle,
      title: "",
      slug: null,
      destinations: kettle.destinations.map((one) =>
        one.role === "TEASER" ? { ...one, text: "No link" } : one,
      ),
    };
    const found = obstaclesOf(allProblems(state, noor.room), noor.room);
    expect(found).toEqual([
      { goal: "#title", text: "Add a title." },
      {
        goal: "x#text",
        text: "X, Mastodon and Discord: Add {link} to the text, where the main post’s link goes.",
      },
    ]);
    expect(obstaclesOf(allProblems(kettle, noor.room), noor.room)).toEqual([]);
  });
});

describe("an address that is missing", () => {
  const asksFor = (change: Partial<PostState>) =>
    obstaclesOf(
      allProblems({ ...kettle, slug: null, ...change }, noor.room),
      noor.room,
    ).map(({ goal }) => goal);

  it("is asked for only if the title won't make it by itself", () => {
    expect(asksFor({})).toEqual(["#slug"]);
    expect(asksFor({ title: "" })).toEqual(["#title"]);
    expect(asksFor({ body: "" })).toEqual(["blog#text"]);
  });
});

describe("where something can be changed", () => {
  const goalOf = (state: PostState, room = noor.room) =>
    obstaclesOf(allProblems(state, room), room).map(({ goal }) => goal);
  const ghost = withChannel(noor.room, "discord", {
    moduleId: "ghost",
    name: "Ghost",
  });

  it("is the field of the post, wherever it was noticed", () => {
    const copy = kettle.destinations.map((one) =>
      one.channelId === "discord"
        ? { ...one, role: "COPY" as const, text: null }
        : one,
    );
    const long = {
      ...kettle,
      destinations: copy,
      excerpt: "Long. ".repeat(80),
    };
    expect(goalOf(long, ghost)).toEqual(["#excerpt"]);
    expect(
      goalOf({ ...long, excerpt: "", title: "T".repeat(300) }, ghost),
    ).toEqual(["#title"]);
  });

  it("is the place itself, its text, its image or that image's words", () => {
    expect(goalOf(noor.post("tram").state)).toEqual(["linkedin"]);
    const [cover] = kettle.media;
    expect(goalOf({ ...kettle, media: [{ ...cover, alt: "" }] })).toEqual([
      "blog#alt",
    ]);
    const heavy = { ...cover, id: "heavy", bytes: 900_000_000 };
    const media = [cover, heavy];
    const destinations = kettle.destinations.map((one) =>
      one.channelId === "x" ? { ...one, mediaId: "heavy" } : one,
    );
    expect(goalOf({ ...kettle, media, destinations })).toEqual(["x#media"]);
  });
});
