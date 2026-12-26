import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { asDoc } from "./memory-posts.js";
import type { PostDoc } from "./newsroom.js";
import { HOLD, outOf, outSays, shownIn, watchOut } from "./payoff.js";

const { room, posts: sample } = roomFor("noor");
const at = (time: string) => `2027-01-12T${time}.000Z`;
const NOW = Date.parse(at("10:00:10"));
const url = "https://putright.example/one";

type Steps = Parameters<typeof buildPost>[1][];
const post = (id: string, ...more: Steps): PostDoc =>
  asDoc(
    buildPost(
      {
        id,
        title: id,
        author: "mika",
        at: at("06:00:00"),
        body: "Words.",
        destinations: [
          goesTo.main("blog"),
          goesTo.teaser("x", 30, "Read {link}"),
        ],
      },
      steps.submitted("mika", at("06:01:00")),
      steps.approved("noor", at("07:00:00"), room.rules),
      steps.slot(at("10:00:00"), "noor", at("08:00:00")),
      ...more,
    ),
  );
const start = steps.started(at("10:00:05"), room.rules, room.moduleOf);
const blog = (time: string) =>
  steps.delivered("blog", "SENT", at(time), { url });

describe("a post that is out", () => {
  it("is in its main place, whatever its teasers do", () => {
    expect(outOf(post("one").state)).toBeNull();
    expect(outOf(post("one", start).state)).toBeNull();
    expect(outOf(post("one", start, blog("10:00:09")).state)).toEqual({
      channelId: "blog",
      at: Date.parse(at("10:00:09")),
      url,
    });
  });
});

describe("what is said of it", () => {
  it("is where it is, and what follows or can't", () => {
    const one = post("one", start, blog("10:00:09"));
    const payoff = { post: one, out: outOf(one.state)!, since: NOW };
    expect(outSays(payoff, room)).toBe(
      "On the blog since 10:00. X follows at 10:30.",
    );
    const off = withChannel(room, "x", { enabled: false });
    expect(outSays(payoff, off)).toBe(
      "On the blog since 10:00. X gets nothing until it is switched on.",
    );
  });
});

describe("the moment for a post that has gone out", () => {
  const before = [post("one"), post("two")];
  const watch = watchOut(null, [...sample, ...before], NOW, true);
  const after = [post("one", start, blog("10:00:09")), post("two")];

  it("comes when somebody is there to see it, and once", () => {
    expect(shownIn(watch, before, NOW)).toBeNull();
    const next = watchOut(watch, after, NOW, true);
    expect(shownIn(next, after, NOW)).toMatchObject({
      post: { id: "one" },
      out: { url },
    });
    expect(shownIn(next, after, NOW + HOLD)).toBeNull();
    // Its teaser follows without another one.
    const teaser = steps.delivered("x", "SENT", at("10:30:00"), { url });
    const all = [post("one", start, blog("10:00:09"), teaser), post("two")];
    const later = Date.parse(at("10:30:01"));
    expect(shownIn(watchOut(next, all, later, true), all, later)).toBeNull();
  });

  it("changes nothing as long as nothing goes out", () => {
    expect(watchOut(watch, before, NOW + 1000, true)).toBe(watch);
  });

  it("doesn't come for what went out while somebody was away", () => {
    const hidden = watchOut(watch, after, NOW, false);
    expect(shownIn(hidden, after, NOW)).toBeNull();
    expect(shownIn(watchOut(hidden, after, NOW, true), after, NOW)).toBeNull();
    // Offline or asleep, the news comes late.
    const late = NOW + 60_000;
    expect(shownIn(watchOut(watch, after, late, true), after, late)).toBeNull();
    // And not for all that was out before the app was opened.
    const first = watchOut(null, after, NOW, true);
    expect(shownIn(first, after, NOW)).toBeNull();
  });

  it("comes one after the other for two at once", () => {
    const both = [
      post("one", start, blog("10:00:08")),
      post("two", start, blog("10:00:09")),
    ];
    const next = watchOut(watch, both, NOW, true);
    expect(shownIn(next, both, NOW)?.post.id).toBe("one");
    expect(shownIn(next, both, NOW + HOLD)?.post.id).toBe("two");
    expect(shownIn(next, both, NOW + 2 * HOLD)).toBeNull();
  });
});
