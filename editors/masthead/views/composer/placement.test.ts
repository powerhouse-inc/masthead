import { seenIn } from "../../lib/revision.js";
import { describe, expect, it, vi } from "vitest";
import { problems } from "../../../../lib/compose.js";
import { sampleNewsroom } from "../../dev/sample.js";
import { atDesk, roomFor, value, withChannel } from "../../dev/testing.js";
import { channelStateIn } from "../../lib/channel-state.js";
import type { PostState } from "../../lib/newsroom.js";
import { allProblems, grouped, lacksAddress, problemsAt } from "./advice.js";
import {
  addable,
  addingMeans,
  mainBack,
  mainsFor,
  placeSays,
  rolesOf,
  whyItStays,
  withMain,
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

  it("get another main one in one go, and keep their texts", () => {
    const roles = (to: string, from: PostState = kettle, by = room) =>
      withMain(from, to, by)!.map(({ channelId, role, delayMinutes }) =>
        [channelId, role, delayMinutes].join(" "),
      );
    expect(roles("substack")).toEqual([
      "blog COPY 0",
      "x TEASER 30",
      "mastodon TEASER 30",
      "discord TEASER 120",
      "substack MAIN 0",
    ]);
    // Nothing is said of their texts and images, so they stay.
    for (const choice of withMain(kettle, "substack", room)!) {
      expect(choice).not.toHaveProperty("text");
      expect(choice).not.toHaveProperty("mediaId");
    }
    // One that is there already changes places with it.
    const both: PostState = {
      ...kettle,
      destinations: [
        ...kettle.destinations,
        { ...kettle.destinations[0], channelId: "substack", role: "COPY" },
      ],
    };
    expect(
      roles("substack", both).filter((one) => !/TEASER/.test(one)),
    ).toEqual(["blog COPY 0", "substack MAIN 0"]);
    // What takes no copy goes out.
    const only = withChannel(room, "blog", { moduleId: "webhook-main" });
    const mainOnly = {
      ...only,
      moduleOf: (id: string) => {
        const module = room.moduleOf(id === "blog" ? "substack" : id);
        return id === "blog" && module
          ? {
              ...module,
              content: { ...module.content, roles: ["MAIN" as const] },
            }
          : module;
      },
    };
    expect(roles("substack", kettle, mainOnly)[0]).toBe("x TEASER 30");
    expect(withMain(kettle, "blog", room)).toBeNull();
  });

  it("really keep them, as the newsroom changes the post", async () => {
    vi.useFakeTimers();
    const { actions, post: at } = atDesk(sampleNewsroom());
    const before = at("kettle").state;
    const next = withMain(before, "substack", room)!;
    await value(actions.setDestinations("kettle", next, seenIn(before)));
    const { destinations } = at("kettle").state;
    for (const { channelId, text, delayMinutes } of before.destinations) {
      const now = destinations.find((one) => one.channelId === channelId);
      expect(now).toMatchObject({ text, delayMinutes });
    }
    expect(destinations.filter(({ role }) => role === "MAIN")).toHaveLength(1);
    vi.useRealTimers();
  });

  it("go back without a word lost that somebody has written since", () => {
    const old = kettle.destinations;
    const next = withMain(kettle, "substack", room)!;
    const asPlaces = (choices: typeof next): PostState["destinations"] =>
      choices.map((one) => ({
        text: old.find((was) => was.channelId === one.channelId)?.text ?? null,
        mediaId: null,
        ...one,
        withoutMedia: false,
        delayMinutes: one.delayMinutes ?? 0,
      }));
    const roleOf = (all: typeof next, id: string) =>
      all.find((one) => one.channelId === id)?.role;
    const now = asPlaces(next);
    const back = mainBack(kettle, now, "substack");
    expect(roleOf(back, "blog")).toBe("MAIN");
    expect(roleOf(back, "substack")).toBeUndefined();
    expect(back).toHaveLength(old.length);
    // Dario has added Bluesky meanwhile, and written something for Substack.
    const [first] = now;
    const more = [
      ...now.map((one) =>
        one.channelId === "substack" ? { ...one, text: "Dear all" } : one,
      ),
      { ...first, channelId: "bluesky", role: "TEASER" as const, text: "Hey" },
    ];
    const kept = mainBack(kettle, more, "substack");
    expect(roleOf(kept, "bluesky")).toBe("TEASER");
    expect(roleOf(kept, "substack")).toBe("COPY");
    expect(kept.filter(({ role }) => role === "MAIN")).toHaveLength(1);
  });

  it("offer every place that can be the main one, or say why not", () => {
    const offered = mainsFor(kettle, room);
    expect(offered).toEqual([
      {
        channelId: "substack",
        why: null,
        says: "The blog gets a copy then. Teasers point to Substack and keep their texts.",
      },
    ]);
    const off = withChannel(room, "substack", { enabled: false });
    expect(mainsFor(kettle, off)[0].why).toBe("Substack is switched off");
    // Its teasers need a link, which not every place gives back.
    const mute = {
      ...room,
      moduleOf: (id: string) => {
        const module = room.moduleOf(id);
        return id === "substack" && module
          ? {
              ...module,
              content: { ...module.content, returnsLink: "never" as const },
            }
          : module;
      },
    };
    expect(mainsFor(kettle, mute)[0].why).toBe(
      "It gives no link back, and the teasers need one.",
    );
  });

  it("say when they get it, and what another one means", () => {
    const [main, teaser] = kettle.destinations;
    expect(placeSays(kettle, main, room)).toBe(
      "Main place, with the whole post.",
    );
    expect(placeSays(kettle, { ...main, text: "Short." }, room)).toBe(
      "Main place, with a text of its own.",
    );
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
