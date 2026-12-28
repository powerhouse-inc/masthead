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
import { isAsRead } from "../../lib/as-read.js";
import type { PostDoc } from "../../lib/newsroom.js";
import { useRoom } from "../../lib/use-newsroom.js";
import { isCalm } from "../../lib/use-place.js";
import {
  whatIsNew,
  type NewPart,
  type WhatIsNew,
} from "../../lib/what-is-new.js";
import { LOOK_EVERY, scrollToBoxes, Sight } from "../../ui/in-sight.js";
import { useSlowToEnd } from "../../ui/use-seen.js";
import { spotOf, wayTo } from "./on-screen.js";
import {
  heardOf,
  isRead,
  nextToRead,
  ReadMarks,
  stopsOf,
  unitsOf,
  type Stop,
  type ToRead,
  type Unit,
} from "./reading.js";

export interface Reading {
  /** What all of this is about: nothing else has been measured. */
  post: PostDoc;
  /** The screen has something else by now, which will be measured in a moment. */
  isBehind: boolean;
  news: WhatIsNew;
  stops: readonly Stop[];
  marks: ReadMarks;
  openId: string | null;
  /** Whether this person is asked to approve it. */
  isReviewer: boolean;
  /**
   * Shows the part, from its first line that hasn't been on the screen, and
   * puts the keyboard there. Enter leads on from there.
   */
  go: (part: NewPart) => void;
  /** To what is still to be read, or back to the verdict. */
  goOn: () => void;
  /** What was shown last, for those who can't see it. */
  heard: string;
  /** Whose changes this is about: see `foreign` of the draft. */
  foreign: number;
  /** To the next new words, or to those before. */
  step: (by: 1 | -1) => void;
}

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
  typed,
  foreign,
  openId,
  isReviewer,
  onOpen,
}: {
  page: RefObject<HTMLElement | null>;
  /** As it is on the screen, once the typing pauses. */
  post: PostDoc;
  /** As it is on the screen now. */
  typed: PostDoc;
  /** How often others had changed it by then. */
  foreign: number;
  openId: string | null;
  isReviewer: boolean;
  /** Opens the tab, or the review for what no tab shows. */
  onOpen: (part: NewPart) => void;
}): Reading {
  const room = useRoom();
  const news = useMemo(() => whatIsNew(post, room), [post, room]);
  const stops = useMemo(() => stopsOf(news.parts), [news]);
  const marks = marksFor(room.me.id, post.id);
  const [sight] = useState(() => new Sight<string>());
  const [heard, setHeard] = useState("");
  useWatch({ page, news, marks, sight, isWatching: isReviewer });

  /** Where the last step has led. */
  const last = useRef<Stop | null>(null);
  const latest = useRef({ onOpen, openId, stops });
  useEffect(() => {
    latest.current = { onOpen, openId, stops };
  });

  const show = useCallback(
    (stop: Stop, takesFocus: boolean) => {
      last.current = stop;
      latest.current.onOpen(stop.part);
      let left = PATIENCE;
      const look = () => {
        if (!page.current) return;
        const spot = wayTo(page.current, stop.part, stop.units[0]);
        if (!spot) return void (left-- > 0 && requestAnimationFrame(look));
        const shown = lead(page.current, stop, sight);
        // It scrolls by itself. A field would bring up the keyboard of a phone.
        if (takesFocus) spot.frame.focus({ preventScroll: true });
        setHeard(heardOf(stop.part, shown));
      };
      requestAnimationFrame(look);
    },
    [page, sight],
  );
  const go = useCallback(
    (part: NewPart) => {
      const units = unitsOf(part);
      const unread = units.filter(({ key }) => !marks.has(key));
      show({ part, units: unread.length > 0 ? unread : units }, true);
    },
    [marks, show],
  );
  const goOn = useCallback(() => {
    const next = nextToRead(news.parts, marks, openId);
    if (next) return go(next.part);
    // To the sentence beside the button, so that no press too many approves it.
    const all = page.current?.querySelectorAll<HTMLElement>("[data-verdict]");
    const { clientHeight } = document.documentElement;
    const isInView = (one: HTMLElement) => {
      const { top, bottom, height } = one.getBoundingClientRect();
      return height > 0 && top >= 0 && bottom <= clientHeight;
    };
    [...(all ?? [])].find(isInView)?.focus({ preventScroll: true });
  }, [news, marks, openId, go, page]);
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
      show(all.at(((next % all.length) + all.length) % all.length)!, false);
    },
    [show],
  );
  const isBehind = useMemo(
    () => isReviewer && !isAsRead(post, typed),
    [isReviewer, post, typed],
  );
  return useMemo(
    () => ({
      ...{ post, isBehind, news, stops, marks, openId, isReviewer, foreign },
      ...{ heard, go, goOn, step },
    }),
    [
      post,
      isBehind,
      news,
      stops,
      marks,
      openId,
      isReviewer,
      foreign,
      heard,
      go,
      goOn,
      step,
    ],
  );
}

