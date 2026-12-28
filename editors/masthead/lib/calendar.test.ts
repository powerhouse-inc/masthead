import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { SAMPLE_NOW } from "../dev/sample.js";
import {
  clocksOf,
  daysOf,
  followingOf,
  freeSlotsIn,
  isFree,
  outlookOf,
  whenOf,
  withoutSlot,
  type CalendarDay,
  type Following,
} from "./calendar.js";
import { asDoc, type PostStep } from "./memory-posts.js";
import { sampleModules } from "../dev/modules.js";
import type { PostDoc, Slot } from "./newsroom.js";
import { followingLook, planLook } from "./plan-look.js";
import { roomOf, type Room } from "./room.js";
import { titleOf } from "./standing.js";
import { HOUR, MINUTE } from "./time.js";
import { dayIn } from "./weeks.js";

const { room, posts, post } = roomFor("noor");
const NOW = SAMPLE_NOW;
const day = (text: string) => dayIn(text)!;
const week = (text: string) => ({ from: day(text), to: day(text) + 7 });
const THIS_WEEK = week("2027-01-11");

/** The same publication, in another zone and with other slots. */
function roomIn(
  timezone: string,
  ...slots: [weekday: number, time: string][]
): Room {
  const { publication, me, rules } = room;
  const state = {
    ...publication,
    timezone,
    slots: slots.map(([weekday, time]): Slot => {
      const id = `${weekday}-${time}`;
      return { id, weekday, time, label: null, presetId: null };
    }),
  };
  return roomOf({
    publication: { id: "p", state },
    me,
    rules,
    modules: sampleModules,
  });
}

/** `10:00 The title`, `10:00 free`, `10:00 -` for a slot that passed. */
const told = (days: readonly CalendarDay[], { times }: Room) =>
  days.map(({ spots }) =>
    spots.map((spot) => {
      const what = [
        ...spot.posts.map(({ id }) => id),
        ...spot.missed.map(({ id }) => `${id} missed`),
        ...spot.teasers.map(
          ({ post: of, channels }) => `${of.id} on ${channels.join()}`,
        ),
      ];
      const none = isFree(spot) ? "free" : "-";
      return `${times.clock(spot.at)} ${what.join() || none}`;
    }),
  );

const planned = (id: string, at: string, ...later: [string, number][]) =>
  asDoc(
    buildPost(
      {
        id,
        title: id,
        author: "mika",
        at: "2026-01-01T09:00:00.000Z",
        destinations: [
          goesTo.main("blog"),
          ...later.map(([channel, delay]) =>
            goesTo.teaser(channel, delay, "{link}"),
          ),
        ],
      },
      steps.slot(at, "noor", "2026-01-02T09:00:00.000Z"),
    ),
  );

