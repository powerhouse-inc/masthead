/**
 * Where things are on the run sheet's line. Time runs from now, at the left
 * edge, to the right and gets denser with distance. So a post picks up speed as
 * its slot comes closer, and next week still fits on the screen.
 */
import { DAY, HOUR, type Times } from "./time.js";

/** How much denser. 1 would be an even scale. */
const DENSITY = 0.36;
/** Room for the edge of the last post. */
const BLEED = 20;
/** The least that is kept free at the left edge when counting what fits. */
const LEAD = 124;

export interface LineOptions {
  width: number;
  now: number;
  /** The nearest that a post may come to the left edge. */
  first: number;
  /** The least space between two posts. */
  between: number;
}

export interface Line {
  width: number;
  /** One for each post that fits. */
  places: number[];
  /** Where a moment is. True for posts as well as for what is between them. */
  at(moment: number): number;
  /** The last moment that is on the line. */
  end: number;
}

/** Close to `x` while that is small, and nearing `most` without reaching it. */
const softly = (x: number, most: number) =>
  most > 0 ? most * Math.tanh(x / most) : 0;

/** Lays out the moments, given in order. Null if there are none. */
export function layLine(
  moments: readonly number[],
  { width, now, first, between }: LineOptions,
): Line | null {
  const room = (width - Math.max(first, LEAD) + BLEED) / between;
  const shown = moments.slice(0, Math.max(1, Math.floor(room)));
  if (shown.length === 0) return null;
  const reach = Math.max(shown[shown.length - 1] - now, HOUR) * 1.3;
  const scale = (moment: number) =>
    (Math.max(0, moment - now) / reach) ** DENSITY * width;

  // Push apart what is too close, first to the right, then back to the left.
  const places = shown.map(scale);
  for (const [index, x] of places.entries()) {
    const least = index > 0 ? places[index - 1] + between : first;
    places[index] = Math.max(x, least);
  }
  let most = width - between;
  for (let index = places.length - 1; index > 0; index--) {
    places[index] = Math.min(places[index], most);
    most = places[index] - between;
  }
  // The next post never waits at that limit: it comes closer all the time.
  places[0] = Math.max(first, softly(places[0], most));

  // The scale goes through every post, so the ruler between them stays true.
  const anchors: [from: number, to: number][] = [[0, 0]];
  for (const [index, moment] of shown.entries()) {
    const from = scale(moment);
    if (from > anchors[anchors.length - 1][0] + 0.01) {
      anchors.push([from, places[index]]);
    }
  }
  const last = anchors[anchors.length - 1][0];
  anchors.push([Math.max(width, last + 1), width]);

  return {
    width,
    places,
    end: now + reach,
    at(moment) {
      const from = scale(moment);
      const next = anchors.findIndex(([other]) => from <= other);
      if (next === -1) return width;
      if (next === 0) return 0;
      const [x0, y0] = anchors[next - 1];
      const [x1, y1] = anchors[next];
      return y0 + ((from - x0) / (x1 - x0)) * (y1 - y0);
    },
  };
}

export interface Tick {
  at: number;
  x: number;
  /** Null for a mark without a name. */
  label: string | null;
  isDay: boolean;
}

/** Up to here stands "Now, 09:18". */
const NOW_LABEL = 78;
const WIDTHS = { hour: 48, day: 66 };
const MAX_DAYS = 12;

/** Marks for the rest of today's hours, then for days. */
export function rulerOf(line: Line, times: Times, now: number): Tick[] {
  const days = times
    .midnights(now + 1, Math.min(line.end, now + (MAX_DAYS + 1) * DAY))
    .slice(0, MAX_DAYS);
  const tonight = days[0] ?? line.end;
  let taken = NOW_LABEL;

  const tick = (at: number, name: string, isDay: boolean): Tick => {
    const x = line.at(at);
    const width = isDay ? WIDTHS.day : WIDTHS.hour;
    const isHidden =
      x < taken ||
      x > line.width - width ||
      line.places.some((place) => x > place - width && x < place + 10);
    if (!isHidden) taken = x + width;
    return { at, x, label: isHidden ? null : name, isDay };
  };
  return [
    ...times.hours(now, tonight).map((at) => tick(at, times.clock(at), false)),
    ...days.map((at, index) =>
      tick(at, index === 0 ? "Midnight" : times.shortDay(at), true),
    ),
  ];
}
