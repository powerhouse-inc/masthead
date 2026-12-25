import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { SAMPLE_NOW } from "../dev/sample.js";
import { roomFor, withChannel } from "../dev/testing.js";
import { layLine, rulerOf } from "./line.js";
import { asDoc } from "./memory-posts.js";
import { comingUp, liveNow, runSheet, upcoming } from "./runsheet.js";
import { HOUR, MINUTE, timesIn } from "./time.js";

const { room, posts: samples, post: sample } = roomFor("noor");
const sheet = (posts = samples, now = SAMPLE_NOW, from = room) =>
  comingUp(runSheet(posts, from), now);
const clock = (at: number) => room.times.clock(at);
const at = (time: string) => `2027-01-12T${time}:00.000Z`;

describe("the run sheet", () => {
  it("lists what is planned, the next one first", () => {
    expect(sheet().map(({ post }) => post.id)).toEqual([
      "sewing",
      "battery",
      "kettle",
      "tram",
      "cafe",
      "zip",
      "radio",
      "tractor",
      "piano",
      "letter42",
    ]);
  });

  it("is sure only of what is approved", () => {
    const sure = sheet().filter((item) => item.isSure);
    // The tram is approved, but LinkedIn needs a sign-in for its teaser.
    expect(sure.map(({ post }) => post.id)).toEqual(["sewing"]);
    const tram = sheet().find(({ post }) => post.id === "tram");
    expect(tram).toMatchObject({ isApproved: true, stuck: ["linkedin"] });
    const signedIn = withChannel(room, "linkedin", {
      connectionState: "CONNECTED",
    });
    const again = sheet(samples, SAMPLE_NOW, signedIn);
    expect(again.find(({ post }) => post.id === "tram")?.isSure).toBe(true);
  });

  it("holds the teasers that follow, at their times", () => {
    const [sewing] = sheet();
    expect(sewing.later.map(clock)).toEqual(["10:30", "12:00"]);
  });

  it("knows no time for teasers that wait for a link from a person", () => {
    const zip = sheet().find(({ post }) => post.id === "zip");
    expect(zip?.later).toEqual([]);
  });

  it("leaves out what is out, archived, missed or without a slot", () => {
    const shown = new Set(sheet().map(({ post }) => post.id));
    for (const id of ["letter41", "glue", "hinge", "holiday", "solder", "bulb"])
      expect(shown.has(id)).toBe(false);
  });

  const teased = (...more: Parameters<typeof buildPost>[1][]) =>
    asDoc(
      buildPost(
        {
          id: "teased",
          title: "Teased",
          author: "mika",
          at: at("06:00"),
          body: "Words.",
          destinations: [
            goesTo.main("substack"),
            goesTo.teaser("x", 15, "Read {link}"),
            goesTo.teaser("bluesky", 15, "Look: {link}"),
            goesTo.teaser("discord", 120, "And: {link}"),
          ],
        },
        steps.submitted("mika", at("06:01")),
        steps.approved("noor", at("06:02"), room.rules),
        steps.slot(at("07:00"), "noor", at("06:03")),
        steps.started(at("07:00"), room.rules, room.moduleOf),
        ...more,
      ),
    );
  const linked = steps.delivered("substack", "SENT", at("09:10"), {
    url: "https://letters.putright.example/p/teased",
  });

  it("puts teasers on the line once the main post is out", () => {
    const now = Date.parse(at("09:12"));
    expect(sheet([teased()], now)).toEqual([]);
    const items = sheet([teased(linked)], now);
    expect(
      items.map((item) => [clock(item.at), item.channels, item.isSure]),
    ).toEqual([
      ["09:25", ["x", "bluesky"], true],
      ["11:10", ["discord"], true],
    ]);
    expect(new Set(items.map(({ key }) => key)).size).toBe(2);
  });

  it("drops a teaser that is out or skipped", () => {
    const now = Date.parse(at("09:30"));
    const post = teased(
      linked,
      steps.delivered("x", "SENT", at("09:25"), { url: "https://x.example/1" }),
      steps.delivered("bluesky", "SKIPPED", at("09:25")),
    );
    expect(sheet([post], now).map(({ channels }) => channels)).toEqual([
      ["discord"],
    ]);
  });

  it("isn't sure of a teaser whose channel can't get it", () => {
    const now = Date.parse(at("09:12"));
    const off = withChannel(room, "bluesky", { enabled: false });
    const [first, second] = sheet([teased(linked)], now, off);
    expect(first).toMatchObject({ isSure: false, stuck: ["bluesky"] });
    expect(second).toMatchObject({ isSure: true, stuck: [] });
  });

  it("knows when each place gets its text, as far as anybody can", () => {
    expect(upcoming(teased(linked), room)).toEqual([
      { channelId: "x", at: Date.parse(at("09:25")) },
      { channelId: "bluesky", at: Date.parse(at("09:25")) },
      { channelId: "discord", at: Date.parse(at("11:10")) },
    ]);
    expect(upcoming(teased(), room)).toEqual([
      { channelId: "substack", at: Date.parse(at("07:00")) },
      { channelId: "x", at: null },
      { channelId: "bluesky", at: null },
      { channelId: "discord", at: null },
    ]);
    expect(upcoming(sample("tram"), room)).toEqual([
      { channelId: "blog", at: Date.parse("2027-01-14T10:00:00Z") },
      { channelId: "x", at: Date.parse("2027-01-14T10:30:00Z") },
      { channelId: "linkedin", at: Date.parse("2027-01-14T11:00:00Z") },
    ]);
    expect(upcoming(sample("bulb"), room)).toEqual([]);
    expect(upcoming(sample("hinge"), room)).toEqual([]);
  });

  describe("at the moment itself", () => {
    const live = (posts: typeof samples, now: number, from = room) => {
      const found = liveNow(runSheet(posts, from), posts, now);
      return found && `${found.post.id} ${found.state}`;
    };
    const SLOT = Date.parse(at("10:00"));
    const withoutX = withChannel(room, "x", {
      connectionState: "DISCONNECTED",
    });
    /** To X alone, at ten. */
    const short = (...more: Parameters<typeof buildPost>[1][]) =>
      asDoc(
        buildPost(
          {
            id: "short",
            title: "Short",
            author: "mika",
            at: at("06:00"),
            body: "Words.",
            destinations: [goesTo.alone("x")],
          },
          steps.slot(at("10:00"), "noor", at("06:00")),
          steps.submitted("mika", at("06:01")),
          ...more,
        ),
      );
    const approved = (clock: string) =>
      steps.approved("noor", at(clock), room.rules);

    it("keeps an approved post until the server has looked at it", () => {
      expect(live(samples, SLOT - 1000)).toBeNull();
      expect(live(samples, SLOT)).toBe("sewing due");
      expect(live(samples, SLOT + 119_000)).toBe("sewing due");
      expect(live(samples, SLOT + 2 * MINUTE)).toBe("sewing late");
    });

    it("promises nothing for a post whose channel can't get it", () => {
      const post = short(approved("06:02"));
      expect(live([post], SLOT)).toBe("short due");
      expect(live([post], SLOT, withoutX)).toBe("short held");
      expect(live([post], SLOT + HOUR, withoutX)).toBe("short held");
      // Only one of the sewing post's four places is X.
      expect(live(samples, SLOT, withoutX)).toBe("sewing held");
      expect(live([post, ...samples], SLOT)).toBe("short due");
      const noBluesky = withChannel(room, "bluesky", { enabled: false });
      expect(live([...samples, post], SLOT, noBluesky)).toBe("short due");
    });

    it("doesn't keep one that nobody approved: it stays here", () => {
      const four = Date.parse(at("16:00"));
      const others = samples.filter(({ id }) => id !== "sewing");
      expect(live(others, four + 1000)).toBeNull();
    });

    it("doesn't keep one that was approved after its slot", () => {
      expect(live([short(approved("10:00"))], SLOT + 5000)).toBe("short due");
      const late = short(approved("10:01"));
      expect(live([late], SLOT + 2 * MINUTE)).toBeNull();
      expect(runSheet([late], room)).toEqual([]);
    });

    it("keeps teasers that are due, too", () => {
      const now = Date.parse(at("09:25"));
      expect(live([teased(linked)], now)).toBe("teased due");
    });

    it("counts from when a place was sent again or its change approved", () => {
      const again = (...more: Parameters<typeof buildPost>[1][]) =>
        short(
          approved("06:02"),
          steps.started(at("10:00"), room.rules, room.moduleOf),
          ...more,
        );
      const noon = Date.parse(at("12:00"));
      const sent = again(
        steps.delivered("x", "UNCLEAR", at("10:01")),
        steps.delivered("x", "QUEUED", at("12:00")),
      );
      expect(live([sent], noon + 1000)).toBe("short due");
      expect(live([sent], noon + 2 * MINUTE)).toBe("short late");
      const changed = again(
        steps.delivered("x", "FAILED", at("10:01"), { error: "Too long." }),
        steps.changedPlace("mika", at("11:00"), "x", "Word."),
        steps.approvedPlace("noor", at("12:00"), room.rules, "x"),
      );
      expect(live([changed], noon + 1000)).toBe("short due");
      expect(liveNow(runSheet([changed], room), [changed], noon)?.at).toBe(
        noon,
      );
    });

    it("shows what is being sent before what is only due", () => {
      const sending = teased(
        steps.delivered("substack", "SENDING", at("10:00")),
      );
      expect(live([...samples, sending], SLOT + 2000)).toBe("teased sending");
      // Lost, not sending: a server that died left it like that.
      expect(live([sending], SLOT + 10 * MINUTE)).toBeNull();
    });
  });
});