describe("a week of the sample", () => {
  const days = daysOf(posts, room, NOW, THIS_WEEK);

  it("has every slot and every post, also at a time of its own", () => {
    expect(told(days, room)).toEqual([
      ["18:00 letter41"],
      ["08:52 glue", "10:00 sewing", "16:00 battery"],
      ["12:00 kettle"],
      ["10:00 tram"],
      ["16:00 cafe"],
      [],
      ["10:00 free"],
    ]);
    expect(clocksOf(days, room.times)).toEqual([
      "08:52",
      "10:00",
      "12:00",
      "16:00",
      "18:00",
    ]);
    const [, tuesday] = days;
    expect(tuesday.spots.map(({ slot }) => slot?.label)).toEqual([
      undefined,
      "Long read",
      "Quick fix",
    ]);
  });

  it("keeps a missed post where it was, and lists it as without a slot", () => {
    const before = daysOf(posts, room, NOW, week("2027-01-04"));
    expect(told(before, room)).toEqual([
      ["18:00 -"],
      ["10:00 -", "16:00 -"],
      ["12:00 -"],
      ["10:00 hinge"],
      ["16:00 solder missed"],
      [],
      ["10:00 -"],
    ]);
    expect(withoutSlot(posts, room, NOW).map(titleOf)).toEqual([
      "Is this worth soldering? Three questions to ask first",
      "Darning, explained with a light bulb",
      expect.stringContaining("bike"),
    ]);
  });

  it("shows what went out, even if somebody put it away since", () => {
    const december = daysOf(posts, room, NOW, week("2026-12-21"));
    expect(told(december, room)[1]).toContain("12:00 holiday");
  });

  it("doesn't show what was put away before it went out", () => {
    const { state } = post("tram");
    const away: PostDoc = {
      ...post("tram"),
      state: { ...state, status: "ARCHIVED" },
    };
    const [, , , thursday] = daysOf([away], room, NOW, THIS_WEEK);
    expect(thursday.spots.map(isFree)).toEqual([true]);
  });

  it("counts what is still to come", () => {
    // The tram's teaser needs a sign-in, so that post is held up.
    expect(outlookOf(days, room)).toEqual({
      sure: 1,
      held: 1,
      notApproved: 3,
      free: 1,
    });
    const late = NOW + 2 * HOUR;
    const later = daysOf(posts, room, late, THIS_WEEK);
    expect(outlookOf(later, room).sure).toBe(0);
  });

  it("knows how many slots are free somewhere else", () => {
    const free = (text: string, to = room) =>
      freeSlotsIn(posts, to, NOW, week(text));
    expect(free("2027-01-11")).toBe(1);
    expect(free("2027-01-18")).toBe(3);
    expect(free("2027-02-01")).toBe(7);
    // Over, or nothing that could be free.
    expect(free("2027-01-04")).toBeNull();
    expect(free("2027-01-18", roomIn("Europe/Lisbon"))).toBeNull();
    const full = roomIn("Europe/Lisbon", [2, "10:00"]);
    expect(free("2027-01-18", full)).toBe(0);
  });

  it("takes a post whose slot has passed unapproved as one to plan", () => {
    const ids = (now: number) =>
      withoutSlot(posts, room, now).map(({ id }) => id);
    expect(ids(NOW)).not.toContain("battery");
    expect(ids(NOW + 7 * HOUR)).toContain("battery");
    // This one is approved, and goes out as soon as the server looks. If that
    // takes too long, it needs another slot, too.
    expect(ids(NOW + HOUR)).not.toContain("sewing");
    expect(ids(NOW + 3 * HOUR)).toContain("sewing");
  });
});

describe("teasers", () => {
  it("come with their main post, each at its own time", () => {
    const clocks = followingOf(post("sewing"), room, NOW).map(
      ({ at, channels }) => [at && room.times.clock(at), ...channels],
    );
    expect(clocks).toEqual([
      ["10:30", "x", "bluesky"],
      ["12:00", "discord"],
    ]);
  });

  it("have no time as long as the link is missing", () => {
    expect(followingOf(post("letter41"), room, NOW)).toMatchObject([
      { at: null, waitsForLink: true, channels: ["x", "discord"] },
    ]);
  });

  it("have a place of their own on another day, across a week, too", () => {
    const sunday = planned(
      "sunday",
      "2027-01-17T22:00:00.000Z",
      ["x", 60],
      ["bluesky", 180],
      ["discord", 24 * 60],
    );
    const next = week("2027-01-18");
    expect(told(daysOf([sunday], room, NOW, next), room)[0]).toEqual([
      "01:00 sunday on bluesky",
      "18:00 free",
      "22:00 sunday on discord",
    ]);
  });
});

describe("teasers of a post that is late", () => {
  const { state } = post("sewing");
  const slot = Date.parse(state.schedule!.slotAt);
  const after = (minutes: number) =>
    followingOf(post("sewing"), room, slot + minutes * MINUTE).length;

  it("have no time any more, since it counts from when the post goes out", () => {
    expect(after(-1)).toBe(2);
    // The server looks within seconds.
    expect(after(0)).toBe(2);
    // They still come after the main post, and not at once.
    for (const minutes of [5, 60, 180]) {
      const later = followingOf(post("sewing"), room, slot + minutes * MINUTE);
      expect(later).toEqual([
        {
          at: null,
          waitsForLink: false,
          channels: ["x", "bluesky", "discord"],
          outBy: null,
        },
      ]);
    }
  });

  it("have none if the post needs another slot", () => {
    const kettle = {
      ...post("kettle"),
      state: { ...post("kettle").state, schedule: state.schedule },
    };
    expect(followingOf(kettle, room, slot - 1)).toHaveLength(2);
    const later = followingOf(kettle, room, slot);
    expect(later.map(({ at, channels }) => [at, channels.length])).toEqual([
      [null, 3],
    ]);
  });
});

