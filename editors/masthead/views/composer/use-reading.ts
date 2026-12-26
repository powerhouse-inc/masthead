/**
 * Leads a reviewer through everything that is new, tab by tab, and remembers
 * what has been on the screen. Nobody can approve what wasn't.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import type { PostDoc } from "../../lib/newsroom.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { isCalm } from "../../lib/use-place.js";
import {
  whatIsNew,
  type NewPart,
  type WhatIsNew,
} from "../../lib/what-is-new.js";
import { isInSight, spotOf } from "./on-screen.js";
import {
  isRead,
  nextToRead,
  ReadMarks,
  stopsOf,
  unitsOf,
  type Stop,
  type ToRead,
} from "./reading.js";

export interface Reading {
  news: WhatIsNew;
  stops: readonly Stop[];
  marks: ReadMarks;
  openId: string | null;
  /** Whether this person is asked to approve it. */
  isReviewer: boolean;
  /** Shows the part, from its first line that hasn't been on the screen. */
  go: (part: NewPart) => void;
  /** To the next new words, or to those before. */
  step: (by: 1 | -1) => void;
}

/** So long something has to stand still on the screen before it counts. */
const DWELL = 250;
const LOOK_EVERY = 120;
/** Frames to wait for another tab. */
const PATIENCE = 60;

/** What each person has read of each post since the app was opened. */
const allMarks = new Map<string, ReadMarks>();
function marksFor(personId: string, postId: string) {
  const key = `${personId} ${postId}`;
  const marks = allMarks.get(key) ?? new ReadMarks();
  allMarks.set(key, marks);
  return marks;
}

export function useReading({
  page,
  post,
  openId,
  isReviewer,
  onOpen,
}: {
  page: RefObject<HTMLElement | null>;
  /** As it is on the screen, once the typing pauses. */
  post: PostDoc;
  openId: string | null;
  isReviewer: boolean;
  /** Opens the tab, or the review for what no tab shows. */
  onOpen: (part: NewPart) => void;
}): Reading {
  const room = useRoom();
  const news = useMemo(() => whatIsNew(post, room), [post, room]);
  const stops = useMemo(() => stopsOf(news.parts), [news]);
  const marks = marksFor(room.me.id, post.id);
  useWatch({ page, news, marks, isWatching: isReviewer });

  /** Where the last step has led. */
  const last = useRef<Stop | null>(null);
  const latest = useRef({ onOpen, openId, stops });
  useEffect(() => {
    latest.current = { onOpen, openId, stops };
  });

  const show = useCallback(
    (stop: Stop) => {
      last.current = stop;
      latest.current.onOpen(stop.part);
      let left = PATIENCE;
      const look = () => {
        if (!page.current) return;
        const spot = spotOf(page.current, stop.part, stop.units[0]);
        if (spot) return lead(page.current, stop);
        if (left-- > 0) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    },
    [page],
  );
  const go = useCallback(
    (part: NewPart) => {
      const units = unitsOf(part);
      const unread = units.filter(({ key }) => !marks.has(key));
      show({ part, units: unread.length > 0 ? unread : units });
    },
    [marks, show],
  );
  const step = useCallback(
    (by: 1 | -1) => {
      const { stops: all, openId: open } = latest.current;
      if (all.length === 0) return;
      const same = (one: Stop) =>
        one.part.key === last.current?.part.key &&
        one.units[0].key === last.current.units[0].key;
      const here = all.findIndex(
        ({ part }) => part.channelId === open || part.channelId === null,
      );
      const at = all.findIndex(same);
      const next = at >= 0 ? at + by : by > 0 ? Math.max(0, here) : here - 1;
      show(all.at(((next % all.length) + all.length) % all.length)!);
    },
    [show],
  );
  return useMemo(
    () => ({ news, stops, marks, openId, isReviewer, go, step }),
    [news, stops, marks, openId, isReviewer, go, step],
  );
}

/** Goes there, and lets it light up for a moment. */
function lead(page: HTMLElement, { part, units }: Stop) {
  const spots = units.flatMap((unit) => spotOf(page, part, unit) ?? []);
  const [first] = spots;
  const last = spots.at(-1) ?? first;
  const height =
    last.element.getBoundingClientRect().bottom -
    first.element.getBoundingClientRect().top;
  const room = page.ownerDocument.documentElement.clientHeight;
  first.element.scrollIntoView({
    // What doesn't fit is read from its start.
    block: height > room * 0.5 ? "start" : "center",
    behavior: isCalm() ? "auto" : "smooth",
  });
  const color = getComputedStyle(first.frame).getPropertyValue(
    "--mh-wash-strong",
  );
  for (const { element } of spots) {
    element.animate(
      [{ backgroundColor: color }, { backgroundColor: "transparent" }],
      { duration: 1600, easing: "ease-in" },
    );
  }
}

/** Looks a few times a second at what of the new things can be seen. */
function useWatch({
  page,
  news,
  marks,
  isWatching,
}: {
  page: RefObject<HTMLElement | null>;
  news: WhatIsNew;
  marks: ReadMarks;
  isWatching: boolean;
}) {
  useEffect(() => {
    if (!isWatching) return;
    /** Since when each box of a line has been in sight, or true if long enough. */
    const seen = new Map<string, (number | true | null)[]>();
    const look = () => {
      const root = page.current;
      if (!root || root.ownerDocument.hidden) return;
      const now = performance.now();
      const done: string[] = [];
      for (const part of news.parts) {
        for (const unit of unitsOf(part)) {
          if (marks.has(unit.key)) continue;
          const spot = spotOf(root, part, unit);
          if (!spot) continue;
          const before = seen.get(unit.key) ?? [];
          // After a change of the width, the lines break elsewhere.
          const isSame = before.length === spot.boxes.length;
          const boxes = spot.boxes.map((box, index) => {
            const since = isSame ? before[index] : null;
            if (since === true) return true;
            if (!isInSight(spot, box)) return null;
            return since !== null && now - since >= DWELL
              ? true
              : (since ?? now);
          });
          if (boxes.every((box) => box === true)) done.push(unit.key);
          else seen.set(unit.key, boxes);
        }
      }
      marks.add(done);
    };
    const timer = setInterval(look, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [page, news, marks, isWatching]);
}

const useCount = (marks: ReadMarks) =>
  useSyncExternalStore(marks.subscribe, () => marks.count);

/** What this person has to see before they can approve it, or null. */
export function useNext({
  news,
  marks,
  openId,
  isReviewer,
}: Reading): ToRead | null {
  const count = useCount(marks);
  return useMemo(
    () => (isReviewer ? nextToRead(news.parts, marks, openId) : null),
    // `marks` stays the same object, and its count tells what it holds.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [news, marks, openId, isReviewer, count],
  );
}

/** So long after the last of it, a press can approve. */
const CALM = 1000;

/**
 * As `useNext`, but the last one stays a moment longer: whoever presses one
 * button to go from place to place doesn't approve with a press too many.
 */
export function useToRead(reading: Reading): ToRead | null {
  const next = useNext(reading);
  const [held, hold] = useState(next);
  if (next !== null && next !== held) hold(next);
  useEffect(() => {
    if (next !== null) return;
    const timer = setTimeout(() => hold(null), CALM);
    return () => clearTimeout(timer);
  }, [next]);
  return next ?? held;
}

/** Whether all of the part has been on the screen. */
export function useIsRead(part: NewPart, { marks, isReviewer }: Reading) {
  useCount(marks);
  return isReviewer && isRead(part, marks);
}
