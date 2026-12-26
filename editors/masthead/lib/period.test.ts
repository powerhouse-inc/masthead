import { describe, expect, it } from "vitest";
import { placeIn } from "./place.js";
import { hrefOfPeriod, periodIn, periodName, periodWith } from "./period.js";
import { dayIn, dayText } from "./weeks.js";

const day = (text: string) => dayIn(text)!;
/** A Tuesday. */
const TODAY = day("2027-01-12");

const opened = (hash: string, first = 1, today = TODAY) =>
  periodIn(placeIn(hash), today, first);
const span = ({ from, to }: { from: number; to: number }) =>
  `${dayText(from)} ${dayText(to - 1)}`;

describe("what the calendar shows", () => {
  it("is this week at first, from the publication's first day", () => {
    expect(span(opened("#/calendar"))).toBe("2027-01-11 2027-01-17");
    expect(span(opened("#/calendar", 7))).toBe("2027-01-10 2027-01-16");
    expect(span(opened("#/calendar/week/nonsense"))).toBe(
      "2027-01-11 2027-01-17",
    );
  });

  it("is the week around the day in the address", () => {
    const week = opened("#/calendar/week/2026-12-31");
    expect(span(week)).toBe("2026-12-28 2027-01-03");
    expect(hrefOfPeriod(week, TODAY)).toBe("#/calendar/week/2026-12-28");
  });

  it("is a month in whole weeks, as many as it needs", () => {
    expect(span(opened("#/calendar/month"))).toBe("2026-12-28 2027-01-31");
    expect(span(opened("#/calendar/month", 7))).toBe("2026-12-27 2027-02-06");
    // 28 days that start on a Monday.
    expect(span(opened("#/calendar/month/2027-02"))).toBe(
      "2027-02-01 2027-02-28",
    );
    expect(span(opened("#/calendar/month/2027-05"))).toBe(
      "2027-04-26 2027-06-06",
    );
    expect(hrefOfPeriod(opened("#/calendar/month/2027-05"), TODAY)).toBe(
      "#/calendar/month/2027-05",
    );
  });

  it("goes without a date in the address while it is the present one", () => {
    expect(hrefOfPeriod(opened("#/calendar"), TODAY)).toBe("#/calendar");
    expect(hrefOfPeriod(opened("#/calendar/month/2027-01"), TODAY)).toBe(
      "#/calendar/month",
    );
  });

  it("can be turned, and doesn't lose a month on the way", () => {
    const next = periodWith(opened("#/calendar"), { by: 1 });
    expect(span(next)).toBe("2027-01-18 2027-01-24");
    const month = opened("#/calendar/month/2027-01");
    const back = periodWith(month, { by: -1 });
    expect(hrefOfPeriod(back, TODAY)).toBe("#/calendar/month/2026-12");
    expect(hrefOfPeriod(periodWith(back, { by: 14 }), TODAY)).toBe(
      "#/calendar/month/2028-02",
    );
  });

  it("can be moved to a day, and only if the day isn't in it", () => {
    const week = opened("#/calendar");
    expect(periodWith(week, { day: day("2027-01-17") })).toBe(week);
    expect(span(periodWith(week, { day: day("2027-01-18") }))).toBe(
      "2027-01-18 2027-01-24",
    );
    // The 1st of February is on the last row of January, if weeks start on Sunday.
    const month = opened("#/calendar/month", 7);
    expect(periodWith(month, { day: day("2027-02-01") })).toBe(month);
    expect(
      hrefOfPeriod(periodWith(month, { day: day("2027-02-08") }), TODAY),
    ).toBe("#/calendar/month/2027-02");
  });

  it("stays where one is when week and month are switched", () => {
    const month = periodWith(opened("#/calendar"), { kind: "month" }, TODAY);
    expect(hrefOfPeriod(month, TODAY)).toBe("#/calendar/month");
    // This month opens this week, another one its first.
    expect(span(periodWith(month, { kind: "week" }, TODAY))).toBe(
      "2027-01-11 2027-01-17",
    );
    const may = opened("#/calendar/month/2027-05");
    expect(span(periodWith(may, { kind: "week" }, TODAY))).toBe(
      "2027-04-26 2027-05-02",
    );
    // Most of this week is in December.
    const turn = opened("#/calendar/week/2026-12-28");
    expect(
      hrefOfPeriod(periodWith(turn, { kind: "month" }, TODAY), TODAY),
    ).toBe("#/calendar/month/2026-12");
  });
});

describe("its name", () => {
  const name = (hash: string) => periodName(opened(hash), TODAY);
  it("has as little as it needs", () => {
    expect(name("#/calendar")).toBe("11 to 17 January");
    expect(name("#/calendar/week/2027-02-22")).toBe("22 to 28 February");
    expect(name("#/calendar/week/2027-03-29")).toBe("29 March to 4 April");
    expect(name("#/calendar/week/2028-01-10")).toBe("10 to 16 January 2028");
    expect(name("#/calendar/week/2026-12-28")).toBe(
      "28 December 2026 to 3 January 2027",
    );
    expect(name("#/calendar/month")).toBe("January 2027");
  });

  it("is shorter on a phone, where it would take too many lines", () => {
    const short = (hash: string) => periodName(opened(hash), TODAY, true);
    expect(short("#/calendar/week/2026-12-28")).toBe(
      "28 Dec 2026 to 3 Jan 2027",
    );
    expect(short("#/calendar")).toBe("11 to 17 January");
    expect(short("#/calendar/month")).toBe("January 2027");
  });
});