describe("a teaser on the next day", () => {
  const { rules } = room;
  const here = roomIn("Europe/Lisbon", [2, "10:00"], [3, "10:00"]);
  const main = "2027-01-12T10:00:09.000Z";
  const next = "2027-01-13T10:00:21.000Z";
  const link = { url: "https://putright.example/next" };
  /** Out on Tuesday at 10:00, with X a day after it. */
  const out = (...more: PostStep[]) =>
    asDoc(
      buildPost(
        {
          id: "next",
          title: "Next",
          author: "mika",
          at: "2026-12-01T09:00:00.000Z",
          slug: "next",
          body: "Text.",
          destinations: [
            goesTo.main("blog"),
            goesTo.teaser("x", 24 * 60, "Read it: {link}"),
          ],
        },
        steps.slot("2027-01-12T10:00:00.000Z", "noor", "2026-12-01T10:00:00Z"),
        steps.submitted("mika", "2026-12-02T09:00:00.000Z"),
        steps.approved("noor", "2026-12-02T10:00:00.000Z", rules),
        steps.started("2027-01-12T10:00:07.000Z", rules, room.moduleOf),
        steps.delivered("blog", "SENT", main, link),
        ...more,
      ),
    );
  const wednesday = (post: PostDoc, now = "2027-01-13T10:03:00.000Z") =>
    told(daysOf([post], here, Date.parse(now), THIS_WEEK), here)[2];

  it("stays at its time once it is sent", () => {
    const before = "2027-01-12T12:00:00.000Z";
    expect(wednesday(out(), before)).toEqual(["10:00 next on x"]);
    const sent = steps.delivered("x", "SENT", next, link);
    expect(wednesday(out(sent))).toEqual(["10:00 next on x"]);
    const away = steps.archived("noor", "2027-01-20T10:00:00.000Z");
    expect(wednesday(out(sent, away))).toEqual(["10:00 next on x"]);
  });

  it("is there while it is sent and if that fails, but not if it was left out", () => {
    const now = (status: "SENDING" | "FAILED" | "UNCLEAR" | "SKIPPED") =>
      wednesday(out(steps.delivered("x", status, next, { error: "No." })));
    expect(now("SENDING")).toEqual(["10:00 next on x"]);
    expect(now("FAILED")).toEqual(["10:00 next on x"]);
    expect(now("UNCLEAR")).toEqual(["10:00 next on x"]);
    expect(now("SKIPPED")).toEqual(["10:00 -"]);
  });

  it("keeps its time when somebody marks it as sent hours later", () => {
    const later = steps.delivered(
      "x",
      "SENT",
      "2027-01-13T17:40:00.000Z",
      link,
    );
    expect(wednesday(out(later), "2027-01-13T18:00:00.000Z")).toEqual([
      "10:00 next on x",
    ]);
  });

  it("says until when it was out if that was much later than planned", () => {
    const outBy = (time: string, of = "SENT" as const) => {
      const sent = out(steps.delivered("x", of, time, link));
      const [, , wednesdays] = daysOf(
        [sent],
        here,
        Date.parse(time),
        THIS_WEEK,
      );
      const [found] = wednesdays.spots.flatMap(({ teasers }) => teasers);
      const [follows] = followingOf(sent, here, Date.parse(time));
      expect(follows.outBy).toBe(found.outBy);
      return found.outBy;
    };
    expect(outBy(next)).toBeNull();
    expect(outBy("2027-01-13T10:04:00.000Z")).toBeNull();
    // Failed, and sent again on the next day.
    const thursday = "2027-01-14T14:00:12.000Z";
    expect(outBy(thursday)).toBe(Date.parse(thursday));
  });

  it("is black before, calm after, and red if it needs somebody", () => {
    const looks = (post: PostDoc) => followingLook(post.state, ["x"], here);
    const as = (status: "SENT" | "SENDING" | "FAILED" | "UNCLEAR") =>
      looks(out(steps.delivered("x", status, next, { error: "No." })));
    const calm = { tone: "out", stage: "out", trouble: null };
    expect(looks(out())).toEqual({
      tone: "ink",
      stage: "coming",
      trouble: null,
    });
    expect(as("SENDING")).toEqual({ ...calm, stage: "sending" });
    expect(as("SENT")).toEqual(calm);
    expect(as("FAILED")).toEqual({ ...calm, trouble: "X failed" });
    expect(as("UNCLEAR")).toEqual({ ...calm, trouble: "Look if it is on X" });
  });
});

