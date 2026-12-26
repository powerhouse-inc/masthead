import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { asDoc } from "../lib/memory-posts.js";
import type { Room } from "../lib/room.js";
import { liveNow, runSheet } from "../lib/runsheet.js";
import { HOUR, MINUTE } from "../lib/time.js";
import {
  liveLine,
  liveWords,
  progressOf,
  restWords,
  teaserWords,
} from "./live.js";

const { room, post } = roomFor("noor");
const at = (time: string) => `2027-01-12T${time}:00.000Z`;
type Steps = Parameters<typeof buildPost>[1][];
const planned = (channelId: string, ...more: Steps) =>
  asDoc(
    buildPost(
      {
        id: "p",
        title: "A post",
        author: "mika",
        at: at("06:00"),
        body: "Words.",
        destinations: [goesTo.main(channelId), goesTo.teaser("x", 25)],
      },
      steps.slot(at("10:00"), "noor", at("06:00")),
      steps.submitted("mika", at("06:01")),
      steps.approved("noor", at("06:02"), room.rules),
      ...more,
    ),
  );
const onItsWay = planned(
  "blog",
  steps.started(at("10:00"), room.rules, room.moduleOf),
  steps.delivered("blog", "SENT", at("10:00"), {
    url: "https://putright.example/a-post",
  }),
);
const says = (doc: typeof onItsWay, now: number, from: Room = room) => {
  const live = liveNow(runSheet([doc], from), [doc], now);
  return live && [liveWords(live, from, now), liveLine(live, from, now)];
};
const TEN = Date.parse(at("10:00"));

describe("what the band says while something is due", () => {
  it("promises that it goes out", () => {
    expect(says(planned("blog"), TEN)).toEqual([
      "Its time has come. It goes out any moment.",
      "Going out any moment",
    ]);
  });

  it("asks for a person where one has to publish it", () => {
    expect(says(planned("substack"), TEN)?.[0]).toBe(
      "Its time has come. In a moment somebody can publish it on Substack.",
    );
  });

  it("says of each place whether it gets it", () => {
    const noX = withChannel(room, "x", { connectionState: "DISCONNECTED" });
    expect(says(planned("blog"), TEN, noX)).toEqual([
      "Its time has come. Goes out at 10:00 on the blog. X gets nothing until it is connected.",
      "X isn’t connected",
    ]);
    const noBlog = withChannel(room, "blog", { enabled: false });
    const nothing =
      "Its time has come. Blog gets nothing until it is switched on. X waits for the link from the blog.";
    expect(says(planned("blog"), TEN, noBlog)?.[0]).toBe(nothing);
    // Whether the server looks makes no difference here.
    expect(says(planned("blog"), TEN + HOUR, noBlog)?.[0]).toBe(nothing);
  });

  it("says until when a late post still goes out", () => {
    expect(says(planned("blog"), TEN + 3 * MINUTE)).toEqual([
      "It was due at 10:00, but the server hasn’t sent it yet. If the server is back by 12:00, it still goes out.",
      "Due at 10:00, and the server is late",
    ]);
    expect(says(planned("blog"), TEN + 6 * HOUR)?.[0]).toBe(
      "It was due at 10:00, but the server hasn’t sent it yet. That is more than two hours ago, so it doesn’t go out any more. Give it another slot.",
    );
    const noX = withChannel(room, "x", { enabled: false });
    expect(says(planned("blog"), TEN + 3 * MINUTE, noX)?.[0]).toBe(
      "It was due at 10:00, but the server hasn’t sent it yet. If the server is back by 12:00, it still goes out. X gets nothing until it is switched on.",
    );
  });

  it("sets no limit for teasers, since they have none", () => {
    expect(says(onItsWay, TEN + 25 * MINUTE)?.[0]).toBe(
      "Its time has come. It goes out any moment.",
    );
    expect(says(onItsWay, TEN + 7 * HOUR)?.[0]).toBe(
      "It was due at 10:25, but the server hasn’t sent it yet. It goes out as soon as the server is back.",
    );
  });
});

describe("what the band says of teasers", () => {
  const words = (from: Room = room, doc = onItsWay) =>
    teaserWords(runSheet([doc], from)[0], from);

  it("is when, and what they point to", () => {
    expect(words()).toBe(
      "The teaser on X goes out at 10:25, with a link to putright.example/a-post.",
    );
  });

  it("names the day of one that leaves on another", () => {
    const { state } = onItsWay;
    const destinations = state.destinations.map((one) => ({
      ...one,
      delayMinutes: one.role === "TEASER" ? 2 * 24 * 60 : 0,
    }));
    expect(
      words(room, { ...onItsWay, state: { ...state, destinations } }),
    ).toBe(
      "The teaser on X goes out on Thu 14 Jan at 10:00, with a link to putright.example/a-post.",
    );
  });

  it("is why one can't go", () => {
    expect(words(withChannel(room, "x", { enabled: false }))).toBe(
      "X gets nothing until it is switched on.",
    );
  });

  it("doesn't call a post of its own a teaser", () => {
    const again = asDoc(
      buildPost(
        {
          id: "p",
          title: "A post",
          author: "mika",
          at: at("06:00"),
          body: "Words.",
          destinations: [goesTo.alone("x")],
        },
        steps.slot(at("10:00"), "noor", at("06:00")),
        steps.submitted("mika", at("06:01")),
        steps.approved("noor", at("06:02"), room.rules),
        steps.started(at("10:00"), room.rules, room.moduleOf),
      ),
    );
    expect(words(room, again)).toBe("X gets it at 10:00.");
  });
});

