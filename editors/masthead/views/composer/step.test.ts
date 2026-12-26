import { describe, expect, it } from "vitest";
import { roomFor, withChannel } from "../../dev/testing.js";
import type { PostState } from "../../lib/newsroom.js";
import { SAMPLE_NOW } from "../../dev/sample.js";
import { allProblems } from "./advice.js";
import {
  audienceSays,
  audiencesOf,
  obstaclesOf,
  stepOf,
  whyNotApprove,
  withoutApproval,
} from "./step.js";

const noor = roomFor("noor");
const dario = roomFor("dario");
const mika = roomFor("mika");
const kettle = noor.post("kettle").state;

describe("the next step", () => {
  it("is a verdict only for those whose approval is missing", () => {
    expect(stepOf(kettle, dario.room)).toBe("judge");
    expect(stepOf(kettle, noor.room)).toBe("wait");
    expect(whyNotApprove(kettle, dario.room)).toBeNull();
    expect(whyNotApprove(kettle, noor.room)).toBe(
      "You can’t approve your own words.",
    );
    expect(whyNotApprove(kettle, mika.room)).toMatch(/^Authors write/);
    expect(withoutApproval(kettle, noor.room, SAMPLE_NOW)).toBe(
      "Without that, it stays here tomorrow at 12:00.",
    );
  });

  it("is another review if the rules have become stricter", () => {
    const { state } = noor.post("sewing");
    expect(stepOf(state, noor.room)).toBe("approved");
    const rules = { ...noor.room.rules, requiredApprovals: 3 };
    expect(stepOf(state, { ...noor.room, rules })).toBe("resubmit");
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
    const found = obstaclesOf(state, allProblems(state, noor.room), noor.room);
    expect(found).toEqual([
      { channelId: "#title", text: "Add a title." },
      {
        channelId: "x#text",
        text: "X, Mastodon and Discord: Add {link} to the text, where the main post's link goes.",
      },
      { channelId: "#slug", text: "Give the post an address." },
    ]);
    expect(
      obstaclesOf(kettle, allProblems(kettle, noor.room), noor.room),
    ).toEqual([]);
  });
});

describe("where something can be changed", () => {
  const goalOf = (state: PostState, room = noor.room) =>
    obstaclesOf(state, allProblems(state, room), room).map(
      ({ channelId }) => channelId,
    );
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

describe("a newsletter", () => {
  it("names how many people get it", () => {
    const room = withChannel(noor.room, "substack", {
      moduleId: "mailchimp",
      name: "Letters",
      accountLabel: "1,204 people",
    });
    const state: PostState = {
      ...kettle,
      destinations: [{ ...kettle.destinations[0], channelId: "substack" }],
    };
    expect(audienceSays(audiencesOf(state, room))).toBe(
      "Letters sends it by email to 1,204 people.",
    );
    expect(audiencesOf(kettle, room)).toEqual([]);
  });
});
