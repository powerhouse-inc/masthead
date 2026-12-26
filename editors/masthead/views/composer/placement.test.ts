import { describe, expect, it } from "vitest";
import { problems } from "../../../../lib/compose.js";
import { roomFor } from "../../dev/testing.js";
import { channelStateIn } from "../../lib/channel-state.js";
import type { PostState } from "../../lib/newsroom.js";
import { allProblems, grouped, lacksAddress, problemsAt } from "./advice.js";
import {
  addable,
  addingMeans,
  placeSays,
  rolesOf,
  whyItStays,
} from "./placement.js";

const { room, post } = roomFor("noor");
const kettle = post("kettle").state;
const without = (...ids: string[]): PostState => ({
  ...kettle,
  destinations: kettle.destinations.filter(
    (one) => !ids.includes(one.channelId),
  ),
});

describe("the places of a post", () => {
  it("can be added with the role that fits, or say why not", () => {
    const offered = addable(without("x"), room);
    const of = (id: string) => offered.find((one) => one.channelId === id);
    expect(of("blog")).toBeUndefined();
    expect(of("x")?.choice).toMatchObject({ role: "TEASER" });
    expect(of("x")?.says).toMatch(/^Teaser, .* after the main place$/);
    expect(of("linkedin")).toMatchObject({
      choice: null,
      says: "Sign in to LinkedIn first",
    });
    expect(of("substack")?.choice).toMatchObject({ role: "COPY" });
    const empty = addable({ ...kettle, destinations: [] }, room);
    const roles = Object.fromEntries(
      empty.map(({ channelId, choice }) => [channelId, choice?.role]),
    );
    expect(roles).toMatchObject({ blog: "MAIN", x: "POST" });
  });

  it("keep the main place while others point to it", () => {
    expect(whyItStays(kettle, "blog", room)).toMatch(/point to it/);
    expect(whyItStays(kettle, "x", room)).toBeNull();
    const alone = without(
      ...kettle.destinations
        .map(({ channelId }) => channelId)
        .filter((id) => id !== "blog"),
    );
    expect(whyItStays(alone, "blog", room)).toBeNull();
    expect(rolesOf(kettle, "x", room)).toEqual([
      { role: "TEASER", why: null },
      { role: "POST", why: null },
    ]);
  });

  it("say when they get it, and what another one means", () => {
    const [main, teaser] = kettle.destinations;
    expect(placeSays(kettle, main, room)).toBe("The whole post.");
    expect(placeSays(kettle, { ...teaser, delayMinutes: 0 }, room)).toBe(
      "Teaser, as soon as the blog is out.",
    );
    expect(addingMeans(post("sewing").state)).toMatch(/back to review/);
    expect(addingMeans({ ...kettle, status: "DRAFT" })).toBeNull();
  });
});

describe("what stands in the way", () => {
  const broken: PostState = {
    ...kettle,
    slug: null,
    destinations: kettle.destinations.map((one) =>
      one.role === "TEASER" ? { ...one, text: "No link" } : one,
    ),
  };

  it("is asked for one place, and is the same as in the whole list", () => {
    const all = problems(broken, room.moduleOf, channelStateIn(room));
    for (const { channelId } of broken.destinations) {
      const here = all.filter((one) => one.channelId === channelId);
      expect(problemsAt(broken, channelId, room)).toHaveLength(here.length);
      expect(problemsAt(broken, channelId, room)).toEqual(
        expect.arrayContaining(here),
      );
    }
  });

  it("is said once for all the places it is about", () => {
    const [first] = grouped(allProblems(broken, room));
    expect(first.code).toBe("link-missing");
    expect(first.channelIds.length).toBeGreaterThan(1);
    expect(lacksAddress(broken)).toBe(true);
    expect(lacksAddress(kettle)).toBe(false);
  });
});
