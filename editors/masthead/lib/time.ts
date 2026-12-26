/**
 * Times as the publication's clock shows them, wherever its people are, and the
 * words for them. Moments are milliseconds since 1970.
 */
import { tzOffset } from "@date-fns/tz";
import { instantOf, slotTimes } from "../../../lib/slots.js";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const MIDNIGHTS = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  id: String(weekday),
  weekday,
  time: "00:00",
}));

const two = (value: number) => String(value).padStart(2, "0");

export type Times = ReturnType<typeof timesIn>;

export function timesIn(timezone: string | null | undefined) {
  const zone =
    timezone && !Number.isNaN(tzOffset(timezone, new Date(0)))
      ? timezone
      : "UTC";
  const offset = (at: number) => tzOffset(zone, new Date(at)) * MINUTE;
  /** The local time, to be read with the UTC functions of `Date`. */
  const local = (at: number) => new Date(at + offset(at));

  /** The number of the day, for counting days between two moments. */
  const day = (at: number) => Math.floor((at + offset(at)) / DAY);
  const clock = (at: number) => {
    const time = local(at);
    return `${two(time.getUTCHours())}:${two(time.getUTCMinutes())}`;
  };
  const weekday = (at: number) => WEEKDAYS[local(at).getUTCDay()];
  const dayOfMonth = (at: number) => local(at).getUTCDate();
  const shortDay = (at: number) => `${weekday(at)} ${dayOfMonth(at)}`;

  const year = (at: number) => local(at).getUTCFullYear();
  /** `Sat 16 Jan`, with its year if that isn't the one of `from`. */
  const date = (at: number, from: number) => {
    const month = MONTHS[local(at).getUTCMonth()];
    const other = year(at) === year(from) ? "" : ` ${year(at)}`;
    return `${shortDay(at)} ${month}${other}`;
  };

  function dayName(at: number, now: number): string {
    const away = day(at) - day(now);
    if (away === 0) return "today";
    if (away === 1) return "tomorrow";
    if (away === -1) return "yesterday";
    return date(at, now);
  }

  return {
    /** The city of the zone, such as `Lisbon`. */
    city: zone.slice(zone.lastIndexOf("/") + 1).replaceAll("_", " "),
    day,
    clock,
    weekday,
    dayOfMonth,
    shortDay,
    dayName,
    when: (at: number, now: number) => `${dayName(at, now)}, ${clock(at)}`,
    /** `at 10:30`, or `on Sat 16 Jan at 10:30` if that isn't the day of `from`. */
    clockAfter: (at: number, from: number) =>
      day(at) === day(from)
        ? `at ${clock(at)}`
        : `on ${date(at, from)} at ${clock(at)}`,
    /** For the middle of a sentence. */
    whenAt(at: number, now: number) {
      const near = Math.abs(day(at) - day(now)) <= 1;
      return `${near ? "" : "on "}${dayName(at, now)} at ${clock(at)}`;
    },
    /**
     * The moment at which the clocks there show this date and time, as fields
     * for them write it. Null if one of them isn't filled in.
     */
    moment(date: string, time: string): number | null {
      const wall = Date.parse(`${date}T${time}:00Z`);
      return Number.isNaN(wall) ? null : instantOf(zone, wall);
    },
    /** The date of a moment there, as a field for dates takes it. */
    date: (at: number) => local(at).toISOString().slice(0, 10),
    /** The start of every day from `from` up to but not at `to`. */
    midnights: (from: number, to: number) =>
      slotTimes(MIDNIGHTS, zone, new Date(from), new Date(to)).map(({ at }) =>
        at.getTime(),
      ),
    /** Every full hour from `from` up to but not at `to`. */
    hours(from: number, to: number) {
      const ahead = offset(from);
      const found: number[] = [];
      let at = Math.ceil((from + ahead) / HOUR) * HOUR - ahead;
      for (; at < to; at += HOUR) found.push(at);
      return found;
    },
  };
}

/**
 * `41:13`, `6:05:09` from an hour on, `6d 23h` from two days on, and `120d` from
 * a hundred. Shows 00:00 only when it is over.
 */
export function countdown(left: number): string {
  if (left >= 2 * DAY) {
    const count = Math.floor(left / DAY);
    const hours = Math.floor((left % DAY) / HOUR);
    return hours > 0 && count < 100 ? `${count}d ${hours}h` : `${count}d`;
  }
  const seconds = Math.max(0, Math.ceil(left / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  const rest = `${two(minutes)}:${two(seconds % 60)}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

const days = (count: number) => (count === 1 ? "1 day" : `${count} days`);

/** Roughly how long, before or after. */
export function span(length: number): string {
  const minutes = Math.max(1, Math.round(Math.abs(length) / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return days(Math.round(hours / 24));
  const isLong = hours >= 10 || minutes % 60 === 0;
  return isLong ? `${hours} h` : `${hours} h ${minutes % 60} min`;
}

export function delayText(minutes: number): string {
  if (minutes === 0) return "at once";
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 1440 === 0) return days(minutes / 1440);
  const hours = `${Math.floor(minutes / 60)} h`;
  return minutes % 60 === 0 ? hours : `${hours} ${minutes % 60} min`;
}

/** `X, Bluesky and DEV`. */
export function joined(items: readonly string[]): string {
  if (items.length < 2) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

export const capital = (text: string) =>
  text.slice(0, 1).toUpperCase() + text.slice(1);
