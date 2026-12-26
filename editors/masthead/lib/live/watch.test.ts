import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PagePost, RoomAnswer } from "../../../../lib/page-copy.js";
import type { Closed } from "./closed.js";
import { NoAnswer, NotLetIn, Refused, SignedOut } from "./errors.js";
import { createServerClock } from "./server-clock.js";
import { createWatch, type Question } from "./watch.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const post = (id: string, revision = 1): PagePost =>
  ({ id, revision, changedAt: `r${revision}`, outside: [] }) as never;

/** A server with a number that goes up, and a page that watches it. */
function setting({ way = 20, isHidden = false } = {}) {
  const server = {
    epoch: "a",
    version: 1,
    posts: [post("one")],
    /** What it throws instead of an answer. */
    trouble: null as (() => Error) | null,
    from: null as string | null,
    questions: [] as (Question & { at: number })[],
    open: 0,
  };
  async function ask(question: Question): Promise<RoomAnswer> {
    server.questions.push({ ...question, at: Date.now() });
    server.open++;
    expect(server.open).toBe(1);
    await new Promise((go) => setTimeout(go, way));
    const { trouble, epoch, version, posts } = server;
    // What is said now has all that was so until now.
    const time = new Date().toISOString();
    const isAll = question.since?.split(".")[0] !== epoch;
    await new Promise((go) => setTimeout(go, way));
    server.open--;
    if (trouble) throw trouble();
    return {
      ...{ mark: `${epoch}.${version}`, isAll, time, from: server.from },
      me: { id: "0xada", name: "Ada", role: "ADMIN" },
      publication: isAll ? ({ id: "p", revision: 1 } as never) : null,
      around: isAll ? ({} as never) : null,
      posts: isAll || question.since !== `${epoch}.${version}` ? posts : [],
      ...{ gone: [], here: [] },
    };
  }
  const seen = { hidden: isHidden, back: () => {}, offline: () => {} };
  const changed = vi.fn();
  const watch = createWatch({
    ...{ address: "0xada", ask, changed, now: Date.now },
    clock: createServerClock(Date.now),
    explain: (error) =>
      Promise.resolve<Closed>(
        error instanceof SignedOut
          ? { status: "signed-out" }
          : { status: "failed", message: (error as Error).message },
      ),
    attention: {
      isHidden: () => seen.hidden,
      subscribe(back, offline) {
        Object.assign(seen, { back, offline });
        return () => undefined;
      },
    },
  });
  const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const until = (ms = 60_000) => Date.now() + ms;
  return { server, watch, seen, changed, wait, until };
}

describe("asking", () => {
  it("begins once somebody looks, and ends with it", async () => {
    const { server, watch, wait } = setting();
    await wait(10_000);
    expect(server.questions).toHaveLength(0);
    watch.look(true);
    await wait(50);
    expect(watch.copy()?.posts.get("one")).toBe(server.posts[0]);
    await wait(9000);
    expect(server.questions).toHaveLength(4);
    expect(server.questions[1].since).toBe("a.1");
    watch.look(false);
    await wait(60_000);
    expect(server.questions).toHaveLength(4);
  });

  it("is rarer in a page that nobody looks at, and at once when they are back", async () => {
    const { server, watch, seen, wait } = setting({ isHidden: true });
    watch.look(true);
    await wait(61_000);
    expect(server.questions).toHaveLength(3);
    seen.hidden = false;
    seen.back();
    await wait(50);
    expect(server.questions).toHaveLength(4);
  });
});

describe("whoever waits for the copy", () => {
  it("gets what was said until then, not what was on its way already", async () => {
    const { server, watch, wait, until } = setting({ way: 100 });
    watch.look(true);
    // The first question has its answer by now, but it isn't here yet.
    await wait(150);
    server.version = 2;
    server.posts = [post("one", 2)];
    let isIn = false;
    const fresh = watch.fresh(until()).then(() => (isIn = true));
    await wait(60);
    expect(isIn).toBe(false);
    await wait(200);
    await fresh;
    expect(watch.copy()?.posts.get("one")?.revision).toBe(2);
    expect(server.questions).toHaveLength(2);
  });

  it("shares a question with others", async () => {
    const { server, watch, wait, until } = setting();
    watch.look(true);
    await wait(50);
    const all = Array.from({ length: 5 }, () => watch.fresh(until()));
    await wait(50);
    await Promise.all(all);
    expect(server.questions).toHaveLength(2);
  });

  it("waits through a failure, but not for ever", async () => {
    const { server, watch, wait, until } = setting();
    watch.look(true);
    await wait(50);
    server.trouble = () => new NoAnswer("");
    const [patient, other] = [watch.fresh(until()), watch.fresh(until(5000))];
    const end = other.catch((error: unknown) => error);
    await wait(5000);
    expect(await end).toBeInstanceOf(NoAnswer);
    server.trouble = null;
    await wait(3000);
    await patient;
    // Never without a pause.
    const times = server.questions.map(({ at }) => at);
    const pauses = times.slice(2).map((at, index) => at - times[index + 1]);
    expect(Math.min(...pauses)).toBeGreaterThan(700);
  });
});

