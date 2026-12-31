/**
 * The timer: every 15 seconds it asks which posts are due and has the publisher
 * look at each. It only brings them together. Whether anything goes out is the
 * publisher's to decide, and one post's trouble holds up no other.
 */
import {
  duePosts,
  lastSweep,
  missingSince,
  passedPosts,
  type Index,
} from "../../../processors/post-index/queries.js";
import { within } from "../../../processors/post-index/patience.js";
import { isAnswer, logFailure } from "../errors.js";
import { engineState, type Publisher } from "./publisher.js";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

export const EVERY = 15 * SECOND;
/** How many posts are read from the index at once. */
const PAGE = 200;
/** How many posts of one publication are looked at together. */
const TOGETHER = 3;
/** A look that takes longer isn't waited for. */
const LOOK_LIMIT = 150 * SECOND;
/** A query or call of a round that takes longer has failed. */
const LIMIT = 30 * SECOND;
/** After that long without the end of a round, people are told. */
const NO_ROUND = 5 * MINUTE;
/** Even if nothing is expected, a post that stays due is looked at again. */
const LONGEST_WAIT = 10 * MINUTE;
/** After so many failures in a row, people are told. */
const MANY = 4;
/** The index sweeps every ten minutes. */
const OLD_SWEEP = 30 * MINUTE;
/** What can't be found for a moment is nobody's trouble. */
const LOST = 5 * MINUTE;
/** What starts beside Masthead gets so long before that is said. */
const STARTING = 5 * MINUTE;
const JUMP = MINUTE;
/** How long people are told of a jump. */
const JUMP_IS_NEWS = 60 * MINUTE;

export interface SchedulerParts {
  publisher: Publisher;
  index: () => Index | undefined;
  /** For the start, before the first round. */
  settleSwaps: () => Promise<void>;
  /** Whether Masthead still can run here. */
  isAllowed: () => Promise<boolean>;
  sleep: (ms: number) => Promise<void>;
  /** A clock that nobody can set. */
  monotonic?: () => number;
  /** How long a query or call of a round may take. */
  limit?: number;
}

interface Wait {
  until: number;
  failures: number;
  /** As the index had it. With another one, something has changed. */
  updatedAt?: string;
}

/** The posts of one publication that wait for their look. */
interface Lane {
  waiting: Map<string, string | undefined>;
  busy: Set<string>;
}

export type Scheduler = ReturnType<typeof createScheduler>;

