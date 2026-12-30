import { describe, expect, it } from "vitest";
import {
  capital,
  countdown,
  delayText,
  joined,
  span,
  timesIn,
} from "./time.js";

const lisbon = timesIn("Europe/Lisbon");
const at = (iso: string) => Date.parse(iso);
/** Tuesday 12 January 2027, 09:18:47 in Lisbon. */
const NOW = at("2027-01-12T09:18:47Z");

describe("times in the publication's zone", () => {
  it("shows its clock, not the device's", () => {
    const noon = at("2027-07-01T12:00:00Z");
    expect(lisbon.clock(noon)).toBe("13:00");
    expect(timesIn("Asia/Kolkata").clock(noon)).toBe("17:30");
    expect(timesIn("America/New_York").clock(noon)).toBe("08:00");
  });

  it("names the days around now", () => {
    expect(lisbon.dayName(NOW, NOW)).toBe("today");
    expect(lisbon.dayName(at("2027-01-13T00:00:00Z"), NOW)).toBe("tomorrow");
    expect(lisbon.dayName(at("2027-01-11T23:59:00Z"), NOW)).toBe("yesterday");
    expect(lisbon.dayName(at("2027-01-14T10:00:00Z"), NOW)).toBe("Thu 14 Jan");
    expect(lisbon.shortDay(at("2027-01-17T10:00:00Z"))).toBe("Sun 17");
  });

  it("names the year of a day in another one", () => {
    expect(lisbon.dayName(at("2028-01-14T10:00:00Z"), NOW)).toBe(
      "Fri 14 Jan 2028",
    );
    const eve = at("2026-12-31T22:00:00Z");
    expect(lisbon.dayName(eve, NOW)).toBe("Thu 31 Dec 2026");
    // Tomorrow is near enough, and by the year of the zone.
    expect(lisbon.dayName(at("2027-01-01T09:00:00Z"), eve)).toBe("tomorrow");
    const later = at("2027-01-03T09:00:00Z");
    expect(lisbon.clockAfter(later, eve)).toBe("on Sun 3 Jan 2027 at 09:00");
    expect(
      timesIn("Asia/Kolkata").dayName(eve, at("2027-02-01T00:00:00Z")),
    ).toBe("Fri 1 Jan");
  });

  it("takes the zone's midnight for what counts as today", () => {
    const late = at("2027-01-12T23:30:00Z");
    expect(lisbon.dayName(late, NOW)).toBe("today");
    expect(timesIn("Europe/Berlin").dayName(late, NOW)).toBe("tomorrow");
  });

  it("puts day and time together, alone and inside a sentence", () => {
    const thursday = at("2027-01-14T10:00:00Z");
    expect(lisbon.when(thursday, NOW)).toBe("Thu 14 Jan, 10:00");
    expect(lisbon.whenAt(thursday, NOW)).toBe("on Thu 14 Jan at 10:00");
    expect(lisbon.whenAt(NOW, NOW)).toBe("today at 09:18");
  });

  it("starts each day at midnight, also when the clocks change", () => {
    const berlin = timesIn("Europe/Berlin");
    const days = berlin.midnights(
      at("2027-03-27T12:00:00Z"),
      at("2027-03-30T12:00:00Z"),
    );
    expect(days.map((day) => new Date(day).toISOString())).toEqual([
      "2027-03-27T23:00:00.000Z",
      "2027-03-28T22:00:00.000Z",
      "2027-03-29T22:00:00.000Z",
    ]);
    expect(berlin.day(days[1]) - berlin.day(days[0])).toBe(1);
  });

  it("finds the full hours of zones that are half an hour off", () => {
    const hours = timesIn("Asia/Kolkata").hours(
      at("2027-01-12T09:18:00Z"),
      at("2027-01-12T11:00:00Z"),
    );
    expect(hours.map((hour) => new Date(hour).toISOString())).toEqual([
      "2027-01-12T09:30:00.000Z",
      "2027-01-12T10:30:00.000Z",
    ]);
  });

  it("falls back to UTC for a zone that this browser doesn't know", () => {
    expect(timesIn("Mars/Olympus").clock(NOW)).toBe("09:18");
    expect(timesIn(null).clock(NOW)).toBe("09:18");
  });
});

