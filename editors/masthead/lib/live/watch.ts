/**
 * Keeps the page's copy of the publication up to date: asks one question after
 * the other, every few seconds, and knows whether the server is there.
 *
 * It tells what passes from what is wrong for good. As long as something can
 * pass, the copy stays, and only `isOnline` changes: people have half-written
 * texts on the page. It asks again after a pause, which grows. Once somebody
 * can't work here, the copy goes, and `closed` says why. It goes on asking, now
 * and then, so that the page opens by itself when that is over.
 */
import {
  withAnswer,
  type PageCopy,
  type RoomAnswer,
} from "../../../../lib/page-copy.js";
import type { Closed } from "./closed.js";
import { NoAnswer, NotLetIn, Refused, SignedOut } from "./errors.js";
import type { ServerClock } from "./server-clock.js";
import { steadied } from "./steady.js";

export interface Question {
  since?: string;
  from?: string;
}

/** Whether somebody looks at the page. */
export interface Attention {
  isHidden: () => boolean;
  /** Calls `onBack` when they are back, or the connection is. */
  subscribe: (onBack: () => void, onOffline: () => void) => () => void;
}

export interface WatchOptions {
  address: string;
  ask: (question: Question, limit: number) => Promise<RoomAnswer>;
  /** What the end of all work here means for the person. */
  explain: (error: unknown) => Promise<Closed>;
  clock: ServerClock;
  attention: Attention;
  now: () => number;
  /** Something may have changed. */
  changed: () => void;
}

export type Watch = ReturnType<typeof createWatch>;

/** How long it waits after an answer, and in a page that nobody looks at. */
const PAUSE = 3000;
const PAUSE_HIDDEN = 30_000;
/** After one failure, two, and so on. */
const PAUSES = [1000, 2000, 4000, 8000, 15_000];
/** While somebody waits for it. */
const PAUSE_WAITED = 2000;
/** While nobody can work here. */
const PAUSE_CLOSED = 15_000;

const LIMIT = 20_000;
/** For everything at once, which can be a lot. */
const LIMIT_ALL = 30_000;

/** So long something has to last that may be over in a moment. */
const LASTING = 60_000;
/** These don't pass by themselves, but for the first moments after a start. */
const FOR_GOOD = new Set([
  ...["NOT_READY", "NOT_SET_UP", "DRIVE_OPEN", "DRIVE_LINKED"],
  ...["NOT_PROTECTED", "GRAPHQL_VALIDATION_FAILED"],
]);
const OUTSIDE = new Set(["FORBIDDEN", "NOT_A_MEMBER"]);

/** Failures of one kind, one after the other. */
interface Row {
  kind: string;
  since: number;
  count: number;
}

const kindOf = (error: unknown): string => {
  if (error instanceof SignedOut) return "signed-out";
  if (error instanceof NotLetIn) return "not-let-in";
  return error instanceof Refused ? error.code : "no-answer";
};

/** Whether nothing works as long as this lasts. */
const isAway = (kind: string) =>
  kind === "no-answer" || kind === "not-let-in" || FOR_GOOD.has(kind);

/** Whether it is time to tell the person that they can't work here. */
function isOver({ kind, count, since }: Row, now: number, hasCopy: boolean) {
  const lasts = now - since;
  if (kind === "signed-out") return true;
  // Asked once more: a change of one's role takes a moment.
  if (OUTSIDE.has(kind)) return count >= 2;
  if (kind === "not-let-in") {
    // The same comes if the Switchboard can't reach Renown.
    return count >= 3 && lasts >= (hasCopy ? LASTING : 4000);
  }
  if (FOR_GOOD.has(kind)) return !hasCopy || lasts >= LASTING;
  if (hasCopy) return false;
  return count >= (kind === "no-answer" ? 2 : 3);
}

interface Waiter {
  go: () => void;
  stop: (error: unknown) => void;
}