export function createScheduler({
  publisher,
  index,
  settleSwaps,
  isAllowed,
  sleep,
  monotonic = () => performance.now(),
  limit = LIMIT,
}: SchedulerParts) {
  const waits = new Map<string, Wait>();
  const lanes = new Map<string, Lane>();
  const working = new Set<Promise<void>>();
  /** What keeps posts from going out, by its kind, in words for people. */
  const troubles = new Map<string, string>();
  let timer: NodeJS.Timeout | undefined;
  let gathering: Promise<void> | undefined;
  let isStopped = false;
  let hasSettledSwaps = false;
  let settling: Promise<void> | undefined;
  /** When the last round has ended, by the clock that nobody can set. */
  let endedAt = monotonic();
  const startedAt = Date.now();
  let clock = { wall: Date.now(), steady: monotonic() };
  let jumpedAt = 0;

  // ── what is told ────────────────────────────────────────────────────────

  /** Said in the log once, and shown until it is over. */
  function tell(kind: string, what: string | undefined): void {
    if (what === undefined) {
      troubles.delete(kind);
      return;
    }
    if (!troubles.has(kind)) logFailure("Posts may not go out", what);
    troubles.set(kind, what);
  }

  function checkClock(): void {
    const now = { wall: Date.now(), steady: monotonic() };
    const jump = now.wall - clock.wall - (now.steady - clock.steady);
    clock = now;
    if (Math.abs(jump) > JUMP) {
      const minutes = Math.round(Math.abs(jump) / MINUTE);
      const way = jump > 0 ? "forward" : "back";
      jumpedAt = now.steady;
      // They were reckoned with the other time.
      waits.clear();
      troubles.delete("clock");
      tell(
        "clock",
        `Masthead's clock went ${way} by ${minutes} minutes at once, so posts may go out early, late or not at all. Ask whoever looks after your workspace to check the time there.`,
      );
    } else if (now.steady - jumpedAt > JUMP_IS_NEWS) tell("clock", undefined);
  }

  /** Each query has its limit, so this is for what nobody has thought of. */
  function checkRounds(): void {
    const minutes = Math.floor((monotonic() - endedAt) / MINUTE);
    tell(
      "rounds",
      gathering && minutes >= NO_ROUND / MINUTE
        ? `Masthead hasn't got through a look for due posts for ${minutes} minutes, so nothing new goes out. Ask whoever looks after your workspace to look at Masthead's log and restart it.`
        : undefined,
    );
  }

  async function checkSurroundings(db: Index | undefined): Promise<void> {
    const isStarting = Date.now() - startedAt < STARTING;
    const swept = db && (await within(lastSweep(db), limit));
    const isOld = !swept || Date.now() - swept.getTime() > OLD_SWEEP;
    tell(
      "index",
      isOld && !isStarting
        ? "The list of due posts hasn't been checked for half an hour, so a post could be overlooked. Ask whoever looks after your workspace to look at Masthead's log and restart it."
        : undefined,
    );
    const since = new Date(Date.now() - LOST);
    const lost = db ? (await within(missingSince(db, since), limit)).length : 0;
    tell(
      "missing",
      lost > 0
        ? `Masthead hasn't been able to find ${lost === 1 ? "a post or publication" : `${lost} posts or publications`} for more than five minutes, and nothing says that they were deleted. What is due there doesn't go out until they are found. Ask whoever looks after your workspace to look at Masthead's log, which says which ones, and to restart it.`
        : undefined,
    );
    const engine = await engineState(publisher.engine, limit);
    tell("engine", engine.ok || isStarting ? undefined : engine.reason);
  }

  // ── one look after another ──────────────────────────────────────────────

  const isDue = (id: string, updatedAt?: string): boolean => {
    const wait = waits.get(id);
    if (!wait || wait.until <= Date.now()) return true;
    // A failure isn't over because the post says something else. After `wake`,
    // nobody knows which one was looked at, so it is looked at once more.
    return (
      wait.failures === 0 &&
      updatedAt !== undefined &&
      wait.updatedAt !== updatedAt
    );
  };

  async function lookAt(id: string, updatedAt?: string): Promise<boolean> {
    const failures = waits.get(id)?.failures ?? 0;
    try {
      const next = await within(publisher.look(id), LOOK_LIMIT);
      const latest = Date.now() + LONGEST_WAIT;
      const until = Math.min(next ?? latest, latest);
      waits.set(id, { until, failures: 0, updatedAt });
      return true;
    } catch (error) {
      const wait = Math.min(EVERY * 2 ** failures, LONGEST_WAIT);
      const until = Date.now() + wait;
      waits.set(id, { until, failures: failures + 1, updatedAt });
      if (failures === 0 || failures === MANY) {
        logFailure(`Post ${id} is looked at again later`, error);
      }
      return !(isAnswer(error) && error.extensions.code === "BUSY");
    } finally {
      const stuck = [...waits.values()].filter((one) => one.failures >= MANY);
      tell(
        "posts",
        stuck.length > 0
          ? `${stuck.length === 1 ? "One post" : `${stuck.length} posts`} can't be looked at, and may not go out. Masthead goes on trying. Ask whoever looks after your workspace to look at Masthead's log.`
          : undefined,
      );
    }
  }

  function line(publicationId: string, id: string, updatedAt?: string): void {
    const lane = lanes.get(publicationId) ?? {
      waiting: new Map<string, string | undefined>(),
      busy: new Set<string>(),
    };
    lanes.set(publicationId, lane);
    if (lane.busy.has(id) || !isDue(id, updatedAt)) return;
    lane.waiting.set(id, updatedAt);
    if (lane.busy.size < TOGETHER) work(publicationId, lane);
  }

  /** Looks at what waits in the lane, until nothing does. */
  function work(publicationId: string, lane: Lane): void {
    const task = (async () => {
      for (;;) {
        const next = [...lane.waiting].at(0);
        if (!next || isStopped) break;
        const [id, updatedAt] = next;
        lane.waiting.delete(id);
        lane.busy.add(id);
        const isFree = await lookAt(id, updatedAt);
        lane.busy.delete(id);
        // Its publication is locked. The next round tries again.
        if (!isFree) lane.waiting.clear();
      }
      if (lane.busy.size + lane.waiting.size === 0) {
        lanes.delete(publicationId);
      }
    })();
    working.add(task);
    void task.finally(() => working.delete(task));
  }

  // ── the round ───────────────────────────────────────────────────────────

  /**
   * The swaps are settled before anything else, for the calendar. Nothing waits
   * for that longer than for a query: before a post goes out, its own swap is
   * looked at anyway.
   */
  async function settleFirst(): Promise<void> {
    if (hasSettledSwaps) return;
    settling ??= settleSwaps()
      .then(() => {
        hasSettledSwaps = true;
      })
      .finally(() => {
        settling = undefined;
      });
    try {
      await within(settling, limit);
    } catch (error) {
      logFailure("Swaps of times aren't finished yet", error);
    }
  }

  /** Posts with a place that was unclear at the start, until each was asked. */
  let doubtful: Set<string> | undefined;
  let lookingBack: Promise<void> | undefined;

  /** Asks once about each. No round waits for it, as the engine may start late. */
  function lookBack(): void {
    if (lookingBack || doubtful?.size === 0) return;
    lookingBack = (async () => {
      try {
        doubtful ??= new Set(await publisher.ledger.doubtful());
        for (const id of doubtful) {
          if (isStopped) return;
          if (await publisher.lookBack(id)) doubtful.delete(id);
        }
      } catch (error) {
        logFailure("What was unclear at the start is asked for later", error);
      }
    })();
    const task = lookingBack;
    working.add(task);
    void task.finally(() => {
      working.delete(task);
      lookingBack = undefined;
    });
  }

  async function gather(): Promise<void> {
    checkClock();
    if (!(await within(isAllowed(), limit))) return;
    await settleFirst();
    // What has begun comes first, and needs no index.
    for (const row of await within(publisher.ledger.unfinished(), limit)) {
      line(row.publication_id, row.post_id);
    }
    lookBack();
    const db = index();
    try {
      if (db) {
        await gatherFrom(db);
        for (const id of waits.keys()) forget(id);
      }
    } finally {
      await checkSurroundings(db);
    }
  }

  async function gatherFrom(db: Index): Promise<void> {
    const now = new Date();
    let due: { nextLookAt: string; id: string } | undefined;
    for (;;) {
      const page = await within(duePosts(db, now, PAGE, due), limit);
      for (const row of page) line(row.publication_id, row.id, row.updated_at);
      const last = page.at(-1);
      if (page.length < PAGE || !last) break;
      due = { nextLookAt: last.next_look_at!, id: last.id };
    }
    let passed: { scheduleAt: string; id: string } | undefined;
    for (;;) {
      const page = await within(passedPosts(db, now, PAGE, passed), limit);
      for (const row of page) line(row.publication_id, row.id, row.updated_at);
      const last = page.at(-1);
      if (page.length < PAGE || !last) break;
      passed = { scheduleAt: last.schedule_at!, id: last.id };
    }
  }

  /** What nobody has asked for in a long time isn't due any more. */
  function forget(id: string): void {
    const wait = waits.get(id);
    if (wait && Date.now() - wait.until > LONGEST_WAIT) waits.delete(id);
  }

  /** One round, or the one that is under way. Ends once all are in line. */
  const round = (): Promise<void> => {
    checkRounds();
    return (gathering ??= gather()
      .then(() => tell("round", undefined))
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        logFailure("A look for due posts failed", reason);
        tell(
          "round",
          "Masthead can't look up the posts that are due. Ask whoever looks after your workspace to look at Masthead's log.",
        );
      })
      .finally(() => {
        gathering = undefined;
        endedAt = monotonic();
      }));
  };

  const waking = new Map<string, Promise<void>>();

  /**
   * Looks at the post now, for whoever has just changed it. A time that is a
   * moment ahead is waited for. Never fails, and needn't be waited for.
   */
  function wake(postId: string): Promise<void> {
    const before = waking.get(postId) ?? Promise.resolve();
    const task = before.then(async () => {
      if (isStopped) return;
      for (let turn = 0; turn < 10; turn++) {
        await lookAt(postId);
        const wait = waits.get(postId);
        const ahead = (wait?.until ?? Infinity) - Date.now();
        if (wait?.failures || ahead > 2 * SECOND) return;
        await sleep(Math.max(ahead, 0) + 1);
      }
    });
    waking.set(postId, task);
    working.add(task);
    void task.finally(() => {
      working.delete(task);
      if (waking.get(postId) === task) waking.delete(postId);
    });
    return task;
  }

  return {
    round,
    wake,
    /** What people have to know, each with what to do about it. */
    troubles: () => {
      checkRounds();
      return [...troubles.values()];
    },
    isRunning: () => timer !== undefined,
    /** Whether an earlier send to this place can still arrive. */
    isStillGoing: publisher.isStillGoing,

    start(): void {
      if (timer || isStopped) return;
      timer = setInterval(() => void round(), EVERY);
      timer.unref();
      void round();
    },

    /** Resolves once nothing new begins. What is on its way goes on. */
    async stop(): Promise<void> {
      isStopped = true;
      clearInterval(timer);
      timer = undefined;
      // One that hangs can't keep the Switchboard from stopping.
      await within(gathering ?? Promise.resolve(), limit).catch(() => {});
    },

    /** Resolves once nothing is going on any more, for tests. */
    async idle(): Promise<void> {
      do {
        await Promise.all([gathering, ...working]);
        await publisher.idle();
      } while (working.size > 0);
    },
  };
}