describe("lengths of time", () => {
  const MINUTE = 60_000;

  it("counts down in seconds, and shows hours only if there are any", () => {
    expect(countdown(41 * MINUTE + 13_000)).toBe("41:13");
    expect(countdown(6 * 60 * MINUTE + 5 * MINUTE + 9_000)).toBe("6:05:09");
    expect(countdown(47 * 60 * MINUTE)).toBe("47:00:00");
    expect(countdown(400)).toBe("00:01");
    expect(countdown(0)).toBe("00:00");
    expect(countdown(-5000)).toBe("00:00");
  });

  it("counts in days as long as seconds don't matter", () => {
    expect(countdown(48 * 60 * MINUTE)).toBe("2d");
    expect(countdown(7 * 24 * 60 * MINUTE - 1000)).toBe("6d 23h");
    expect(countdown(100 * 24 * 60 * MINUTE - 1000)).toBe("99d 23h");
    expect(countdown(120.5 * 24 * 60 * MINUTE)).toBe("120d");
  });

  it("says roughly how long something takes or took", () => {
    expect(span(20_000)).toBe("1 min");
    expect(span(-27 * MINUTE)).toBe("27 min");
    expect(span(60 * MINUTE)).toBe("1 h");
    expect(span(68 * MINUTE)).toBe("1 h 8 min");
    expect(span(15 * 60 * MINUTE + 5 * MINUTE)).toBe("15 h");
    expect(span(26 * 60 * MINUTE)).toBe("1 day");
    expect(span(3 * 24 * 60 * MINUTE)).toBe("3 days");
  });

  it("names delays", () => {
    expect([0, 15, 60, 90, 1440, 2880].map(delayText)).toEqual([
      "at once",
      "15 min",
      "1 h",
      "1 h 30 min",
      "1 day",
      "2 days",
    ]);
  });
});

describe("words", () => {
  it("joins a list as one says it", () => {
    expect(joined([])).toBe("");
    expect(joined(["X"])).toBe("X");
    expect(joined(["X", "Bluesky"])).toBe("X and Bluesky");
    expect(joined(["X", "Bluesky", "DEV"])).toBe("X, Bluesky and DEV");
  });

  it("starts a sentence", () => {
    expect(capital("today, 10:00")).toBe("Today, 10:00");
    expect(capital("")).toBe("");
  });
});

describe("a moment that somebody types", () => {
  const lisbon = timesIn("Europe/Lisbon");
  it("is the one that the clocks there show", () => {
    expect(new Date(lisbon.moment("2027-07-01", "12:00")!).toISOString()).toBe(
      "2027-07-01T11:00:00.000Z",
    );
    expect(lisbon.moment("", "12:00")).toBeNull();
    expect(lisbon.moment("2027-07-01", "")).toBeNull();
    expect(lisbon.date(Date.parse("2027-07-01T23:30:00Z"))).toBe("2027-07-02");
  });

  it("is the next one where the clocks skip it, and the first where they repeat", () => {
    expect(lisbon.clock(lisbon.moment("2027-03-28", "01:30")!)).toBe("02:00");
    expect(new Date(lisbon.moment("2027-10-31", "01:30")!).toISOString()).toBe(
      "2027-10-31T00:30:00.000Z",
    );
  });
});

describe("the hour that comes twice", () => {
  const names = (zone: string, ...times: string[]) =>
    times.map((time) => timesIn(zone).clockName(at(time)));

  it("has two names, so nobody mixes them up", () => {
    expect(
      names(
        "Europe/Berlin",
        "2027-10-31T00:30:00Z",
        "2027-10-31T01:30:00Z",
        "2027-10-31T02:30:00Z",
        "2027-10-30T00:30:00Z",
      ),
    ).toEqual(["02:30 (summer time)", "02:30", "03:30", "02:30"]);
    expect(
      names("America/New_York", "2027-11-07T05:30:00Z", "2027-11-07T06:30:00Z"),
    ).toEqual(["01:30 (summer time)", "01:30"]);
  });

  it("may be half an hour", () => {
    expect(
      names(
        "Australia/Lord_Howe",
        "2027-04-03T14:45:00Z",
        "2027-04-03T15:15:00Z",
      ),
    ).toEqual(["01:45 (summer time)", "01:45"]);
  });

  it("goes by UTC where it has nothing to do with summer", () => {
    // Morocco set its clocks back for Ramadan. A past year: its later ones changed.
    expect(
      names(
        "Africa/Casablanca",
        "2025-02-23T01:30:00Z",
        "2025-02-23T02:30:00Z",
      ),
    ).toEqual(["02:30 (UTC+1)", "02:30 (UTC)"]);
  });

  it("is named in sentences, too", () => {
    const first = at("2027-10-31T00:30:00Z");
    expect(timesIn("Europe/Berlin").whenAt(first, NOW)).toBe(
      "on Sun 31 Oct at 02:30 (summer time)",
    );
    expect(timesIn("Europe/Berlin").isTwice(first)).toBe(true);
    expect(timesIn("Europe/Berlin").isTwice(NOW)).toBe(false);
  });
});
