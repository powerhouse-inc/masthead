/**
 * What all actions have in common. Each ends after about a minute at the latest,
 * never throws, and is done only once the page's copy holds it.
 */
import { isUnanswered, type PageCopy } from "../../../../lib/page-copy.js";
import type { Answering, PostDoc } from "../newsroom.js";
import { NeverSent, NoAnswer, Refused, SignedOut, Unseen } from "./errors.js";
import { refusalFrom, type About } from "./refusing.js";
import {
  createSender,
  isRepeated,
  PATIENCE,
  sentOnce,
  untilAnswered,
  type Change,
  type Line,
  type Named,
  type Step,
} from "./sending.js";

/** The first look, before anybody is told that they are offline. */
const LOOK = 3000;
/** To see a post for a refusal, when the time for the action is over. */
const LAST_LOOK = 5000;
/** So long it looks for something new whose answer got lost. */
const SEARCH = 10_000;

/** The database takes no zero character, and no half of an emoji. */
function isStorable(value: unknown): boolean {
  if (typeof value === "string") {
    return !value.includes("\0") && value.isWellFormed();
  }
  return (
    typeof value !== "object" ||
    value === null ||
    Object.values(value).every(isStorable)
  );
}

export interface Calling<T> {
  /**
   * Finds in the copy what the call was to bring about, for a call that was
   * done without anybody hearing of it.
   */
  find?: (copy: PageCopy) => T | undefined;
  /** Sent a second time, it would do the same thing again. */
  isOnce?: boolean;
  /**
   * For what waits for a service: so long it may take. Without an answer, that
   * says nothing about the connection.
   */
  limit?: number;
  /** Aborted, nobody waits for it any more. */
  signal?: AbortSignal;
}

export interface Running extends About {
  /**
   * The posts that somebody decides about as they are on the screen, where the
   * call can't name what that was.
   */
  decides?: readonly string[];
}

const CHANGED =
  "This post has changed since you last had a connection, so nothing was done. Look at it again.";

export type Work = ReturnType<typeof createWork>;

export function createWork(line: Line) {
  const { api, watch, now } = line;
  const sendInLine = createSender(line);

  const copy = (): PageCopy => {
    const has = watch.copy();
    if (!has) throw new SignedOut("There is no copy");
    return has;
  };

  /** Ends once the copy has what was done. */
  async function held(until: number): Promise<void> {
    try {
      // It is done. So it gets a moment, even if all the rest took long.
      await watch.fresh(Math.max(until, now() + LAST_LOOK));
    } catch {
      // Such as an admin who has just taken themselves out.
      if (!watch.closed()) throw new Unseen("");
    }
  }

  /** What nobody signs: the Switchboard does it for them. */
  async function call<T>(
    end: number,
    query: string,
    variables: object = {},
    { find, isOnce = false, limit: slow, signal }: Calling<T> = {},
  ): Promise<T> {
    // A service gets all of its time, also if something came before it.
    const until = slow === undefined ? end : Math.max(end, now() + slow);
    const input = { driveId: api.driveId, ...variables };
    const once = (limit: number) =>
      api.call<T>(query, input, { limit, signal });
    if (!isOnce) {
      try {
        return await untilAnswered(line, until, once, slow);
      } catch (error) {
        if (!find || !isRepeated(error)) throw error;
        await watch.fresh(until);
        const found = find(copy());
        if (found === undefined) throw error;
        return found;
      }
    }
    try {
      return await sentOnce(line, until, once);
    } catch (error) {
      if (!(error instanceof NoAnswer)) throw error;
      if (slow === undefined) watch.lost();
      else watch.wake();
      if (!find) throw error;
      const last = Math.min(until, now() + SEARCH);
      for (;;) {
        await watch.fresh(until);
        const found = find(copy());
        if (found !== undefined) return found;
        // The server may still be at it.
        if (now() >= last) throw error;
        await new Promise((go) => setTimeout(go, 1000));
      }
    }
  }

  return {
    ...line,
    /** Whose work it is. */
    address: api.desk.address,
    patience: PATIENCE,
    copy,
    call,
    held,

    post: (postId: string): PostDoc => {
      const post = copy().posts.get(postId);
      if (post) return post;
      const message = "This post isn’t there any more. Reload the page.";
      throw new Refused(message, "REFUSED");
    },

    /**
     * Signed by the person, and held by the copy once this ends. What can't be
     * stored can't be signed, either.
     */
    send: async (
      until: number,
      postId: string,
      steps: readonly Step[],
      named: Named = {},
    ): Promise<Change> => {
      if (!isStorable(steps.map(({ input }) => input))) {
        const message =
          "The text has an invisible character that can’t be stored. Paste it again as plain text.";
        throw new Refused(message, "INVALID");
      }
      const change = await sendInLine(postId, steps, named, until);
      await held(until);
      return change;
    },

    /** Does something with a call, and ends once the copy holds it. */
    change: async <T>(
      until: number,
      query: string,
      variables: object = {},
      calling: Calling<T> = {},
    ): Promise<T> => {
      const value = await call<T>(until, query, variables, calling);
      await held(until);
      return value;
    },

    /** Runs one action, with an end, and turns what it breaks on into words. */
    run: async <T>(
      task: (until: number) => Promise<T>,
      { decides = [], ...about }: Running = {},
    ): Answering<T> => {
      const until = now() + PATIENCE;
      const latest = async () => {
        await watch
          .fresh(Math.max(until, now() + LAST_LOOK))
          .catch(() => undefined);
        return watch.copy();
      };
      try {
        watch.doubtOld();
        const { posts } = copy();
        const seen = decides.map(
          (id) => [id, posts.get(id)?.revision] as const,
        );
        // Nothing is done on what somebody saw before, either.
        if (!watch.isOnline() || !watch.isConfirmed()) {
          const isAway = !watch.isOnline();
          const looking = isAway
            ? watch.fresh(now() + LOOK)
            : watch.fresh(until, { isQuick: true });
          await looking.catch((error: unknown) => {
            // The server is there, and says why nothing works.
            if (error instanceof Refused && !isUnanswered(error.code)) {
              throw error;
            }
            if (error instanceof SignedOut) throw error;
            watch.lost();
            throw new NeverSent("There is no connection");
          });
          const latest = copy().posts;
          if (
            seen.some(([id, revision]) => latest.get(id)?.revision !== revision)
          )
            throw new Refused(CHANGED, "REFUSED");
        }
        return { ok: true, value: await task(until) };
      } catch (error) {
        const refusal = await refusalFrom(error, about, {
          latest,
          isOnline: watch.isOnline,
        });
        if (error instanceof SignedOut) watch.forget();
        // Something isn't as the page has it.
        else if (error instanceof Refused) watch.wake();
        return { ok: false, error: refusal };
      }
    },
  };
}
