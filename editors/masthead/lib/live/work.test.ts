import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PageCopy, PagePost } from "../../../../lib/page-copy.js";
import { NoAnswer, Refused } from "./errors.js";
import { createWork } from "./work.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const sleep = (ms: number) => new Promise<void>((go) => setTimeout(go, ms));

/** A Switchboard that answers each question, and a service that takes long. */
function setting({ takes = 25_000 } = {}) {
  const state = {
    isOnline: true,
    isConfirmed: true,
    /** What the next answer about the room does. */
    next: () => {},
    calls: [] as number[],
    open: 0,
    most: 0,
  };
  const posts = new Map<string, PagePost>();
  const has = (revision: number) =>
    posts.set("p", { id: "p", revision } as PagePost);
  has(1);
  const watch = {
    copy: () => ({ posts }) as unknown as PageCopy,
    closed: () => null,
    isOnline: () => state.isOnline,
    isConfirmed: () => state.isConfirmed,
    lost: vi.fn(() => (state.isOnline = false)),
    doubtOld: vi.fn(),
    wake: vi.fn(),
    forget: vi.fn(),
    async fresh() {
      await sleep(50);
      state.next();
      Object.assign(state, { isOnline: true, isConfirmed: true });
    },
  };
  const api = {
    driveId: "d",
    desk: { address: "0xada" },
    async call(_query: string, _variables: object, { limit = 20_000 } = {}) {
      state.calls.push(limit);
      state.most = Math.max(state.most, ++state.open);
      const isCut = takes > limit;
      await sleep(Math.min(takes, limit));
      // The Switchboard goes on with what nobody waits for any more.
      if (isCut) {
        void sleep(takes - limit).then(() => state.open--);
        throw new NoAnswer("");
      }
      state.open--;
      return "done";
    },
  };
  const work = createWork({ api, watch, now: Date.now } as never);
  return { state, watch, work, has };
}
const after = async <T>(ms: number, task: Promise<T>) => {
  const [value] = await Promise.all([task, vi.advanceTimersByTimeAsync(ms)]);
  return value;
};

describe("a service that takes long", () => {
  it.each([{ isOnce: true }, {}])(
    "gets its minute, once, and nobody is offline by it: %o",
    async (more) => {
      const { state, watch, work } = setting();
      const answer = work.run((until) =>
        work.call(until, "q", {}, { limit: 60_000, ...more }),
      );
      expect(await after(61_000, answer)).toEqual({ ok: true, value: "done" });
      expect(state.calls).toEqual([60_000]);
      expect(watch.lost).not.toHaveBeenCalled();
    },
  );

  it.each([{ isOnce: true }, {}])(
    "that never answers ends the action, and not the connection: %o",
    async (more) => {
      const { state, watch, work } = setting({ takes: 600_000 });
      const answer = work.run((until) =>
        work.call(until, "q", {}, { limit: 60_000, ...more }),
      );
      expect(await after(90_000, answer)).toMatchObject({
        error: { code: "FAILED" },
      });
      expect(state.most).toBe(1);
      expect(watch.lost).not.toHaveBeenCalled();
    },
  );

  it("is no excuse for an ordinary question without an answer", async () => {
    const { watch, work } = setting({ takes: 25_000 });
    void work.run((until) => work.call(until, "q"));
    await vi.advanceTimersByTimeAsync(20_100);
    expect(watch.lost).toHaveBeenCalled();
  });
});

describe("what is decided on an older copy", () => {
  it("waits for news after the computer has slept", async () => {
    const { state, watch, work, has } = setting({ takes: 10 });
    watch.doubtOld.mockImplementation(() => {
      Object.assign(state, { isConfirmed: false, next: () => has(2) });
    });
    const task = vi.fn(() => Promise.resolve());
    const answer = work.run(task, { decides: ["p"] });
    expect(await after(1000, answer)).toMatchObject({
      error: { code: "REFUSED" },
    });
    expect(task).not.toHaveBeenCalled();
  });

  it("isn’t done if the post is another one by now", async () => {
    const { state, work, has } = setting({ takes: 10 });
    Object.assign(state, { isConfirmed: false, next: () => has(2) });
    const task = vi.fn(() => Promise.resolve());
    const answer = work.run(task, { decides: ["p"] });
    expect(await after(1000, answer)).toMatchObject({
      error: {
        code: "REFUSED",
        message: expect.stringMatching(/changed/) as string,
      },
    });
    expect(task).not.toHaveBeenCalled();
  });

  it("is done if it is the same", async () => {
    const { state, work } = setting({ takes: 10 });
    state.isConfirmed = false;
    const task = vi.fn(() => Promise.resolve());
    const answer = work.run(task, { decides: ["p"] });
    expect(await after(1000, answer)).toMatchObject({ ok: true });
    expect(task).toHaveBeenCalledOnce();
  });
});

it("says the server’s no, if it isn’t about a lost answer", async () => {
  const { work } = setting({ takes: 10 });
  const no = () => Promise.reject(new Refused("Not here.", "REFUSED"));
  expect(await after(1000, work.run(no))).toMatchObject({
    error: { message: "Not here." },
  });
});

it.each([
  [true, /Wait a moment/],
  [false, /once you are online again/],
])("says what is true after no answer, online: %s", async (isOnline, says) => {
  const { state, work } = setting({ takes: 10 });
  const answer = work.run(() => {
    state.isOnline = isOnline;
    return Promise.reject(new NoAnswer(""));
  });
  const value = await after(1000, answer);
  expect(value).toMatchObject({ error: { code: "FAILED" } });
  expect((value as { error: { message: string } }).error.message).toMatch(says);
});
