import { describe, expect, it } from "vitest";
import { buildPost, goesTo, steps } from "../dev/build-post.js";
import { SAMPLE_NOW, sampleNewsroom } from "../dev/sample.js";
import { layLine, rulerOf } from "./line.js";
import { asDoc } from "./memory-posts.js";
import { roomOf } from "./room.js";
import { runSheet, sendingNow } from "./runsheet.js";
import { HOUR, MINUTE, timesIn } from "./time.js";

const ready = sampleNewsroom().snapshot();
const room = roomOf(ready);
const sheet = (posts = ready.posts, now = SAMPLE_NOW) =>
  runSheet(posts, room, now);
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
    expect(sure.map(({ post }) => post.id)).toEqual(["sewing", "tram"]);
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
            goesTo.teaser("x", 15, "{link}"),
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

  it("knows what is being sent at this moment", () => {
    const start = Date.parse(at("07:00"));
    const post = teased(steps.delivered("substack", "SENDING", at("07:00")));
    expect(sendingNow([post], start + 2000)?.id).toBe("teased");
    // Lost, not sending: a server that died left it like that.
    expect(sendingNow([post], start + 10 * MINUTE)).toBeUndefined();
    expect(sendingNow(ready.posts, SAMPLE_NOW)).toBeUndefined();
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
