import { describe, expect, it } from "vitest";
import { timesIn } from "./time.js";
import {
  addMonths,
  dayIn,
  dayText,
  firstWeekday,
  monthStart,
  startOf,
  weekStart,
  weekdayOf,
} from "./weeks.js";

const day = (text: string) => {
  const found = dayIn(text);
  if (found === null) throw new Error(`${text} is no day.`);
  return found;
};

describe("days as numbers", () => {
  it("know their weekday, 1 for Monday and 7 for Sunday", () => {
    expect(weekdayOf(day("2027-01-11"))).toBe(1);
    expect(weekdayOf(day("2027-01-17"))).toBe(7);
    expect(weekdayOf(day("1969-12-31"))).toBe(3);
  });

  it("are written and read as dates, and nothing else is one", () => {
    expect(dayText(day("2028-02-29"))).toBe("2028-02-29");
    for (const text of ["2027-02-29", "2027-13-01", "27-01-01", "", "x"]) {
      expect(dayIn(text), text).toBeNull();
    }
  });

  it("find the start of their week, whichever day it starts on", () => {
    const tuesday = day("2027-01-12");
    expect(dayText(weekStart(tuesday, 1))).toBe("2027-01-11");
    expect(dayText(weekStart(tuesday, 7))).toBe("2027-01-10");
    expect(dayText(weekStart(tuesday, 6))).toBe("2027-01-09");
    expect(dayText(weekStart(day("2027-01-10"), 7))).toBe("2027-01-10");
    expect(dayText(weekStart(day("2027-01-10"), 1))).toBe("2027-01-04");
  });

  it("count in months, also over the end of a year", () => {
    const start = monthStart(day("2027-01-31"));
    expect(dayText(start)).toBe("2027-01-01");
    expect(dayText(addMonths(start, 1))).toBe("2027-02-01");
    expect(dayText(addMonths(start, -1))).toBe("2026-12-01");
    expect(dayText(addMonths(start, 14))).toBe("2028-03-01");
  });
});

describe("the start of a day", () => {
  const at = (zone: string, text: string) =>
    new Date(startOf(timesIn(zone), day(text))).toISOString();

  it("is midnight on the publication's clock", () => {
    expect(at("Europe/Lisbon", "2027-01-12")).toBe("2027-01-12T00:00:00.000Z");
    expect(at("Asia/Kolkata", "2027-01-12")).toBe("2027-01-11T18:30:00.000Z");
    expect(at("Pacific/Kiritimati", "2027-01-12")).toBe(
      "2027-01-11T10:00:00.000Z",
    );
    expect(at("Pacific/Pago_Pago", "2027-01-12")).toBe(
      "2027-01-12T11:00:00.000Z",
    );
  });

  it("follows summer time", () => {
    expect(at("Europe/Berlin", "2027-03-28")).toBe("2027-03-27T23:00:00.000Z");
    expect(at("Europe/Berlin", "2027-03-29")).toBe("2027-03-28T22:00:00.000Z");
  });

  it("is the first moment there is where the clocks skip midnight", () => {
    // Cairo goes from 23:59 to 01:00 on the last Friday of April.
    const cairo = timesIn("Africa/Cairo");
    const start = startOf(cairo, day("2027-04-30"));
    expect(cairo.day(start)).toBe(day("2027-04-30"));
    expect(cairo.clock(start)).toBe("01:00");
    expect(cairo.day(start - 1)).toBe(day("2027-04-29"));
  });

  it("belongs to that day in every zone, all through two years", () => {
    const zones = [
      "America/St_Johns",
      "Australia/Lord_Howe",
      "America/Asuncion",
      "Asia/Beirut",
      "Pacific/Chatham",
      "Africa/Casablanca",
    ];
    for (const zone of zones) {
      const times = timesIn(zone);
      for (let one = day("2026-12-30"); one < day("2028-12-31"); one++) {
        const start = startOf(times, one);
        expect(times.day(start), `${zone} ${dayText(one)}`).toBe(one);
        expect(times.day(start - 1), `${zone} ${dayText(one)}`).toBe(one - 1);
      }
    }
  });
});

describe("the first day of the week", () => {
  it("is what the language's country starts with", () => {
    expect(firstWeekday("en-US", "Europe/Lisbon")).toBe(7);
    expect(firstWeekday("en-GB", "America/New_York")).toBe(1);
    expect(firstWeekday("de", "Europe/Berlin")).toBe(1);
    expect(firstWeekday("fr-CA", "America/Toronto")).toBe(7);
    expect(firstWeekday("ja", "Asia/Tokyo")).toBe(7);
    expect(firstWeekday("pt", "America/Sao_Paulo")).toBe(7);
    expect(firstWeekday("ar", "Africa/Cairo")).toBe(6);
  });

  it("is Monday for English without a country, but not in America", () => {
    expect(firstWeekday("en", "Europe/Lisbon")).toBe(1);
    expect(firstWeekday("en", "Asia/Kolkata")).toBe(1);
    expect(firstWeekday("en", "America/New_York")).toBe(7);
    expect(firstWeekday("en", "Pacific/Honolulu")).toBe(7);
  });

  it("is Monday if nobody knows the language", () => {
    expect(firstWeekday(null, "UTC")).toBe(1);
    expect(firstWeekday("not a language", "UTC")).toBe(1);
  });
});
