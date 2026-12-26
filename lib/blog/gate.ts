/**
 * Lets only a few readers' requests work at once. Pages, files and the public
 * subgraph share one gate, since they share a database and a process with those
 * who write and publish: these never wait behind a crowd.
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
  /** How many wait for their turn. Whoever comes then is turned away. */
  waiting: number;
  /** How long one waits, in milliseconds. */
  patience: number;
  /** How long one works. A query that hangs would close the gate for good. */
  limit: number;
}

const LIMITS: GateLimits = {
  atOnce: 4,
  waiting: 100,
  patience: 3_000,
  limit: 30_000,
};

export type Gate = ReturnType<typeof createGate>;

export function createGate(given: Partial<GateLimits> = {}) {
  const { atOnce, waiting, patience, limit } = { ...LIMITS, ...given };
  const queue: (() => void)[] = [];
  let working = 0;

  /** Resolves once it is one's turn. */
  const turn = (): Promise<void> => {
    if (working < atOnce) {
      working++;
      return Promise.resolve();
    }
    if (queue.length >= waiting) return Promise.reject(new TooBusy());
    return new Promise((go, turnAway) => {
      const enter = () => {
        clearTimeout(timer);
        go();
      };
      const timer = setTimeout(() => {
        queue.splice(queue.indexOf(enter), 1);
        turnAway(new TooBusy());
      }, patience);
      queue.push(enter);
    });
  };

  /** Gives one's place to the next, who needs no counting. */
  const leave = () => {
    const next = queue.shift();
    if (next) next();
    else working--;
  };

  return {
    /** Runs the task when it is its turn, or throws `TooBusy`. */
    async run<T>(task: () => Promise<T>): Promise<T> {
      await turn();
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<never>((_, fail) => {
        timer = setTimeout(
          () => fail(new Error(`A reader's request took over ${limit} ms`)),
          limit,
        );
      });
      try {
        return await Promise.race([task(), late]);
      } finally {
        clearTimeout(timer);
        leave();
      }
    },
  };
}

const KEY = Symbol.for("masthead.blog-gate");
/** Kept on `globalThis`: the two subgraphs may be separate bundles. */
const holder = globalThis as { [KEY]?: Gate };

/** The one that all of a Switchboard's readers go through. */
export const publicGate = (): Gate => (holder[KEY] ??= createGate());