const root = (page: HTMLElement) => page.ownerDocument.documentElement;

/**
 * Goes to the first of it that hasn't been seen, and lets it light up for a
 * moment. Ends in what is on the screen then.
 */
function lead(
  page: HTMLElement,
  { part, units }: Stop,
  sight: Sight<string>,
): readonly Unit[] {
  const spots = units.flatMap((unit) => {
    const spot = wayTo(page, part, unit);
    return spot ? { ...spot, unit } : [];
  });
  const boxes = spots.flatMap(({ unit, boxes: all }) =>
    sight.unseen(unit.key, all),
  );
  const [{ element, frame }] = spots;
  scrollToBoxes(element, boxes, isCalm() ? "auto" : "smooth");
  const color = getComputedStyle(frame).getPropertyValue("--mh-wash-strong");
  for (const spot of spots) {
    spot.element.animate(
      [{ backgroundColor: color }, { backgroundColor: "transparent" }],
      { duration: 1600, easing: "ease-in" },
    );
  }
  // No more than that can be in sight along with the first of it.
  const end = (boxes.at(0)?.top ?? 0) + root(page).clientHeight;
  return spots
    .filter(({ boxes: all }) => (all.at(0)?.top ?? 0) <= end)
    .map(({ unit }) => unit);
}

/** Looks a few times a second at what of the new things can be seen. */
function useWatch({
  page,
  news,
  marks,
  sight,
  isWatching,
}: {
  page: RefObject<HTMLElement | null>;
  news: WhatIsNew;
  marks: ReadMarks;
  sight: Sight<string>;
  isWatching: boolean;
}) {
  useEffect(() => {
    if (!isWatching) return;
    const look = () => {
      const root = page.current;
      if (!root || root.ownerDocument.hidden) return;
      const now = performance.now();
      const done: string[] = [];
      for (const part of news.parts) {
        for (const unit of unitsOf(part)) {
          if (marks.has(unit.key)) continue;
          const spot = spotOf(root, part, unit);
          if (spot && sight.look(unit.key, spot.frame, spot.boxes, now)) {
            done.push(unit.key);
          }
        }
      }
      marks.add(done);
    };
    const timer = setInterval(look, LOOK_EVERY);
    return () => clearInterval(timer);
  }, [page, news, marks, sight, isWatching]);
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

/**
 * As `useNext`, but the last one stays a moment longer: whoever presses one
 * button to go from place to place doesn't approve with a press too many.
 */
export function useToRead(reading: Reading): ToRead | null {
  const next = useNext(reading);
  const [last, setLast] = useState(next);
  if (next !== null && next !== last) setLast(next);
  const isOn = useSlowToEnd(next !== null);
  return isOn ? (next ?? last) : null;
}

/** Whether all of the part has been on the screen. */
export function useIsRead(part: NewPart, { marks, isReviewer }: Reading) {
  useCount(marks);
  return isReviewer && isRead(part, marks);
}
