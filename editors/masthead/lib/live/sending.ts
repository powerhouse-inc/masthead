/**
 * Passes on what a person does to a post: dated by the server's clock, signed by
 * them, and sent until there is an answer. See "Signing and dating" and "If no
 * answer comes" in `docs/page-api.md`.
 */
import type { Action } from "document-model";
import type { Api } from "./api.js";
import { NeverSent, NoAnswer, NotLetIn, Refused, SignedOut } from "./errors.js";
import { SEND } from "./queries.js";
import type { ServerClock } from "./server-clock.js";
import type { Watch } from "./watch.js";

/** What a post is like after a change. */
export interface Change {
  postId: string;
  revision: number;
  madeOn: number;
  contentRevision: number;
  status: string;
}

/** What the person had before them: which of it counts depends on the change. */
export interface Named {
  expectedRevision?: number;
  seenReviews?: number;
  seenPlaces?: readonly {
    channelId: string;
    delayMinutes?: number;
    at?: string;
  }[];
  seenBrief?: string;
}

/** An action as the person means it, before it has its date. */
export interface Step {
  type: string;
  input: object;
}

/**
 * What the server can say before it has looked whether it knows the call. So to
 * a second try, it says nothing of what became of the first.
 */
const BEFORE_LOOKING = new Set([
  ...["NOT_A_MEMBER", "POST_NOT_FOUND", "FORBIDDEN", "BUSY", "FAILED"],
  "INTERNAL_SERVER_ERROR",
]);
/** These can come in the middle of a change of somebody's role. */
const MOMENTARY = new Set(["NOT_A_MEMBER", "POST_NOT_FOUND"]);
const isMomentary = (error: unknown): error is Refused =>
  error instanceof Refused && MOMENTARY.has(error.code);

/** So long an action may take, all in all. */
export const PATIENCE = 60_000;
/** For one try of it. */
const LIMIT = 20_000;
/** Between two tries of what gets a no, though it may be done. */
const PAUSE = 1000;
/** For a service that is away: after one try, two, and so on. */
const PAUSES_SLOW = [1000, 2000, 4000, 8000, 15_000];
/** So far behind the estimate of the server's clock an action is dated. */
const BEHIND = 250;
/** Longer than that nobody waits for a clock that was put back. */
const PUT_BACK = 2000;
const TRIES = 5;

const sleep = (ms: number) =>
  new Promise<void>((go) => {
    setTimeout(go, ms);
  });

export interface Line {
  api: Api;
  watch: Watch;
  clock: ServerClock;
  /** For how long something takes: it never jumps, as a device's clock can. */
  now: () => number;
}

/** Each a millisecond after the one before, the same date in both places. */
const dated = (steps: readonly (Step & { id: string })[], first: number) =>
  steps.map(({ id, type, input }, index): Action => {
    const at = new Date(first + index).toISOString();
    return {
      ...{ id, type, scope: "global", timestampUtcMs: at },
      input: { ...input, at },
    };
  });

/**
 * Makes the same call until there is an answer. Only for a call that counts once
 * however often it comes. Between two tries the page has to have heard from the
 * server, so it never knocks at a door behind which nobody is.
 *
 * Whatever comes, a second try is the very same call. `slow` is the limit of one
 * that waits for a service: without an answer, only that service is away.
 */
export async function untilAnswered<T>(
  { watch, now }: Asked,
  until: number,
  call: (limit: number) => Promise<T>,
  slow?: number,
): Promise<T> {
  /** Whether an earlier try may have been done, and nobody heard of it. */
  let isOpen = false;
  /** Asked once more, before anybody hears that they are out. */
  let isAsked = false;
  let slowTries = 0;
  const pauseSlow = () => {
    const usual = PAUSES_SLOW[Math.min(slowTries++, PAUSES_SLOW.length - 1)];
    return sleep(Math.max(0, Math.min(usual, until - now())));
  };
  for (;;) {
    const left = until - now();
    if (left <= 0) throw isOpen ? new NoAnswer("") : new NeverSent("");
    try {
      return await call(Math.min(left, slow ?? LIMIT));
    } catch (error) {
      if (isOpen && isUnsure(error)) {
        // The copy tells whether they are out. If not, it goes again.
        await watch.fresh(until);
        await (slow === undefined ? sleep(PAUSE) : pauseSlow());
        continue;
      }
      if (!isAsked && isMomentary(error)) {
        isAsked = true;
        await watch.fresh(until);
        continue;
      }
      const isUnknown = error instanceof NoAnswer;
      const isUndone = error instanceof NotLetIn || isStarting(error);
      if (!isUnknown && !isUndone) {
        // What it says of the second one can come from the first.
        if (isOpen && error instanceof Refused) throw asRepeated(error);
        throw error;
      }
      isOpen ||= isUnknown;
      if (slow === undefined || isUndone) watch.lost();
      // The room may answer at once, and the service still not.
      else await pauseSlow();
      try {
        await watch.fresh(until);
      } catch (why) {
        if (why instanceof SignedOut || why instanceof Refused) throw why;
        throw isOpen ? new NoAnswer("") : error;
      }
    }
  }
}

