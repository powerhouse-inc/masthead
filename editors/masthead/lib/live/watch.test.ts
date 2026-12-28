import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PagePost, RoomAnswer } from "../../../../lib/page-copy.js";
import { explainWith, type Closed } from "./closed.js";
import { NoAnswer, NotLetIn, Refused, SignedOut } from "./errors.js";
import { WHO } from "./queries.js";
import { createServerClock } from "./server-clock.js";
import { createWatch, type Question } from "./watch.js";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") });
  // Pauses of the usual length.
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const post = (id: string, revision = 1): PagePost =>
  ({ id, revision, changedAt: `r${revision}`, outside: [] }) as never;

/** A server with a number that goes up, and a page that watches it. */
function setting({
  way = 20,
  isHidden = false,
  keeping = undefined as Parameters<typeof createWatch>[0]["keeping"],
  explain = undefined as
    | Parameters<typeof createWatch>[0]["explain"]
    | undefined,
} = {}) {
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
    const { trouble, epoch, version, posts, from } = server;
    // What is said now has all that was so until now.
    const time = new Date().toISOString();
    const isAll = question.since?.split(".")[0] !== epoch;
    await new Promise((go) => setTimeout(go, way));
    server.open--;
    if (trouble) throw trouble();
    return {
      ...{ mark: `${epoch}.${version}`, isAll, time, from },
      me: { id: "0xada", name: "Ada", role: "ADMIN" },
      publication: isAll ? ({ id: "p", revision: 1 } as never) : null,
      around: isAll ? ({} as never) : null,
      posts: isAll || question.since !== `${epoch}.${version}` ? posts : [],
      ...{ gone: [], here: [] },
    };
  }
  const seen = { hidden: isHidden, back: () => {}, offline: () => {} };
  const changed = vi.fn();
  const recheck = vi.fn(() => Promise.resolve());
  const watch = createWatch({
    recheck,
    ...{ address: "0xada", ask, changed, now: Date.now, keeping },
    clock: createServerClock(Date.now),
    explain:
      explain ??
      ((error) =>
        Promise.resolve<Closed>(
          error instanceof SignedOut || error instanceof NotLetIn
            ? { status: "signed-out" }
            : { status: "failed", message: (error as Error).message },
        )),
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
  return { server, watch, seen, changed, recheck, wait, until };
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

describe("until there is news", () => {
  it("a copy says from when it is, after a connection that was lost", async () => {
    const { server, watch, seen, wait } = setting();
    watch.look(true);
    await wait(50);
    expect(watch.isConfirmed()).toBe(true);
    const last = Date.now();
    await wait(1000);
    seen.offline();
    expect(watch.isOnline()).toBe(false);
    expect(watch.isConfirmed()).toBe(false);
    expect(Math.abs(watch.asOf()! - last)).toBeLessThan(100);
    server.trouble = () => new NoAnswer("");
    await wait(60_000);
    expect(watch.isConfirmed()).toBe(false);
    expect(Math.abs(watch.asOf()! - last)).toBeLessThan(100);
    server.trouble = null;
    seen.back();
    expect(watch.isConfirmed()).toBe(false);
    await wait(600);
    expect(watch.isConfirmed()).toBe(true);
    expect(watch.asOf()).toBeNull();
  });

  it("nobody who comes back to the page takes it for a new one", async () => {
    const { watch, seen, changed, wait } = setting({ isHidden: true });
    watch.look(true);
    await wait(20_000);
    expect(watch.isConfirmed()).toBe(true);
    changed.mockClear();
    seen.hidden = false;
    seen.back();
    expect(watch.isConfirmed()).toBe(false);
    expect(watch.isOnline()).toBe(true);
    expect(changed).toHaveBeenCalled();
    await wait(50);
    expect(watch.isConfirmed()).toBe(true);
    // A look at another window changes nothing.
    seen.back();
    expect(watch.isConfirmed()).toBe(true);
  });

  it("nobody whose computer has slept does, either", async () => {
    const { watch, wait } = setting({ way: 1000 });
    watch.look(true);
    await wait(2500);
    expect(watch.isConfirmed()).toBe(true);
    // No timer runs meanwhile, and no event tells of it.
    vi.setSystemTime(Date.now() + 3_600_000);
    await wait(1000);
    expect(watch.isConfirmed()).toBe(false);
    await wait(2100);
    expect(watch.isConfirmed()).toBe(true);
  });

  it("nor somebody who opens a publication again in the same tab", async () => {
    const { watch, wait } = setting();
    watch.look(true);
    await wait(50);
    watch.look(false);
    await wait(60_000);
    watch.look(true);
    expect(watch.copy()).not.toBeNull();
    expect(watch.isConfirmed()).toBe(false);
    await wait(50);
    expect(watch.isConfirmed()).toBe(true);
  });

  it("a slow answer to an earlier visit's copy isn't being offline", async () => {
    const kept = setting();
    kept.watch.look(true);
    await kept.wait(50);
    const copy = kept.watch.copy()!;
    kept.watch.look(false);
    const time = Date.now() - 86_400_000;
    const { watch, wait } = setting({
      way: 4000,
      keeping: {
        load: () => Promise.resolve({ copy, time, offset: 0 }),
        save: () => undefined,
        forget: () => Promise.resolve(),
      },
    });
    watch.look(true);
    await wait(7000);
    expect(watch.asOf()).toBe(time);
    expect(watch.isOnline()).toBe(true);
    await wait(2000);
    expect(watch.isConfirmed()).toBe(true);
  });
});

it("a closed page gets no copy from an answer that comes later", async () => {
  const { watch, wait } = setting({ way: 100 });
  watch.look(true);
  await wait(150);
  watch.forget();
  await wait(500);
  expect(watch.copy()).toBeNull();
  expect(watch.closed()).toEqual({ status: "signed-out" });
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
  ])("leaves the copy where it is: %s", async (_, trouble) => {
    const { server, watch, wait } = setting();
    watch.look(true);
    await wait(50);
    const before = watch.copy();
    server.trouble = trouble;
    // As long as it takes: it is no reason to take the page away.
    await wait(600_000);
    expect(watch.copy()).toBe(before);
    expect(watch.closed()).toBeNull();
    expect(watch.isOnline()).toBe(false);
    expect(server.questions.length).toBeLessThan(60);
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

describe("a no that says nothing about the person", () => {
  it.each(["DRIVE_OPEN", "DRIVE_LINKED", "NOT_SET_UP", "FAILED"])(
    "is an answer, so the page stays and is online: %s",
    async (code) => {
      const { server, watch, wait, until } = setting();
      watch.look(true);
      await wait(50);
      const before = watch.copy();
      server.trouble = () => new Refused("Close it.", code);
      await wait(600_000);
      expect(watch.copy()).toBe(before);
      expect(watch.isOnline()).toBe(true);
      expect(watch.trouble()).toBe("Close it.");
      // Whoever waits for the copy hears the reason, and not after a minute.
      const waiting = expect(watch.fresh(until())).rejects.toThrow("Close it.");
      await wait(20_000);
      await waiting;
      server.trouble = null;
      await wait(20_000);
      expect(watch.trouble()).toBeNull();
    },
  );
});

describe("a trouble that lasts", () => {
  it("is told, while the page stays", async () => {
    const { server, watch, wait } = setting();
    watch.look(true);
    await wait(50);
    server.trouble = () => new Refused("Masthead is starting.", "NOT_READY");
    await wait(5000);
    expect(watch.trouble()).toBeNull();
    await wait(20_000);
    expect(watch.trouble()).toBe("Masthead is starting.");
    server.trouble = null;
    await wait(20_000);
    expect(watch.trouble()).toBeNull();
  });

  it("has Renown asked whether the sign-in still counts, now and then", async () => {
    const { server, watch, recheck, wait } = setting();
    watch.look(true);
    await wait(50);
    server.trouble = () => new NotLetIn("");
    await wait(14_000);
    expect(recheck).not.toHaveBeenCalled();
    await wait(300_000);
    expect(recheck.mock.calls.length).toBeGreaterThan(2);
    expect(recheck.mock.calls.length).toBeLessThan(7);
    expect(watch.copy()).not.toBeNull();
    expect(watch.trouble()).toMatch(/can’t check your sign-in/);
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
  await wait(10);
  // At most so many at once.
  server.from = "2026-11-15T00:00:00.000Z";
  await wait(40);
  server.from = "2026-10-01T00:00:00.000Z";
  await wait(100);
  await older;
  const asked = server.questions.slice(1).map((question) => question.from);
  expect(new Set(asked)).toEqual(new Set(["2026-10-01T00:00:00.000Z"]));
  expect(asked.length).toBeGreaterThan(1);
  await wait(3000);
  expect(server.questions.at(-1)?.from).toBeUndefined();
});

it("shows after a restart only what goes as far back as before", async () => {
  const { server, watch, wait, until } = setting();
  const old = post("old");
  server.from = "2026-12-15T00:00:00.000Z";
  watch.look(true);
  await wait(50);
  server.from = "2026-10-01T00:00:00.000Z";
  server.posts = [post("one"), old];
  server.version = 2;
  const older = watch.older(Date.parse("2026-10-01T00:00:00Z"), until());
  await wait(100);
  await older;
  expect(watch.copy()?.posts.size).toBe(2);
  const { length } = server.questions;

  // It gives a part of the older ones at once, and then the rest.
  Object.assign(server, { epoch: "b", from: "2026-11-15T00:00:00.000Z" });
  server.posts = [post("one", 2)];
  // The first answer is on its way.
  await wait(2930);
  const sizes = new Set<number>();
  const look = setInterval(() => sizes.add(watch.copy()!.posts.size), 5);
  server.version = 3;
  server.from = "2026-10-01T00:00:00.000Z";
  server.posts = [post("one", 2), old];
  await wait(200);
  clearInterval(look);
  expect(sizes).toEqual(new Set([2]));
  expect(watch.copy()?.posts.get("one")?.revision).toBe(2);
  const asked = server.questions.slice(length).map((question) => question.from);
  expect(asked).toEqual([undefined, "2026-10-01T00:00:00.000Z"]);
});

describe("while there is no publication yet", () => {
  async function unmade() {
    const other = { isLost: false };
    const call = (query: string) =>
      other.isLost
        ? Promise.reject(new NoAnswer(""))
        : Promise.resolve(
            query === WHO ? { mayCreate: true, reason: null } : "",
          );
    const page = setting({
      explain: explainWith({ call } as never, Date.now),
    });
    const notSetUp = () => new Refused("Not set up.", "NOT_SET_UP");
    page.server.trouble = notSetUp;
    page.watch.look(true);
    await page.wait(50);
    expect(page.watch.closed()?.status).toBe("no-publication");
    return { ...page, other, notSetUp };
  }

  it.each([
    ["who the person is", null],
    ["the room, twice and more", () => new NoAnswer("")],
    ["what time it is", () => new NotLetIn("")],
  ])("a lost answer to %s leaves the form", async (_, trouble) => {
    const { server, watch, other, notSetUp, wait } = await unmade();
    other.isLost = true;
    server.trouble = trouble ?? notSetUp;
    for (let i = 0; i < 100; i++) {
      await wait(1000);
      expect(watch.closed()?.status).toBe("no-publication");
    }
  });

  it("another real answer takes its place", async () => {
    const { server, watch, wait } = await unmade();
    server.trouble = () => new Refused("Close it.", "DRIVE_OPEN");
    await wait(20_000);
    expect(watch.closed()).toEqual({ status: "failed", message: "Close it." });
  });
});

it("an answer from before the computer slept is doubted when asked", async () => {
  const { watch, wait } = setting();
  watch.look(true);
  await wait(50);
  watch.doubtOld();
  expect(watch.isConfirmed()).toBe(true);
  vi.setSystemTime(Date.now() + 3_600_000);
  watch.doubtOld();
  expect(watch.isConfirmed()).toBe(false);
});
