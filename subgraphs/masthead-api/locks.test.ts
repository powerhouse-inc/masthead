import { withLock, withLongLock, withShared } from "./locks.js";
import { refusal } from "./testing.js";

const later = () => new Promise<void>((resolve) => setImmediate(resolve));

describe("withLock", () => {
  it("runs tasks with one key after each other, in order", async () => {
    const seen: string[] = [];
    const task = (name: string) => async () => {
      seen.push(`${name} starts`);
      await later();
      seen.push(`${name} ends`);
      return name;
    };
    const names = await Promise.all([
      withLock("one", task("a")),
      withLock("one", task("b")),
    ]);
    expect(names).toEqual(["a", "b"]);
    expect(seen).toEqual(["a starts", "a ends", "b starts", "b ends"]);
  });

  it("doesn't make another key wait", async () => {
    const seen: string[] = [];
    let release = () => {};
    const held = withLock("held", () => {
      return new Promise<void>((resolve) => (release = resolve));
    });
    await withLock("free", async () => {
      await later();
      seen.push("free");
    });
    expect(seen).toEqual(["free"]);
    release();
    await held;
  });

  it("goes on after a task that failed, and passes its error on", async () => {
    const failed = withLock("key", () => Promise.reject(new Error("no")));
    const next = withLock("key", () => Promise.resolve("yes"));
    await expect(failed).rejects.toThrow("no");
    await expect(next).resolves.toBe("yes");
  });
});

describe("withShared", () => {
  /** Tasks that say when they start and end, in the order they are given. */
  function plan() {
    const seen: string[] = [];
    const task = (name: string) => async () => {
      seen.push(`${name}(`);
      await later();
      seen.push(`)${name}`);
    };
    return { seen, task };
  }

  it("runs those who share a key together, and never beside one alone", async () => {
    const { seen, task } = plan();
    await Promise.all([
      withShared("key", task("a")),
      withShared("key", task("b")),
      withLock("key", task("c")),
      withShared("key", task("d")),
      withShared("key", task("e")),
      withLock("key", task("f")),
      withLock("key", task("g")),
    ]);
    expect(seen.join(" ")).toBe("a( b( )a )b c( )c d( e( )d )e f( )f g( )g");
  });

  it("goes on after one of them failed", async () => {
    const { seen, task } = plan();
    const failed = withShared("key", () => Promise.reject(new Error("no")));
    const beside = withShared("key", task("a"));
    const alone = withLock("key", task("b"));
    await expect(failed).rejects.toThrow("no");
    await Promise.all([beside, alone]);
    expect(seen.join(" ")).toBe("a( )a b( )b");
  });
});

describe("a task that doesn't end", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    log.mockClear();
  });
  afterAll(() => log.mockRestore());

  /** Holds the key until it is told not to. */
  function hold(key: string) {
    let release = () => {};
    const over = withLock(
      key,
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    return { over, release: () => release() };
  }

  it("keeps its key, and those who wait learn what to do", async () => {
    const { over, release } = hold("stuck");
    const seen: string[] = [];
    const waiting = [withLock, withShared].map((wait) =>
      wait("stuck", async () => void seen.push("early")).catch(
        (error: unknown) => error,
      ),
    );
    await vi.advanceTimersByTimeAsync(60_000);
    for (const answer of await Promise.all(waiting)) {
      expect(answer).toMatchObject(
        refusal(
          "BUSY",
          /still busy .*Try again in a minute\. .*restart Masthead\./,
        ),
      );
    }
    // Nobody gets in beside it, however late.
    const next = withLock("stuck", async () => void seen.push("next"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(seen).toEqual([]);
    release();
    await Promise.all([over, next]);
    // Those who have gone don't come after all.
    expect(seen).toEqual(["next"]);
  });

  it("is in the log once, by its key", async () => {
    const { over, release } = hold("post:1");
    await vi.advanceTimersByTimeAsync(149_000);
    expect(log).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(log.mock.calls).toEqual([
      [expect.stringMatching(/post:1: .*hasn't answered.*starts again/)],
    ]);
    release();
    await over;
  });

  it("isn't meant where it is known to take long, such as a post on its way", async () => {
    const seen: string[] = [];
    const long = (name: string) =>
      withLongLock("channel", async () => {
        seen.push(name);
        await new Promise((go) => setTimeout(go, 600_000));
      });
    const both = [long("first"), long("second")];
    await vi.advanceTimersByTimeAsync(599_000);
    expect(seen).toEqual(["first"]);
    await vi.advanceTimersByTimeAsync(601_000);
    await Promise.all(both);
    expect(seen).toEqual(["first", "second"]);
    expect(log).not.toHaveBeenCalled();
  });

  it("is in the log after two hours where it is known to take long", async () => {
    const hour = 3_600_000;
    let release = () => {};
    const over = withLongLock(
      "channel:1",
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    await vi.advanceTimersByTimeAsync(2 * hour - 1000);
    expect(log).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(24 * hour);
    expect(log.mock.calls).toEqual([
      [expect.stringMatching(/channel:1: .*two hours.*starts again/)],
    ]);
    release();
    await over;
  });

  it("isn't meant if many wait for each other, and each is quick", async () => {
    const quick = () => new Promise<void>((go) => setTimeout(go, 1000));
    const all = Array.from({ length: 50 }, () => withLock("busy", quick));
    await vi.advanceTimersByTimeAsync(50_000);
    await Promise.all(all);
    expect(log).not.toHaveBeenCalled();
  });
});
