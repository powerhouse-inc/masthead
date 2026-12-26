/**
 * Lets only a few readers' requests work at once, and only one while somebody
 * works in the app. Pages, files and the public subgraph share one gate, since
 * they share a database and a process with those who write and publish: these
 * never wait behind a crowd.
 */

/** There are more readers than the Switchboard serves right now. */
export class TooBusy extends Error {
  override name = "TooBusy";
}

/** When it is worth to ask again, in seconds. */
export const RETRY_AFTER = 5;

export interface GateLimits {
  /** How many work at once. */
  atOnce: number;
  /**
   * How many wait for their turn. So many that hardly anybody is turned away at
   * once: a request has cost the most before it gets here, and whoever doesn't
   * have to wait for the refusal is back a moment later.
   */
  waiting: number;
  /** How long one waits, and is turned away then. All times in milliseconds. */
  patience: number;
  /** How long one works. A query that hangs would close the gate for good. */
  limit: number;
  /** While somebody works in the app: the time between two readers. */
  breath: number;
  /** How long one call of the app has this precedence, at most. */
  ahead: number;
}

const LIMITS: GateLimits = {
  atOnce: 4,
  waiting: 10_000,
  patience: 3_000,
  limit: 30_000,
  breath: 25,
  ahead: 2_000,
};

export type Gate = ReturnType<typeof createGate>;

export function createGate(given: Partial<GateLimits> = {}) {
  const limits = { ...LIMITS, ...given };
  /** The first of them is the next. */
  const queue = new Set<() => void>();
  let inside = 0;
  /** How many calls of the app go before the readers. */
  let first = 0;
  let isResting = false;

  const hasRoom = () => !isResting && inside < (first > 0 ? 1 : limits.atOnce);

  function letIn(): void {
    for (const next of queue) {
      if (!hasRoom()) return;
      queue.delete(next);
      inside++;
      next();
    }
  }

  function leave(): void {
    inside--;
    if (first === 0) {
      letIn();
      return;
    }
    // Whoever works gets to the database and the processor meanwhile.
    isResting = true;
    setTimeout(() => {
      isResting = false;
      letIn();
    }, limits.breath);
  }

  /** Resolves once it is one's turn. */
  function turn(): Promise<void> {
    if (queue.size === 0 && hasRoom()) {
      inside++;
      return Promise.resolve();
    }
    if (queue.size >= limits.waiting) return Promise.reject(new TooBusy());
    return new Promise((go, turnAway) => {
      const enter = () => {
        clearTimeout(timer);
        go();
      };
      const timer = setTimeout(() => {
        queue.delete(enter);
        turnAway(new TooBusy());
      }, limits.patience);
      queue.add(enter);
    });
  }

  return {
    /** Runs a reader's task when it is its turn, or throws `TooBusy`. */
    async run<T>(task: () => Promise<T>): Promise<T> {
      await turn();
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, fail) => {
        timer = setTimeout(
          () =>
            fail(new Error(`A reader's request took over ${limits.limit} ms`)),
          limits.limit,
        );
      });
      try {
        return await Promise.race([task(), late]);
      } finally {
        clearTimeout(timer);
        leave();
      }
    },

    /** Runs what somebody does in the app, at once and before the readers. */
    async before<T>(work: () => T | Promise<T>): Promise<T> {
      first++;
      let isAhead = true;
      const end = () => {
        if (!isAhead) return;
        isAhead = false;
        first--;
        letIn();
      };
      const timer = setTimeout(end, limits.ahead);
      try {
        return await work();
      } finally {
        clearTimeout(timer);
        end();
      }
    },
  };
}

const KEY = Symbol.for("masthead.blog-gate");
/** Kept on `globalThis`: the two subgraphs may be separate bundles. */
const holder = globalThis as { [KEY]?: Gate };

/** The one that all of a Switchboard's readers go through. */
export const publicGate = (): Gate => (holder[KEY] ??= createGate());
