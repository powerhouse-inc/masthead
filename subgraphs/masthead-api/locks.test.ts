import { withLock } from "./locks.js";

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