describe("the line", () => {
  const items = sheet();
  const lay = (width: number, now = SAMPLE_NOW, first = 0) =>
    layLine(
      items.map((item) => item.at),
      { width, now, first, between: 206 },
    )!;

  it("shows as many posts as fit, in order and apart", () => {
    for (const width of [300, 700, 976, 1360, 1840]) {
      const { places } = lay(width);
      expect(places.length).toBeGreaterThan(0);
      for (const [index, x] of places.entries()) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(width);
        if (index > 0) {
          expect(x - places[index - 1]).toBeGreaterThanOrEqual(206 - 0.01);
        }
      }
    }
    expect(lay(1360).places).toHaveLength(6);
    expect(lay(300).places).toHaveLength(1);
  });

  it("puts a time where the post with that time is", () => {
    const line = lay(1360);
    for (const [index, x] of line.places.entries()) {
      expect(line.at(items[index].at)).toBeCloseTo(x, 3);
    }
    expect(line.at(SAMPLE_NOW)).toBe(0);
    const middle = (items[1].at + items[2].at) / 2;
    expect(line.at(middle)).toBeGreaterThan(line.places[1]);
    expect(line.at(middle)).toBeLessThan(line.places[2]);
  });

  it("brings the next post closer as time passes, up to now", () => {
    const xs = [41, 30, 20, 10, 5, 1, 0].map(
      (left) => lay(1360, items[0].at - left * MINUTE).places[0],
    );
    expect(xs.every((x, index) => index === 0 || x < xs[index - 1])).toBe(true);
    expect(xs.at(-1)).toBe(0);
  });

  it("keeps room for the clock where there is one on the line", () => {
    expect(lay(1360, items[0].at - 1000, 138).places[0]).toBe(138);
  });

  it("is nothing without a post", () => {
    expect(
      layLine([], { width: 900, now: SAMPLE_NOW, first: 0, between: 200 }),
    ).toBeNull();
  });
});

