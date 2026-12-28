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

/** Whether the zone calls it so. Not every change of the clocks is about summer. */
function isSummerTime(timeZone: string, at: number): boolean {
  const format = new Intl.DateTimeFormat("en", {
    timeZone,
    timeZoneName: "long",
  });
  const name = format
    .formatToParts(at)
    .find(({ type }) => type === "timeZoneName")?.value;
  return /summer|daylight/i.test(name ?? "");
}

/** `UTC+1`, `UTC-3:30`, or `UTC`. */
function utcName(offset: number): string {
  if (offset === 0) return "UTC";
  const minutes = Math.abs(offset) / MINUTE;
  const rest = minutes % 60 === 0 ? "" : `:${two(minutes % 60)}`;
  const sign = offset < 0 ? "-" : "+";
  return `UTC${sign}${Math.floor(minutes / 60)}${rest}`;
}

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
  /** The other moment at which the clocks show the same, or null. */
  function twinOf(at: number): number | null {
    const wall = at + offset(at);
    const other = [offset(at - DAY), offset(at + DAY)]
      .map((ahead) => wall - ahead)
      .find((moment) => moment !== at && moment + offset(moment) === wall);
    return other ?? null;
  }
  /**
   * The clock, with more words where it shows the same twice: `02:30 (summer
   * time)` and an hour later `02:30`.
   */
  function clockName(at: number): string {
    const twin = twinOf(at);
    if (twin === null) return clock(at);
    if (isSummerTime(zone, Math.min(at, twin))) {
      return at < twin ? `${clock(at)} (summer time)` : clock(at);
    }
    return `${clock(at)} (${utcName(offset(at))})`;
  }
  const weekday = (at: number) => WEEKDAYS[local(at).getUTCDay()];
  const dayOfMonth = (at: number) => local(at).getUTCDate();
  const shortDay = (at: number) => `${weekday(at)} ${dayOfMonth(at)}`;

  /** `Thu 14 Jan`. */
  const fullDay = (at: number) =>
    `${shortDay(at)} ${MONTHS[local(at).getUTCMonth()]}`;
  const year = (at: number) => local(at).getUTCFullYear();
  /** As `fullDay`, with its year if that isn't the one of `from`. */
  const dateFrom = (at: number, from: number) =>
    `${fullDay(at)}${year(at) === year(from) ? "" : ` ${year(at)}`}`;

  function dayName(at: number, now: number): string {
    const away = day(at) - day(now);
    if (away === 0) return "today";
    if (away === 1) return "tomorrow";
    if (away === -1) return "yesterday";
    return dateFrom(at, now);
  }

  return {
    /** The city of the zone, such as `Lisbon`. */
    city: zone.slice(zone.lastIndexOf("/") + 1).replaceAll("_", " "),
    day,
    clock,
    clockName,
    isTwice: (at: number) => twinOf(at) !== null,
    weekday,
    dayOfMonth,
    shortDay,
    fullDay,
    dayName,
    when: (at: number, now: number) => `${dayName(at, now)}, ${clockName(at)}`,
    /** `at 10:30`, or `on Sat 16 Jan at 10:30` if that isn't the day of `from`. */
    clockAfter: (at: number, from: number) =>
      day(at) === day(from)
        ? `at ${clockName(at)}`
        : `on ${dateFrom(at, from)} at ${clockName(at)}`,
    /** For the middle of a sentence. */
    whenAt(at: number, now: number) {
      const near = Math.abs(day(at) - day(now)) <= 1;
      return `${near ? "" : "on "}${dayName(at, now)} at ${clockName(at)}`;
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

/** The server writes with plain apostrophes, and the app doesn't. */
export const curly = (text: string) => text.replaceAll("'", "’");
