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
  isUnanswered,
  withAnswer,
  type PageCopy,
  type RoomAnswer,
} from "../../../../lib/page-copy.js";
import type { Closed } from "./closed.js";
import type { Keeping } from "./kept-copy.js";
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
  /** What a failure means for the person. */
  explain: (error: unknown) => Promise<Closed>;
  /** Asks Renown whether the sign-in still counts, and signs out if not. */
  recheck: () => Promise<void>;
  clock: ServerClock;
  attention: Attention;
  /** For how long something takes: it never jumps, as a device's clock can. */
  now: () => number;
  /** Where the copy stays for the next visit. */
  keeping?: Pick<Keeping, "load" | "save" | "forget">;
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

/** So long something lasts before the page says more than that it is offline. */
const LASTING = 15_000;
/** So often it looks whether a sign-in has ended that isn't taken. */
const RECHECK = 60_000;
/** These don't pass by themselves, but for the first moments after a start. */
const FOR_GOOD = new Set([
  ...["NOT_READY", "NOT_SET_UP", "DRIVE_OPEN", "DRIVE_LINKED"],
  ...["OTHER_MODE", "NOT_PROTECTED", "GRAPHQL_VALIDATION_FAILED"],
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

/** Whether nobody is there to answer. Every other failure is an answer. */
const isAway = (kind: string) =>
  kind === "no-answer" || kind === "not-let-in" || isUnanswered(kind);

/** The server's no, for whoever waits for the copy: it doesn't pass soon. */
const isSettled = ({ kind, count }: Row) =>
  !isAway(kind) && !OUTSIDE.has(kind) && (FOR_GOOD.has(kind) || count >= 3);

/**
 * Whether it is time to tell the person that they can't work here. Whoever is at
 * work already hears that only when they have signed out, or are no member any
 * more: a Switchboard that starts says for a while that it can't be used, and
 * nobody may lose the page to that.
 */
function isOver({ kind, count, since }: Row, now: number, hasCopy: boolean) {
  if (kind === "signed-out") return true;
  // Asked once more: a change of one's role takes a moment.
  if (OUTSIDE.has(kind)) return count >= 2;
  if (hasCopy) return false;
  // The same comes if the Switchboard can't reach Renown.
  if (kind === "not-let-in") return count >= 3 && now - since >= 4000;
  return FOR_GOOD.has(kind) || count >= (kind === "no-answer" ? 2 : 3);
}

/** The device may take so long to find its copy, before the page asks for all. */
const LOADING = 1000;
/** An answer that is older than this isn't what is so now. */
const OLD = 10_000;

/** From when on a copy has all posts. */
const reachOf = ({ from }: PageCopy): number =>
  from === null ? 0 : Date.parse(from);

interface Waiter {
  /** Doesn't wait any more once it is clear that nobody is there. */
  isQuick: boolean;
  go: () => void;
  stop: (error: Error) => void;
}

export function createWatch(options: WatchOptions) {
  const { address, ask, explain, recheck, clock, attention, now, changed } =
    options;
  const { keeping } = options;
  let copy: PageCopy | null = null;
  /**
   * The server's time of the last answer, for as long as there may be news: since
   * the page was opened, somebody came back to it, or the connection was lost.
   */
  let asOf: number | null = null;
  /** The server's time of the last answer in the copy. */
  let heardAt = 0;
  /** It is from an earlier visit, and nothing has been put into it yet. */
  let isKept = false;
  /** Once for each newsroom, it looks what an earlier visit has left. */
  let isOpened = keeping === undefined;
  let isOpening = false;
  let isOnline = true;
  let closed: Closed | null = null;
  /** The person isn't here any more, so nothing is asked. */
  let isGone = false;
  /** Goes up when the person goes. An answer from before counts for nobody. */
  let visit = 0;
  /** For as long as the last question has failed. */
  let row: Row | null = null;
  /** What to do about a failure that lasts, for whoever is at work here. */
  let trouble: string | null = null;
  let checkedAt = -Infinity;
  /** Those who wait for the answer to a question that hasn't left yet. */
  let waiting: Waiter[] = [];
  let isAsking = false;
  /** Somebody wants to know what happens after the question on its way. */
  let isAgain = false;
  let askedAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** How far back somebody wants to look. */
  let from: number | null = null;
  let leave: (() => void) | undefined;

  /** One question and its answer, put into this copy. */
  async function askFor(
    before: PageCopy | null,
    since: number | null,
  ): Promise<PageCopy> {
    const sent = now();
    const isLong = before === null || since !== null;
    const question = {
      since: before?.mark,
      from: since === null ? undefined : new Date(since).toISOString(),
    };
    const answer = await ask(question, isLong ? LIMIT_ALL : LIMIT);
    // Another person has signed in, in another tab: it is their copy.
    if (answer.me.id !== address) throw new SignedOut("Somebody else is here");
    clock.hear(answer.time, now() - sent);
    return withAnswer(before, answer);
  }

  /** With all that this copy has now, also after a restart. */
  async function nextCopy(): Promise<PageCopy> {
    const before = copy;
    const isEarlier = isKept;
    let next = await askFor(before, from);
    // What somebody had loaded at an earlier visit they load again if they want.
    if (!before || isEarlier) return next;
    // A Switchboard that has started anew gives everything, but for older posts
    // at most so many at once. What is on the page stays until all are here.
    const had = reachOf(before);
    while (reachOf(next) > had) {
      const last = reachOf(next);
      next = await askFor(next, had);
      if (reachOf(next) === last) break;
    }
    return next;
  }

  function put(next: PageCopy) {
    copy = steadied(copy, next);
    if (from !== null && reachOf(copy) <= from) from = null;
    isOnline = true;
    asOf = null;
    isKept = false;
    closed = null;
    row = null;
    trouble = null;
    heardAt = clock.now();
    keeping?.save({ copy, time: heardAt, offset: clock.offset() });
  }

  /** From now on there may be news, if the last answer is as old as that. */
  function doubt(age = 0) {
    if (!copy || asOf !== null || clock.now() - heardAt < age) return;
    asOf = heardAt;
    changed();
  }

  /** Shows what an earlier visit has left, until the server answers. */
  async function open() {
    isOpened = true;
    isOpening = true;
    const loaded = keeping?.load().then((kept) => {
      // An answer that came first counts for more.
      if (!kept || copy || closed || isGone) return;
      copy = kept.copy;
      isKept = true;
      asOf = heardAt = kept.time;
      clock.begin(kept.offset);
      changed();
    });
    await Promise.race([loaded, new Promise((go) => setTimeout(go, LOADING))]);
    isOpening = false;
    plan(0);
  }

  /** Why nothing works, for somebody at work, once it lasts. */
  async function tell(error: unknown, { kind, since }: Row) {
    if (now() - since < LASTING || kind === "no-answer") return;
    if (kind === "not-let-in" && now() - checkedAt >= RECHECK) {
      checkedAt = now();
      await recheck();
    }
    const why = await explain(error);
    trouble =
      why.status === "failed"
        ? why.message
        : why.status === "not-ready"
          ? "Masthead isn’t ready here yet. It tries again by itself."
          : "Your sign-in can’t be checked right now. Masthead tries again by itself.";
  }

  function refuseAll(error: unknown) {
    const all = waiting;
    waiting = [];
    for (const { stop } of all) stop(error as Error);
  }

  async function failed(error: unknown) {
    const kind = kindOf(error);
    row =
      row?.kind === kind
        ? { ...row, count: row.count + 1 }
        : { kind, since: now(), count: 1 };
    if (!OUTSIDE.has(kind)) isOnline = !isAway(kind);
    if (!isOnline) {
      doubt();
      for (const { stop } of waiting.filter(({ isQuick }) => isQuick)) {
        stop(error as Error);
      }
      waiting = waiting.filter(({ isQuick }) => !isQuick);
    }
    if (!isOver(row, now(), copy !== null)) {
      if (copy) await tell(error, row);
      if (isSettled(row)) refuseAll(error);
      return;
    }
    isGone = kind === "signed-out";
    const why = await explain(error);
    // Somebody types in the form for a new publication: only an answer ends it.
    if (!(closed?.status === "no-publication" && why.isLost)) closed = why;
    copy = null;
    asOf = null;
    from = null;
    trouble = null;
    // They have signed out, or aren't a member any more.
    if (kind === "signed-out" || OUTSIDE.has(kind)) void keeping?.forget();
    refuseAll(error);
  }

  async function question() {
    clearTimeout(timer);
    timer = undefined;
    isAsking = true;
    const mine = waiting;
    waiting = [];
    askedAt = now();
    // The computer has slept, or the timers have.
    if (!attention.isHidden()) doubt(OLD);
    const [its, had, began] = [visit, copy, clock.now()];
    try {
      const next = await nextCopy();
      if (visit === its) {
        // It has slept in between, so the answer is from before.
        if (had && clock.now() - began > LIMIT_ALL + LIMIT) {
          throw new NoAnswer("The answer is too old");
        }
        put(next);
        for (const { go } of mine) go();
      }
    } catch (error) {
      if (visit === its) {
        waiting = [...mine, ...waiting];
        await failed(error);
      }
    }
    isAsking = false;
    if (visit !== its) {
      const gone = new SignedOut("Signed out");
      for (const { stop } of mine) stop(gone);
    }
    plan(isAgain && !row ? 0 : undefined);
    isAgain = false;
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
    if (isAsking || isOpening || isGone || !isWanted()) return;
    const wait = Math.min(pause(), inside);
    clearTimeout(timer);
    timer = setTimeout(
      () => void question(),
      Math.max(0, askedAt + wait - now()),
    );
  }

  return {
    copy: () => copy,
    /** Whether the server has answered, so that the copy is no older one. */
    isConfirmed: () => copy !== null && asOf === null,
    asOf: () => asOf,
    /** The computer may have slept: an old answer doesn't count any more. */
    doubtOld: () => doubt(OLD),
    isOnline: () => isOnline,
    closed: () => closed,
    trouble: () => trouble,

    /**
     * Ends once the copy has whatever the server has answered until now. A
     * question that is on its way already doesn't count. With `isQuick` it fails
     * as soon as nobody answers, and otherwise it waits for them until then.
     */
    fresh: (until: number, { isQuick = false } = {}) =>
      new Promise<void>((resolve, reject) => {
        if (closed) return reject(new NoAnswer("Nobody can work here"));
        const end = setTimeout(() => {
          waiting = waiting.filter((one) => one !== waiter);
          reject(new NoAnswer("The copy didn't come in time"));
        }, until - now());
        const waiter: Waiter = {
          isQuick,
          go: () => (clearTimeout(end), resolve()),
          stop: (error) => (clearTimeout(end), reject(error)),
        };
        waiting.push(waiter);
        plan(row ? 1000 : 0);
      }),

    /** Has posts from this time on, too. */
    async older(time: number, until: number) {
      while (copy && reachOf(copy) > time) {
        const before = copy.from;
        from = Math.min(from ?? Infinity, time);
        await this.fresh(until);
        if (copy.from === before) throw new NoAnswer("There is no more");
      }
    },

    /** Somebody has got no answer to something else. */
    lost() {
      if (!isOnline || copy === null) return;
      isOnline = false;
      doubt();
      row ??= { kind: "no-answer", since: now(), count: 1 };
      plan(1000);
      changed();
    },

    /** Asks soon, since somebody wants to know, or something has happened. */
    wake() {
      isAgain ||= isAsking;
      plan(row ? 500 : 0);
    },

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
          () => {
            doubt(OLD);
            this.wake();
          },
          () => this.lost(),
        );
        if (!isOpened) return void open();
        doubt(OLD);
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
      visit++;
      copy = null;
      asOf = null;
      closed = { status: "signed-out" };
      const all = waiting;
      waiting = [];
      for (const { stop } of all) stop(new SignedOut("Signed out"));
    },
  };
}