describe("when a place gets it, in a few words", () => {
  const slot = Date.parse("2027-01-12T10:00:00.000Z");
  const when = (at: number | null, more: Partial<Following> = {}) =>
    whenOf(
      { at, waitsForLink: false, channels: [], outBy: null, ...more },
      slot,
      room.times,
    );
  const day = 24 * HOUR;

  it("names the day only if it is another one", () => {
    expect(when(slot + 30 * MINUTE)).toBe("10:30");
    expect(when(slot + day)).toBe("Wed 10:00");
    expect(when(slot + 7 * day)).toBe("Tue 19 Jan, 10:00");
  });

  it("says by when it was out, if it went out late", () => {
    const late = { outBy: slot + day + 4 * HOUR };
    expect(when(slot + 30 * MINUTE, late)).toBe("by Wed 14:00");
    const same = { outBy: slot + 4 * HOUR };
    expect(when(slot + 30 * MINUTE, same)).toBe("by 14:00");
  });

  it("promises no time that nobody knows", () => {
    expect(when(null)).toBe("later");
    expect(when(null, { waitsForLink: true })).toBe("after the link");
  });
});

describe("two teasers at the same time", () => {
  it("say it if one has failed, though the other one still waits", () => {
    const { rules } = room;
    const slot = "2027-01-12T10:00:00.000Z";
    const { state } = asDoc(
      buildPost(
        {
          id: "two",
          title: "Two",
          author: "mika",
          at: "2026-12-01T09:00:00.000Z",
          slug: "two",
          body: "Text.",
          destinations: [
            goesTo.main("blog"),
            goesTo.teaser("x", 1440, "Read it: {link}"),
            goesTo.teaser("bluesky", 1440, "Read it: {link}"),
          ],
        },
        steps.slot(slot, "noor", "2026-12-01T10:00:00Z"),
        steps.submitted("mika", "2026-12-02T09:00:00.000Z"),
        steps.approved("noor", "2026-12-02T10:00:00.000Z", rules),
        steps.started(slot, rules, room.moduleOf),
        steps.delivered("blog", "SENT", slot, { url: "https://p.example/two" }),
        steps.delivered("x", "FAILED", "2027-01-13T10:00:01.000Z", {
          error: "No.",
        }),
      ),
    );
    expect(followingLook(state, ["x", "bluesky"], room)).toEqual({
      tone: "held",
      stage: "coming",
      trouble: "X failed",
    });
    expect(followingLook(state, ["bluesky"], room).trouble).toBeNull();
  });
});

describe("teasers on another day", () => {
  const stands = (id: string, channel: string, to = room) =>
    followingLook(post(id).state, [channel], to);

  it("are black only if they go out by themselves", () => {
    expect(stands("sewing", "x")).toMatchObject({ tone: "ink", trouble: null });
    expect(stands("kettle", "x")).toMatchObject({
      tone: "pencil",
      trouble: null,
    });
    expect(stands("tram", "x")).toMatchObject({ tone: "ink", trouble: null });
    expect(stands("tram", "linkedin")).toMatchObject({
      tone: "held",
      trouble: "LinkedIn needs a new sign-in",
    });
  });

  it("are held up with a main post that gets nothing", () => {
    const noBlog = withChannel(room, "blog", { enabled: false });
    expect(stands("sewing", "x", noBlog)).toMatchObject({
      tone: "held",
      trouble: "Held up with the main post",
    });
  });
});