describe("what passes", () => {
  it.each([
    ["no answer", () => new NoAnswer("")],
    ["a sign-in that Renown can't confirm", () => new NotLetIn("")],
    ["a Switchboard that has just started", () => new Refused("", "NOT_READY")],
    ["a mistake of the Switchboard", () => new Refused("", "FAILED")],
  ])("leaves the copy where it is: %s", async (_, trouble) => {
    const { server, watch, wait } = setting();
    watch.look(true);
    await wait(50);
    const before = watch.copy();
    server.trouble = trouble;
    await wait(45_000);
    expect(watch.copy()).toBe(before);
    expect(watch.closed()).toBeNull();
    expect(watch.isOnline()).toBe(false);
    // No answer is no reason to go, however long it takes.
    const { length } = server.questions;
    expect(length).toBeLessThan(12);
    server.trouble = null;
    await wait(20_000);
    expect(watch.isOnline()).toBe(true);
    expect(watch.closed()).toBeNull();
  });

  it("no connection for an hour, neither", async () => {
    const { server, watch, wait, seen } = setting();
    watch.look(true);
    await wait(50);
    server.trouble = () => new NoAnswer("");
    await wait(3_600_000);
    expect(watch.copy()).not.toBeNull();
    server.trouble = null;
    seen.back();
    await wait(600);
    expect(watch.isOnline()).toBe(true);
  });

  it("a restart, and draws nothing again that is the same", async () => {
    const { server, watch, wait } = setting();
    server.posts = [post("one"), post("two")];
    watch.look(true);
    await wait(50);
    const before = watch.copy()!;
    Object.assign(server, { epoch: "b", version: 1 });
    server.posts = [post("one"), post("two", 2)];
    await wait(3000);
    const after = watch.copy()!;
    expect(after.posts.get("one")).toBe(before.posts.get("one"));
    expect(after.posts.get("two")?.revision).toBe(2);
    expect(after.publication).toBe(before.publication);
    server.epoch = "c";
    await wait(3000);
    expect(watch.copy()!.posts).toBe(after.posts);
  });
});

describe("what doesn't pass", () => {
  it("takes the copy away, and opens again by itself", async () => {
    const { server, watch, wait, until } = setting();
    watch.look(true);
    await wait(50);
    server.trouble = () => new Refused("Ask an admin.", "NOT_A_MEMBER");
    const end = watch.fresh(until()).catch((error: unknown) => error);
    await wait(100);
    // Asked once more before anybody is told.
    expect(watch.copy()).not.toBeNull();
    expect(watch.isOnline()).toBe(true);
    await wait(3000);
    expect(await end).toMatchObject({ code: "NOT_A_MEMBER" });
    expect(watch.copy()).toBeNull();
    expect(watch.closed()).toMatchObject({ message: "Ask an admin." });
    const { length } = server.questions;
    await wait(60_000);
    expect(server.questions.length - length).toBeLessThanOrEqual(5);
    server.trouble = null;
    await wait(15_000);
    expect(watch.closed()).toBeNull();
    expect(watch.copy()).not.toBeNull();
  });

  it("is a no that lasts a minute", async () => {
    const { server, watch, wait } = setting();
    watch.look(true);
    await wait(50);
    server.trouble = () => new NotLetIn("");
    await wait(80_000);
    expect(watch.copy()).toBeNull();
    expect(watch.closed()).not.toBeNull();
  });

  it("is told soon to somebody who has nothing before them yet", async () => {
    const { server, watch, wait } = setting();
    server.trouble = () => new NoAnswer("Nobody there");
    watch.look(true);
    await wait(2000);
    expect(watch.closed()).toMatchObject({ message: "Nobody there" });
  });

  it("is somebody else at the same browser: they see nothing", async () => {
    const { server, watch, wait } = setting();
    watch.look(true);
    await wait(50);
    server.trouble = () => new SignedOut("");
    await wait(3100);
    expect(watch.copy()).toBeNull();
    expect(watch.closed()).toEqual({ status: "signed-out" });
    const { length } = server.questions;
    await wait(120_000);
    expect(server.questions).toHaveLength(length);
  });
});

it("asks for older posts until it has them, and then no more", async () => {
  const { server, watch, wait, until } = setting();
  server.from = "2026-12-15T00:00:00.000Z";
  watch.look(true);
  await wait(50);
  const older = watch.older(Date.parse("2026-10-01T00:00:00Z"), until());
  await wait(30);
  // At most so many at once.
  server.from = "2026-11-15T00:00:00.000Z";
  await wait(50);
  server.from = "2026-10-01T00:00:00.000Z";
  await wait(100);
  await older;
  const asked = server.questions.slice(1).map((question) => question.from);
  expect(new Set(asked)).toEqual(new Set(["2026-10-01T00:00:00.000Z"]));
  expect(asked.length).toBeGreaterThan(1);
  await wait(3000);
  expect(server.questions.at(-1)?.from).toBeUndefined();
});