describe("the ruler", () => {
  const times = timesIn("Europe/Lisbon");
  const stops = sheet().map((item) => item.at);
  const ruler = (width: number) => {
    const line = layLine(stops, {
      width,
      now: SAMPLE_NOW,
      first: 0,
      between: 206,
    })!;
    return rulerOf(line, times, SAMPLE_NOW);
  };

  it("names hours today and days after that", () => {
    const labels = ruler(1360).flatMap(({ label }) => label ?? []);
    expect(labels).toContain("11:00");
    expect(labels).toContain("Thu 14");
    expect(labels).not.toContain("Tue 12");
  });

  it("leaves out names that would touch each other or a post's stem", () => {
    for (const width of [700, 976, 1360]) {
      const named = ruler(width).filter(({ label }) => label !== null);
      for (const [index, tick] of named.entries()) {
        if (index > 0) {
          expect(tick.x - named[index - 1].x).toBeGreaterThanOrEqual(48);
        }
        expect(tick.x).toBeLessThanOrEqual(width - 48);
      }
    }
  });

  it("ends, however far away the last post is", () => {
    const far = [SAMPLE_NOW + HOUR, SAMPLE_NOW + 300 * 24 * HOUR];
    const line = layLine(far, {
      width: 1000,
      now: SAMPLE_NOW,
      first: 0,
      between: 206,
    })!;
    expect(rulerOf(line, times, SAMPLE_NOW).length).toBeLessThan(40);
  });
});