const isUnsure = (error: unknown) =>
  error instanceof Refused && BEFORE_LOOKING.has(error.code);

interface Asked {
  watch: Pick<Watch, "lost" | "wake" | "fresh">;
  now: () => number;
}

/** Masthead is still starting, so nothing was done, and the call can go again. */
const isStarting = (error: unknown): error is Refused =>
  error instanceof Refused && error.code === "NOT_READY";

/** Makes a call that mustn't be done twice: again only if it wasn't done. */
export async function sentOnce<T>(
  { watch, now }: Asked,
  until: number,
  call: (limit: number) => Promise<T>,
): Promise<T> {
  let isAsked = false;
  for (;;) {
    try {
      return await call(until - now());
    } catch (error) {
      if (!isAsked && isMomentary(error)) {
        isAsked = true;
        await watch.fresh(until);
        continue;
      }
      if (!isStarting(error)) throw error;
      watch.lost();
      await watch.fresh(until).catch((why: unknown) => {
        throw why instanceof NoAnswer ? error : why;
      });
    }
  }
}

/** The no to a call whose first try may have worked. */
export const isRepeated = (error: unknown): boolean =>
  error instanceof Refused && error.more.isRepeated === true;
const asRepeated = ({ message, code, more }: Refused) =>
  new Refused(message, code, { ...more, isRepeated: true });

/** Sends one person's changes of a post one after another. */
export function createSender(line: Line) {
  const { api, watch, clock, now } = line;
  const last = new Map<string, Promise<unknown>>();
  /** The date of one's own last change, which the copy may not have yet. */
  const dates = new Map<string, number>();

  async function sendNow(
    postId: string,
    steps: readonly Step[],
    named: Named,
    until: number,
  ): Promise<Change> {
    // Signed again, all but the dates is the same.
    const same = steps.map((step) => ({ ...step, id: crypto.randomUUID() }));
    const changedAt = watch.copy()?.posts.get(postId)?.changedAt;
    let first = Math.max(
      Math.floor(clock.now()) - BEHIND,
      changedAt ? Date.parse(changedAt) + 1 : 0,
      (dates.get(postId) ?? 0) + 1,
    );
    for (let tries = 1; ; tries++) {
      if (now() >= until) throw new NeverSent("");
      const actions = await api.desk.sign(postId, dated(same, first));
      if (actions === null) throw new SignedOut("Nobody is signed in");
      const variables = { postId, actions, ...named };
      let left = now();
      try {
        const change = await untilAnswered(line, until, (limit) => {
          left = now();
          return api.call<Change>(SEND, variables, { limit });
        });
        dates.set(postId, first + steps.length - 1);
        return change;
      } catch (error) {
        const isLate = error instanceof Refused && error.code === "CLOCK";
        if (!isLate || tries === TRIES) throw error;
        const time = Date.parse(String(error.more.time));
        const after = Date.parse(String(error.more.after));
        if (Number.isNaN(time) || Number.isNaN(after)) throw error;
        clock.hear(new Date(time).toISOString(), now() - left);
        // The server's clock was put back. The message says until when.
        if (after - time > PUT_BACK) throw error;
        if (after > time) await sleep(after - time);
        const wait = Math.max(0, after - time);
        first = Math.max(time + wait - BEHIND, after + 1);
      }
    }
  }

  return (
    postId: string,
    steps: readonly Step[],
    named: Named,
    until: number,
  ): Promise<Change> => {
    const before = last.get(postId) ?? Promise.resolve();
    const sent = before.then(() => sendNow(postId, steps, named, until));
    const over = sent.then(
      () => undefined,
      () => undefined,
    );
    last.set(postId, over);
    void over.then(() => {
      if (last.get(postId) === over) last.delete(postId);
    });
    return sent;
  };
}

export type Send = ReturnType<typeof createSender>;