export function createWatch(options: WatchOptions) {
  const { address, ask, explain, clock, attention, now, changed } = options;
  let copy: PageCopy | null = null;
  let isOnline = true;
  let closed: Closed | null = null;
  /** The person isn't here any more, so nothing is asked. */
  let isGone = false;
  /** For as long as the last question has failed. */
  let row: Row | null = null;
  /** Those who wait for the answer to a question that hasn't left yet. */
  let waiting: Waiter[] = [];
  let isAsking = false;
  let askedAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** How far back somebody wants to look. */
  let from: number | null = null;
  let leave: (() => void) | undefined;

  function put(answer: RoomAnswer, sent: number) {
    // Another person has signed in, in another tab: it is their copy.
    if (answer.me.id !== address) throw new SignedOut("Somebody else is here");
    clock.hear(answer.time, sent);
    copy = steadied(copy, withAnswer(copy, answer));
    if (from !== null && reaches(from)) from = null;
    isOnline = true;
    closed = null;
    row = null;
  }
  const reaches = (time: number) =>
    copy !== null && (copy.from === null || Date.parse(copy.from) <= time);

  async function failed(error: unknown) {
    const kind = kindOf(error);
    row =
      row?.kind === kind
        ? { ...row, count: row.count + 1 }
        : { kind, since: now(), count: 1 };
    // Anything else can go wrong once, although the server is there.
    if (!OUTSIDE.has(kind) && (isAway(kind) || row.count > 1)) {
      isOnline = false;
    }
    if (!isOver(row, now(), copy !== null)) return;
    isGone = kind === "signed-out";
    closed = await explain(error);
    copy = null;
    from = null;
    const all = waiting;
    waiting = [];
    for (const { stop } of all) stop(error);
  }

  async function question() {
    clearTimeout(timer);
    timer = undefined;
    isAsking = true;
    const mine = waiting;
    waiting = [];
    const sent = now();
    askedAt = sent;
    const isLong = copy === null || from !== null;
    try {
      put(
        await ask(
          {
            since: copy?.mark,
            from: from === null ? undefined : new Date(from).toISOString(),
          },
          isLong ? LIMIT_ALL : LIMIT,
        ),
        sent,
      );
      for (const { go } of mine) go();
    } catch (error) {
      waiting = [...mine, ...waiting];
      await failed(error);
    }
    isAsking = false;
    plan();
    changed();
  }

  const isWanted = () => leave !== undefined || waiting.length > 0;

  function pause(): number {
    if (row) {
      if (closed) return attention.isHidden() ? PAUSE_HIDDEN : PAUSE_CLOSED;
      const most = waiting.length > 0 ? PAUSE_WAITED : Infinity;
      const usual = PAUSES[Math.min(row.count, PAUSES.length) - 1];
      // Not all pages at once, when a Switchboard is back.
      return Math.min(usual, most) * (0.8 + Math.random() * 0.4);
    }
    if (waiting.length > 0) return 0;
    return attention.isHidden() ? PAUSE_HIDDEN : PAUSE;
  }

  /** Asks after the pause, or `inside` of that time, counted from the last. */
  function plan(inside = Infinity) {
    if (isAsking || isGone || !isWanted()) return;
    const wait = Math.min(pause(), inside);
    clearTimeout(timer);
    timer = setTimeout(
      () => void question(),
      Math.max(0, askedAt + wait - now()),
    );
  }

  return {
    copy: () => copy,
    isOnline: () => isOnline,
    closed: () => closed,

    /**
     * Ends once the copy has whatever the server has answered until now. A
     * question that is on its way already doesn't count.
     */
    fresh: (until: number) =>
      new Promise<void>((resolve, reject) => {
        if (closed) return reject(new NoAnswer("Nobody can work here"));
        const end = setTimeout(() => {
          waiting = waiting.filter((one) => one !== waiter);
          reject(new NoAnswer("The copy didn't come in time"));
        }, until - now());
        const waiter: Waiter = {
          go: () => (clearTimeout(end), resolve()),
          stop: (error) => (clearTimeout(end), reject(error as Error)),
        };
        waiting.push(waiter);
        plan(row ? 1000 : 0);
      }),

    /** Has posts from this time on, too. */
    async older(time: number, until: number) {
      while (!reaches(time)) {
        const before = copy?.from;
        from = Math.min(from ?? Infinity, time);
        await this.fresh(until);
        if (copy?.from === before) throw new NoAnswer("There is no more");
      }
    },

    /** Somebody has got no answer to something else. */
    lost() {
      if (!isOnline || copy === null) return;
      isOnline = false;
      row ??= { kind: "no-answer", since: now(), count: 1 };
      plan(1000);
      changed();
    },

    /** Asks soon, since somebody wants to know, or something has happened. */
    wake: () => plan(row ? 500 : 0),

    /** Asks for as long as somebody looks at the page. */
    look(isOn: boolean) {
      if (isOn === (leave !== undefined)) return;
      if (isOn && isGone) {
        // Whether the person is here again, the first question finds out.
        isGone = false;
        closed = null;
      }
      if (isOn) {
        leave = attention.subscribe(
          () => this.wake(),
          () => this.lost(),
        );
        return plan(0);
      }
      leave?.();
      leave = undefined;
      if (!isWanted()) clearTimeout(timer);
    },

    /** The person is gone, and nothing of theirs stays here. */
    forget() {
      clearTimeout(timer);
      isGone = true;
      copy = null;
      closed = { status: "signed-out" };
      const all = waiting;
      waiting = [];
      for (const { stop } of all) stop(new SignedOut("Signed out"));
    },
  };
}
