import type { Index } from "../../../processors/post-index/queries.js";
import * as queries from "../../../processors/post-index/queries.js";
import { problem } from "../errors.js";
import { createScheduler, EVERY, type Scheduler } from "./scheduler.js";
import type { Publisher } from "./publisher.js";

vi.mock("../../../processors/post-index/queries.js", { spy: true });

interface Listed {
  id: string;
  at: number;
  publication?: string;
  updatedAt?: string;
  isPassed?: boolean;
}

const MINUTE = 60_000;
let due: Listed[];
let unfinished: { post_id: string; publication_id: string }[];
let looks: string[];
let steady: number;
let swept: Date | undefined;
let engine: { ok: true } | { ok: false; reason: string };
let look: (id: string) => Promise<number | null>;
let scheduler: Scheduler;
const log = vi.spyOn(console, "error");

/** As the index gives them, page by page. */
const pageOf =
  (isPassed: boolean) =>
  (_db: Index, now: Date | string, limit: number, after?: { id: string }) => {
    const all = due
      .filter((one) => (one.isPassed ?? false) === isPassed)
      .filter(({ at }) => at <= new Date(now).getTime())
      .toSorted((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
    const from = after ? all.findIndex(({ id }) => id === after.id) + 1 : 0;
    const rows = all.slice(from, from + limit).map((one) => ({
      id: one.id,
      publication_id: one.publication ?? "p",
      updated_at: one.updatedAt ?? "1",
      next_look_at: new Date(one.at).toISOString(),
      schedule_at: new Date(one.at).toISOString(),
    }));
    return Promise.resolve(rows as never);
  };

const make = (more: object = {}) =>
  createScheduler({
    publisher: {
      look: async (id: string) => {
        looks.push(id);
        return look(id);
      },
      idle: () => Promise.resolve(),
      ledger: {
        unfinished: () => Promise.resolve(unfinished),
        doubtful: () => Promise.resolve([]),
      },
      engine: { available: () => Promise.resolve(engine) },
    } as unknown as Publisher,
    index: () => ({}) as Index,
    settleSwaps: () => Promise.resolve(),
    isAllowed: () => Promise.resolve(true),
    sleep: () => Promise.resolve(),
    monotonic: () => steady,
    ...more,
  });

const pass = (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  steady += ms;
};
const round = async () => {
  await scheduler.round();
  await scheduler.idle();
};
/** Rounds as the timer makes them, and what was looked at in each. */
async function rounds(count: number) {
  const seen: string[][] = [];
  for (let n = 0; n < count; n++) {
    looks = [];
    await round();
    seen.push(looks);
    pass(EVERY);
  }
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-04T09:00:00Z") });
  log.mockReset().mockImplementation(() => {});
  [due, unfinished, looks, steady] = [[], [], [], 0];
  swept = new Date();
  engine = { ok: true };
  look = () => Promise.resolve(null);
  vi.mocked(queries.duePosts).mockImplementation(pageOf(false));
  vi.mocked(queries.passedPosts).mockImplementation(pageOf(true));
  vi.mocked(queries.lastSweep).mockImplementation(() => Promise.resolve(swept));
  vi.mocked(queries.missingSince).mockResolvedValue([]);
  scheduler = make();
});
afterEach(async () => {
  await scheduler.stop();
  vi.useRealTimers();
});

const post = (id: string, more: Partial<Listed> = {}): Listed => ({
  ...{ id, at: Date.now() },
  ...more,
});

describe("a round", () => {
  it("looks at everything that is due, what has begun first", async () => {
    due = Array.from({ length: 450 }, (_, n) => post(`d${n}`));
    due.push(
      post("late", { isPassed: true }),
      post("next", { at: Date.now() + 1 }),
    );
    unfinished = [{ post_id: "begun", publication_id: "p" }];
    await round();
    expect(looks).toHaveLength(452);
    expect(new Set(looks).size).toBe(452);
    expect(looks[0]).toBe("begun");
    expect(looks).toContain("late");
    expect(looks).not.toContain("next");
  });

  it("is one at a time", async () => {
    let go = () => {};
    vi.mocked(queries.duePosts).mockImplementation(
      () => new Promise((resolve) => (go = () => resolve([]))),
    );
    const all = [scheduler.round(), scheduler.round(), scheduler.round()];
    await vi.waitFor(() => expect(queries.duePosts).toHaveBeenCalled());
    go();
    await Promise.all(all);
    expect(queries.duePosts).toHaveBeenCalledTimes(1);
  });

  it("isn't held up by a look that doesn't end", async () => {
    due = [
      post("stuck", { publication: "a" }),
      post("same", { publication: "a" }),
      post("other", { publication: "b" }),
    ];
    look = (id) =>
      id === "stuck" ? new Promise(() => {}) : Promise.resolve(null);
    await scheduler.round();
    await vi.waitFor(() =>
      expect(looks.sort()).toEqual(["other", "same", "stuck"]),
    );
    due.push(
      post("new", { publication: "a" }),
      post("new2", { publication: "b" }),
    );
    await scheduler.round();
    await vi.waitFor(() => expect(looks).toContain("new"));
    expect(looks).toContain("new2");
    expect(looks.filter((id) => id === "stuck")).toHaveLength(1);
  });

  it("leaves a publication alone that is locked, and goes on with the others", async () => {
    due = Array.from({ length: 30 }, (_, n) =>
      post(`a${n}`, { publication: "a" }),
    );
    due.push(post("b", { publication: "b" }));
    look = (id) =>
      id === "b"
        ? Promise.resolve(null)
        : Promise.reject(problem("BUSY", "Busy."));
    await round();
    expect(looks.length).toBeLessThanOrEqual(4);
    expect(looks).toContain("b");
  });

  it("doesn't happen where Masthead can't run", async () => {
    scheduler = make({ isAllowed: () => Promise.resolve(false) });
    due = [post("a")];
    await round();
    expect(looks).toEqual([]);
  });

  it("goes on after the database was gone, and says so once", async () => {
    vi.mocked(queries.duePosts).mockRejectedValueOnce(new Error("gone"));
    due = [post("a")];
    await round();
    expect(scheduler.troubles()).toEqual([
      expect.stringMatching(/can't look up the posts/),
    ]);
    await round();
    expect(scheduler.troubles()).toEqual([]);
    expect(looks).toEqual(["a"]);
  });

  it("says that something can't be found for long, and goes on with the rest", async () => {
    due = [post("a")];
    const missing = vi.mocked(queries.missingSince);
    missing.mockImplementation((_, before) =>
      // Since five minutes, and not before.
      Promise.resolve(
        before.getTime() <= Date.now() - 5 * 60_000
          ? [{ id: "b", publication_id: "p", since: "" }]
          : [],
      ),
    );
    await round();
    expect(looks).toEqual(["a"]);
    expect(scheduler.troubles()).toEqual([
      expect.stringMatching(/hasn't been able to find a post/),
    ]);
    missing.mockResolvedValue([]);
    await round();
    expect(scheduler.troubles()).toEqual([]);
  });

  it.each(["duePosts", "passedPosts", "lastSweep"] as const)(
    "ends although %s never answers",
    async (name) => {
      scheduler = make({ limit: 20 });
      due = [post("a")];
      vi.mocked(queries[name]).mockImplementationOnce(
        () => new Promise<never>(() => {}),
      );
      await round();
      expect(scheduler.troubles()).toEqual([
        expect.stringMatching(/can't look up the posts/),
      ]);
      pass(EVERY);
      await round();
      expect(looks).toContain("a");
      expect(scheduler.troubles()).toEqual([]);
    },
  );

  it.each(["isAllowed", "settleSwaps"])(
    "ends although %s never answers",
    async (name) => {
      let calls = 0;
      const once = () =>
        calls++ === 0 ? new Promise(() => {}) : Promise.resolve(true);
      scheduler = make({ limit: 20, [name]: once });
      due = [post("a")];
      await round();
      pass(EVERY);
      await round();
      expect(looks).toContain("a");
    },
  );

  it("goes on with an engine that never answers, and says so", async () => {
    engine = new Promise(() => {}) as never;
    scheduler = make({ limit: 20 });
    pass(6 * MINUTE);
    swept = new Date();
    due = [post("a")];
    await round();
    expect(looks).toEqual(["a"]);
    expect(scheduler.troubles()).toEqual([
      expect.stringMatching(/Workflows don't answer/),
    ]);
  });

  it("is told if none has ended for five minutes, whatever holds it up", async () => {
    // As if a limit didn't hold.
    const { promise, resolve } = Promise.withResolvers<never[]>();
    vi.mocked(queries.duePosts).mockImplementation(() => promise);
    void scheduler.round();
    pass(4 * MINUTE);
    void scheduler.round();
    expect(scheduler.troubles()).toEqual([]);
    pass(2 * MINUTE);
    void scheduler.round();
    expect(scheduler.troubles()).toEqual([
      expect.stringMatching(/hasn't got through .* for 6 minutes.*restart it/),
    ]);
    pass(MINUTE);
    void scheduler.round();
    const said = log.mock.calls.filter(([line]) =>
      /minutes/.test(String(line)),
    );
    expect(said).toHaveLength(1);
    resolve([]);
    await round();
    expect(scheduler.troubles()).toEqual([]);
  });

  it("begins with the swaps that a crash has cut in half", async () => {
    const settleSwaps = vi.fn(() => {
      expect(looks).toEqual([]);
      return Promise.resolve();
    });
    scheduler = make({ settleSwaps });
    due = [post("a")];
    await round();
    await round();
    expect(settleSwaps).toHaveBeenCalledTimes(1);
  });
});

describe("a post that stays due", () => {
  it("is looked at when it says so", async () => {
    due = [post("a")];
    look = () => Promise.resolve(Date.now() + 40_000);
    expect(await rounds(5)).toEqual([["a"], [], [], ["a"], []]);
  });

  it("is looked at every ten minutes at least, and once something has changed", async () => {
    due = [post("a")];
    const seen = await rounds(41);
    expect(seen.flat()).toEqual(["a", "a"]);
    due = [post("a", { at: due[0].at, updatedAt: "2" })];
    expect(await rounds(3)).toEqual([["a"], [], []]);
  });

  it("is tried again with growing waits after a failure, and people are told", async () => {
    due = [post("bad"), post("good", { publication: "b" })];
    look = (id) =>
      id === "bad"
        ? Promise.reject(new Error("broken"))
        : Promise.resolve(null);
    const seen = await rounds(40);
    const turns = seen.flatMap((ids, n) => (ids.includes("bad") ? [n] : []));
    expect(turns).toEqual([0, 1, 3, 7, 15, 31]);
    expect(seen[0]).toContain("good");
    expect(scheduler.troubles()).toEqual([
      expect.stringMatching(/^One post can't/),
    ]);
    look = () => Promise.resolve(null);
    pass(10 * MINUTE);
    await round();
    expect(scheduler.troubles()).toEqual([]);
  });
});

describe("wake", () => {
  it("looks at once, whatever the round thinks", async () => {
    due = [post("a")];
    await round();
    await scheduler.wake("a");
    expect(looks).toEqual(["a", "a"]);
  });

  it("doesn't make the next round miss a change that came after it", async () => {
    due = [post("a", { updatedAt: "1" })];
    await scheduler.wake("a");
    // Without a word to this process, such as another time.
    due = [post("a", { updatedAt: "2" })];
    expect(await rounds(3)).toEqual([["a"], [], []]);
  });

  it("waits for a time that is a moment ahead", async () => {
    const at = Date.now() + 500;
    look = () => Promise.resolve(Date.now() < at ? at : null);
    scheduler = make({
      sleep: (ms: number) => {
        pass(ms);
        return Promise.resolve();
      },
    });
    await scheduler.wake("a");
    expect(looks).toEqual(["a", "a"]);
    expect(Date.now()).toBeGreaterThan(at);
  });

  it("never fails, and the round tries again", async () => {
    look = () => Promise.reject(new Error("broken"));
    await scheduler.wake("a");
    due = [post("a")];
    look = () => Promise.resolve(null);
    pass(EVERY);
    await round();
    expect(looks).toEqual(["a", "a"]);
  });
});

describe("what keeps posts from going out", () => {
  it("is said once: an old index, an engine that is off", async () => {
    swept = undefined;
    engine = { ok: false, reason: "Workflows aren't running." };
    await rounds(4);
    // They may only be starting.
    expect(scheduler.troubles()).toEqual([]);
    pass(5 * MINUTE);
    await rounds(3);
    expect(scheduler.troubles()).toEqual([
      expect.stringMatching(/hasn't been checked for half an hour/),
      "Workflows aren't running.",
    ]);
    expect(log).toHaveBeenCalledTimes(2);
    swept = new Date(Date.now() - 29 * MINUTE);
    engine = { ok: true };
    await round();
    expect(scheduler.troubles()).toEqual([]);
    swept = new Date(Date.now() - 31 * MINUTE);
    await round();
    expect(scheduler.troubles()).toHaveLength(1);
  });

  it("is said for an hour if the clock has jumped", async () => {
    for (const [jump, way] of [
      [3 * 60 * MINUTE, /went forward by 180 minutes/],
      [-20 * MINUTE, /went back by 20 minutes/],
    ] as const) {
      await round();
      vi.setSystemTime(Date.now() + jump);
      swept = new Date();
      await round();
      expect(scheduler.troubles()).toEqual([expect.stringMatching(way)]);
      pass(59 * MINUTE);
      swept = new Date();
      await round();
      expect(scheduler.troubles()).toHaveLength(1);
      pass(2 * MINUTE);
      await round();
      expect(scheduler.troubles()).toEqual([]);
    }
  });

  it("isn't a clock that was put back: what waited is looked at", async () => {
    due = [post("a", { at: 0 })];
    look = () => Promise.resolve(Date.now() + 5 * MINUTE);
    await round();
    vi.setSystemTime(Date.now() - 60 * MINUTE);
    await round();
    expect(looks).toEqual(["a", "a"]);
  });
});

it("runs by a timer that keeps nothing alive, until it is stopped", async () => {
  vi.useFakeTimers({ now: Date.now() });
  due = [post("a")];
  const made = vi.spyOn(globalThis, "setInterval");
  scheduler.start();
  scheduler.start();
  expect(made).toHaveBeenCalledTimes(1);
  const timer = made.mock.results[0].value as NodeJS.Timeout;
  expect(timer.hasRef()).toBe(false);
  expect(scheduler.isRunning()).toBe(true);
  await vi.advanceTimersByTimeAsync(EVERY * 3);
  expect(vi.mocked(queries.duePosts).mock.calls.length).toBe(4);
  await scheduler.stop();
  await vi.advanceTimersByTimeAsync(EVERY * 3);
  expect(vi.mocked(queries.duePosts).mock.calls.length).toBe(4);
  expect(scheduler.isRunning()).toBe(false);
});