describe("a post whose time has come", () => {
  const { state } = post("sewing");
  const slot = Date.parse(state.schedule!.slotAt);
  const looks = (later: number, of = state, to = room) => {
    const { tone, red, text } = planLook(of, to, slot + later);
    return [tone, red, text];
  };

  it("goes out, is late, or needs another slot", () => {
    expect(looks(-1)).toEqual(["ink", false, "Approved"]);
    expect(looks(0)).toEqual(["ink", false, "Goes out any moment"]);
    expect(looks(5 * MINUTE)).toEqual(["ink", false, "Late, not sent yet"]);
    expect(looks(2 * HOUR + 1)).toEqual(["held", true, "Needs another slot"]);
  });

  it("can't go out if nobody approved it in time", () => {
    const { schedule } = state;
    const kettle = { ...post("kettle").state, schedule };
    expect(looks(-1, kettle)[0]).toBe("pencil");
    expect(looks(0, kettle)).toEqual(["pencil", true, "Needs another slot"]);
  });

  it("is held up by a channel that is off", () => {
    const noBlog = withChannel(room, "blog", { enabled: false });
    expect(looks(0, state, noBlog)).toEqual([
      "held",
      true,
      "Blog is switched off",
    ]);
  });
});

describe("the clocks", () => {
  // In Berlin they go forward on 28 March 2027, and back on 31 October.
  const berlin = roomIn(
    "Europe/Berlin",
    [6, "02:30"],
    [7, "02:30"],
    [1, "02:30"],
  );

  it("move a slot out of the hour that is skipped", () => {
    const days = daysOf([], berlin, NOW, week("2027-03-22"));
    expect(told(days, berlin).slice(5)).toEqual([
      ["02:30 free"],
      ["03:00 free"],
    ]);
    expect(days.map(({ longer }) => longer / HOUR)).toEqual([
      0, 0, 0, 0, 0, 0, -1,
    ]);
  });

  it("give a slot the first of two times, and show a post at the second", () => {
    const second = planned("second", "2027-10-31T01:30:00.000Z");
    const [, , , , , , sunday] = daysOf(
      [second],
      berlin,
      NOW,
      week("2027-10-25"),
    );
    expect(sunday.longer).toBe(HOUR);
    expect(
      sunday.spots.map(({ at, slot, posts: here }) => [
        new Date(at).toISOString(),
        slot?.id ?? null,
        here.length,
      ]),
    ).toEqual([
      ["2027-10-31T00:30:00.000Z", "7-02:30", 0],
      ["2027-10-31T01:30:00.000Z", null, 1],
    ]);
  });

  it("may be half an hour or fifteen minutes off", () => {
    const kolkata = roomIn("Asia/Kolkata", [1, "00:15"], [7, "23:45"]);
    const days = daysOf([], kolkata, NOW, week("2027-01-18"));
    expect(days[0].spots.map(({ at }) => new Date(at).toISOString())).toEqual([
      "2027-01-17T18:45:00.000Z",
    ]);
    expect(told(days, kolkata)).toEqual([
      ["00:15 free"],
      [],
      [],
      [],
      [],
      [],
      ["23:45 free"],
    ]);
    const nepal = roomIn("Asia/Kathmandu", [1, "00:00"]);
    const [monday] = daysOf([], nepal, NOW, week("2027-01-18"));
    expect(monday.spots[0].at).toBe(monday.start);
  });

  it("put a post on the publication's day, not on the reader's", () => {
    const late = planned("late", "2027-01-13T23:30:00.000Z");
    const inBerlin = daysOf([late], roomIn("Europe/Berlin"), NOW, THIS_WEEK);
    expect(inBerlin.map(({ spots }) => spots.length)).toEqual([
      0, 0, 0, 1, 0, 0, 0,
    ]);
    const inLisbon = daysOf([late], roomIn("Europe/Lisbon"), NOW, THIS_WEEK);
    expect(inLisbon.map(({ spots }) => spots.length)).toEqual([
      0, 0, 1, 0, 0, 0, 0,
    ]);
  });

  it("neither lose nor repeat a slot over two years, whatever the zone", () => {
    const zones = [
      "Europe/Lisbon",
      "America/New_York",
      "Australia/Lord_Howe",
      "Africa/Cairo",
      "Asia/Beirut",
    ];
    for (const zone of zones) {
      const here = roomIn(zone, [1, "00:00"], [5, "00:30"], [7, "23:59"]);
      const from = day("2027-01-04");
      for (let start = from; start < from + 728; start += 7) {
        const days = daysOf([], here, NOW, { from: start, to: start + 7 });
        const count = days.map(({ spots }) => spots.length);
        expect(count, `${zone} ${start}`).toEqual([1, 0, 0, 0, 1, 0, 1]);
      }
    }
  });
});
