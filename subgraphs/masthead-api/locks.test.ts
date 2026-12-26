import { withLock, withShared } from "./locks.js";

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