describe("how far each place has got", () => {
  const of = (doc: typeof onItsWay, time: string, from: Room = room) =>
    doc.state.destinations.map((place) =>
      progressOf(place, doc.state, from, Date.parse(at(time))),
    );

  it("says when a place gets it, from when it was sent again", () => {
    expect(of(onItsWay, "10:05")).toEqual(["Blog: posted", "X: at 10:25"]);
    const again = asDoc(
      buildPost(
        {
          id: "p",
          title: "A post",
          author: "mika",
          at: at("06:00"),
          body: "Words.",
          destinations: [
            goesTo.main("blog"),
            goesTo.teaser("x", 25, "A {link}"),
          ],
        },
        steps.slot(at("10:00"), "noor", at("06:00")),
        steps.submitted("mika", at("06:01")),
        steps.approved("noor", at("06:02"), room.rules),
        steps.started(at("10:00"), room.rules, room.moduleOf),
        steps.delivered("blog", "SENT", at("10:00"), {
          url: "https://putright.example/a-post",
        }),
        steps.delivered("x", "UNCLEAR", at("10:25")),
        steps.delivered("x", "QUEUED", at("12:50")),
      ),
    );
    expect(of(again, "12:50")).toEqual(["Blog: posted", "X: next"]);
  });

  it("says that a place is held up, or waits for the link", () => {
    const off = withChannel(room, "x", { enabled: false });
    expect(of(onItsWay, "10:05", off)[1]).toBe("X: held up");
    const begun = planned(
      "blog",
      steps.started(at("10:00"), room.rules, room.moduleOf),
    );
    expect(of(begun, "10:00")).toEqual(["Blog: next", "X: waits for the link"]);
  });
});

describe("a post that is being sent", () => {
  it("says how each place is doing", () => {
    const letter = post("letter41");
    const live = {
      post: letter,
      state: "sending",
      at: TEN,
      item: null,
    } as const;
    expect(liveWords(live, room, TEN)).toBe(
      "Going out now. The text is locked.",
    );
    expect(liveLine(live, room, TEN)).toContain("Substack: paste it now");
  });
});

describe("what is said of the rest of a post, beside a place that can't get it", () => {
  const long = `${"Words. ".repeat(60)}{link}`;
  const url = "https://putright.example/a-post";
  /** X can't take its teaser. Discord gets a post of its own. */
  const rest = (from: Room, places: string[], ...more: Steps) => {
    const all = [
      goesTo.main("blog"),
      goesTo.teaser("bluesky", 25),
      goesTo.alone("discord"),
      places.includes("blog")
        ? goesTo.teaser("x", 25, long)
        : goesTo.alone("x", long.replace("{link}", "")),
    ];
    const { state } = asDoc(
      buildPost(
        {
          id: "p",
          title: "A post",
          author: "mika",
          at: at("06:00"),
          body: "Words.",
          destinations: all.filter(({ channelId }) =>
            ["x", ...places].includes(channelId),
          ),
        },
        steps.slot(at("10:00"), "noor", at("06:00")),
        steps.submitted("mika", at("06:01")),
        steps.approved("noor", at("06:02"), room.rules),
        steps.started(at("10:00"), room.rules, room.moduleOf),
        ...more,
      ),
    );
    return restWords(state, "x", from);
  };
  const gets = (
    channelId: string,
    status: Parameters<typeof steps.delivered>[1],
  ) =>
    steps.delivered(channelId, status, at("10:00"), {
      ...(status === "SENT" ? { url } : {}),
      ...(status === "FAILED" ? { error: "No." } : {}),
    });
  const without = (id: string) => withChannel(room, id, { enabled: false });
  const ALL = "The rest of it is on its way.";

  it("is that it is on its way, if another place has it or gets it", () => {
    expect(rest(room, ["blog"])).toBe(ALL);
    expect(rest(room, ["blog"], gets("blog", "SENDING"))).toBe(ALL);
    expect(rest(room, ["blog", "bluesky"], gets("blog", "SENT"))).toBe(ALL);
  });

  it("is what failed", () => {
    const failed = gets("blog", "FAILED");
    expect(rest(room, ["blog"], failed)).toBe("It failed on the blog.");
    // Without the blog there is no link for Bluesky either.
    expect(rest(room, ["blog", "bluesky"], failed)).toBe(
      "It failed on the blog.",
    );
    expect(
      rest(room, ["blog", "discord"], failed, gets("discord", "FAILED")),
    ).toBe("It failed on the blog and Discord.");
    expect(rest(room, ["blog", "discord"], failed)).toBe(
      `It failed on the blog. ${ALL}`,
    );
  });

  it("is nothing, if there is no rest or it is held up", () => {
    expect(rest(room, [])).toBeNull();
    expect(rest(without("blog"), ["blog", "bluesky"])).toBeNull();
    expect(rest(room, ["blog"], gets("blog", "UNCLEAR"))).toBeNull();
    expect(rest(room, ["blog"], gets("blog", "SKIPPED"))).toBeNull();
  });

  it("doesn't count a blog that it was taken off", () => {
    const off = [
      gets("blog", "SENT"),
      gets("bluesky", "UNCLEAR"),
      gets("x", "UNCLEAR"),
      steps.offBlog("noor", at("10:05")),
      gets("bluesky", "QUEUED"),
      gets("x", "QUEUED"),
    ];
    expect(rest(room, ["blog", "bluesky"], ...off)).toBeNull();
  });

  it("is only some of it, if another place is held up as well", () => {
    expect(
      rest(without("discord"), ["blog", "discord"], gets("blog", "SENT")),
    ).toBe("Some of it is on its way.");
  });
});
