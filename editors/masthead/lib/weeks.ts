/**
 * The arithmetic of the calendar. A day is a number, counted from 1 January
 * 1970 on the publication's calendar, as `Times.day` counts. Days and weeks are
 * added up as such numbers, so no clock change gets in the way. Only `startOf`
 * turns a day into a moment.
 */
import { DAY, HOUR, type Times } from "./time.js";

export type Day = number;
/** 1 is Monday and 7 is Sunday, as in the publication's slots. */
export type Weekday = number;

/** To be read with the UTC functions of `Date`. */
const dateOf = (day: Day) => new Date(day * DAY);
const dayFrom = (year: number, month: number) => Date.UTC(year, month, 1) / DAY;

const modulo = (value: number, by: number) => ((value % by) + by) % by;

/** 1 January 1970 was a Thursday. */
export const weekdayOf = (day: Day): Weekday => modulo(day + 3, 7) + 1;
export const weekStart = (day: Day, first: Weekday): Day =>
  day - modulo(weekdayOf(day) - first, 7);

export const dayOfMonth = (day: Day) => dateOf(day).getUTCDate();
export const monthOf = (day: Day) => dateOf(day).getUTCMonth();
export const yearOf = (day: Day) => dateOf(day).getUTCFullYear();
export const monthStart = (day: Day): Day => dayFrom(yearOf(day), monthOf(day));
/** The first day of the month that is so many months away. */
export const addMonths = (day: Day, count: number): Day =>
  dayFrom(yearOf(day), monthOf(day) + count);

/** `2027-01-11`. */
export const dayText = (day: Day): string =>
  dateOf(day).toISOString().slice(0, 10);

/** Null if there is no such day. */
export function dayIn(text: string): Day | null {
  if (!/^\d{4}-\d\d-\d\d$/.test(text)) return null;
  const day = Date.parse(`${text}T00:00:00Z`) / DAY;
  // Some runtimes make 1 March of 29 February.
  return Number.isNaN(day) || dayText(day) !== text ? null : day;
}

/** The first moment of the day. That is midnight, unless the clocks skip it. */
export function startOf(times: Times, day: Day): number {
  const about = day * DAY;
  // Clocks are up to 14 hours ahead of UTC, and up to 12 behind.
  const found = times.midnights(about - 15 * HOUR, about + 13 * HOUR);
  return found.find((at) => times.day(at) >= day) ?? about;
}

// ── the first day of the week ─────────────────────────────────────────────

/** Where weeks start on Sunday and on Saturday, from Unicode's CLDR 48. */
const SUNDAY =
  "AG AS BD BR BS BT BW BZ CA CO DM DO ET GT GU HK HN ID IL IN IS JM JP KE KH KR LA MH MM MO MT MX MZ NI NP PA PE PH PK PR PT PY SA SG SV TH TT TW UM US VE VI WS YE ZA ZW";
const SATURDAY = "AF BH DJ DZ EG IQ IR JO KW LY OM QA SD SY";
const FIRST = new Map<string, Weekday>([
  ...SUNDAY.split(" ").map((country) => [country, 7] as const),
  ...SATURDAY.split(" ").map((country) => [country, 6] as const),
]);

const AMERICAN = /^(America|US)\/|^Pacific\/Honolulu$/;

/** The country that the language is written for. */
function countryOf(language: string, timezone: string): string | undefined {
  const locale = new Intl.Locale(language);
  if (locale.region !== undefined) return locale.region;
  // English is written everywhere, and "en" alone doesn't mean the USA.
  if (locale.language === "en") {
    return AMERICAN.test(timezone) ? "US" : undefined;
  }
  return locale.maximize().region;
}

/** The day that weeks start on, by the publication's language. */
export function firstWeekday(
  language: string | null | undefined,
  timezone: string | null | undefined,
): Weekday {
  if (!language) return 1;
  try {
    const country = countryOf(language, timezone ?? "UTC");
    return (country !== undefined && FIRST.get(country)) || 1;
  } catch {
    return 1;
  }
}
