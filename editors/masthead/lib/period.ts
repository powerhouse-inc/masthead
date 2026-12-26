/** What the calendar shows: a week or a month, as the address names it. */
import { hrefOf, type Place } from "./place.js";
import {
  addMonths,
  dayIn,
  dayOfMonth,
  dayText,
  monthOf,
  monthStart,
  weekStart,
  yearOf,
  type Day,
  type Weekday,
} from "./weeks.js";

export interface Period {
  kind: "week" | "month";
  /** The first day of the week or of the month. */
  start: Day;
  /** The days on the page, in whole weeks: from `from` up to but not at `to`. */
  from: Day;
  to: Day;
  /** What its weeks start on. */
  first: Weekday;
}

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function periodOf(kind: Period["kind"], day: Day, first: Weekday): Period {
  if (kind === "week") {
    const start = weekStart(day, first);
    return { kind, start, from: start, to: start + 7, first };
  }
  const start = monthStart(day);
  const last = addMonths(start, 1) - 1;
  const from = weekStart(start, first);
  return { kind, start, from, to: weekStart(last, first) + 7, first };
}

/** `#/calendar`, `#/calendar/week/2027-01-11` or `#/calendar/month/2027-01`. */
export function periodIn(
  { id, detail }: Pick<Place, "id" | "detail">,
  today: Day,
  first: Weekday,
): Period {
  const kind = id === "month" ? "month" : "week";
  const text = detail ?? "";
  const day = dayIn(kind === "month" ? `${text}-01` : text);
  return periodOf(kind, day ?? today, first);
}

export const isPresent = ({ kind, start, first }: Period, today: Day) =>
  periodOf(kind, today, first).start === start;

/**
 * The present week or month has no date in its address. Left open over night,
 * the page goes along, and a bookmark always opens today.
 */
export function hrefOfPeriod(period: Period, today: Day): string {
  const { kind, start } = period;
  if (isPresent(period, today)) {
    return hrefOf("calendar", kind === "month" ? kind : null);
  }
  const date = dayText(start);
  return hrefOf("calendar", kind, kind === "month" ? date.slice(0, 7) : date);
}

type Change = { by: number } | { day: Day } | { kind: Period["kind"] };

/** The period so many pages on, the one that shows a day, or the other kind. */
export function periodWith(
  period: Period,
  change: Change,
  today?: Day,
): Period {
  const { kind, start, from, to, first } = period;
  if ("by" in change) {
    const day =
      kind === "week" ? start + 7 * change.by : addMonths(start, change.by);
    return periodOf(kind, day, first);
  }
  if ("day" in change) {
    const isShown = change.day >= from && change.day < to;
    return isShown ? period : periodOf(kind, change.day, first);
  }
  if (change.kind === kind) return period;
  if (today !== undefined && isPresent(period, today)) {
    return periodOf(change.kind, today, first);
  }
  // A week belongs to the month that has most of it.
  return periodOf(change.kind, kind === "week" ? start + 3 : start, first);
}

/**
 * `11 to 17 January`, with the year where it isn't this one. A short one has
 * `Dec` for December where there are two months in it.
 */
export function periodName(
  { kind, start }: Period,
  today: Day,
  isShort = false,
): string {
  const end = start + 6;
  const isInTwo = kind === "week" && monthOf(start) !== monthOf(end);
  const nameOf = (day: Day) =>
    MONTHS[monthOf(day)].slice(0, isShort && isInTwo ? 3 : undefined);
  const month = nameOf(start);
  if (kind === "month") return `${month} ${yearOf(start)}`;
  const endsIn = nameOf(end);
  const isPlain =
    yearOf(start) === yearOf(today) && yearOf(end) === yearOf(today);
  const year = isPlain ? "" : ` ${yearOf(end)}`;
  const from =
    monthOf(start) === monthOf(end)
      ? String(dayOfMonth(start))
      : yearOf(start) === yearOf(end)
        ? `${dayOfMonth(start)} ${month}`
        : `${dayOfMonth(start)} ${month} ${yearOf(start)}`;
  return `${from} to ${dayOfMonth(end)} ${endsIn}${year}`;
}
