import type { Action } from "document-model";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoAnswer, NeverSent, Refused, SignedOut } from "./errors.js";
import { createSender, untilAnswered, type Change } from "./sending.js";
import { createServerClock } from "./server-clock.js";

beforeEach(() => vi.useFakeTimers({ now: Date.parse("2027-01-12T09:00:00Z") }));
afterEach(() => vi.useRealTimers());

const DONE = { contentRevision: 2, madeOn: 1 } as Change;
const comment = (id: string) => ({ type: "ADD_COMMENT", input: { id } });

/** The door as it is behind `mastheadSend`, for one post. */
function setting({ off = 0 } = {}) {
  const now = () => Date.now() + off;
  const door = {
    changedAt: Date.now() - 5000,
    /** What the page knows of that. */
    seenAt: Date.now() - 5000,
    sent: [] as Action[][],
    /** What happens to each call, in this order, before the door sees it. */
    ways: [] as ("lost" | "answer lost" | "slow" | (() => Error))[],
    isThere: true,
    in: new Map<string, string>(),
  };
  const clock = createServerClock(now);
  clock.hear(new Date(Date.now()).toISOString(), 0);
  let isIn = true;
  const late = () =>
    new Refused("Set the clock.", "CLOCK", {
      time: new Date().toISOString(),
      after: new Date(door.changedAt).toISOString(),
    });
  async function call(_: string, variables: object) {
    const { actions } = variables as { actions: Action[] };
    door.sent.push(actions);
    const way = door.ways.shift();
    await Promise.resolve();
    if (way === "lost") throw new NoAnswer("");
    if (typeof way === "function") throw way();
    const isAgain = actions.every(({ id }) => door.in.has(id));
    if (!isAgain) {
      const dates = actions.map((one) => Date.parse(one.timestampUtcMs));
      const [first] = dates;
      if (
        first <= door.changedAt ||
        first < Date.now() - 60_000 ||
        dates.at(-1)! > Date.now() + 100
      ) {
        throw late();
      }
      door.changedAt = dates.at(-1)!;
      for (const { id, timestampUtcMs } of actions) {
        door.in.set(id, timestampUtcMs);
      }
    }
    if (way === "answer lost") throw new NoAnswer("");
    return DONE;
  }
  const watch = {
    copy: () => ({
      posts: new Map([
        ["p", { changedAt: new Date(door.seenAt).toISOString() }],
      ]),
    }),
    lost: vi.fn(),
    fresh: async (until: number) => {
      while (!door.isThere) {
        if (now() >= until) throw new NoAnswer("");
        await new Promise((go) => setTimeout(go, 1000));
      }
    },
  };
  const api = {
    call,
    desk: {
      sign: (_: string, actions: Action[]) =>
        Promise.resolve(isIn ? actions : null),
    },
  };
  const send = createSender({ api, watch, clock, now } as never);
  return {
    ...{ door, watch, now },
    signOut: () => (isIn = false),
    send: (...ids: string[]) => send("p", ids.map(comment), {}, now() + 60_000),
  };
}
const endOf = (task: Promise<unknown>) => task.catch((error: unknown) => error);

describe("dates", () => {
  it.each([0, 240_000, -240_000, 3_600_000])(
    "go by the server's clock, though this one is off by %d ms",
    async (off) => {
      const { door, send } = setting({ off });
      await send("a", "b");
      expect(door.sent).toHaveLength(1);
      const [a, b] = door.sent[0];
      expect(Date.parse(a.timestampUtcMs)).toBe(Date.now() - 250);
      expect(Date.parse(b.timestampUtcMs)).toBe(Date.now() - 249);
      expect((a.input as { at: string }).at).toBe(a.timestampUtcMs);
    },
  );

  it("come after what others did a moment ago", async () => {
    const { door, send } = setting();
    door.changedAt = door.seenAt = Date.now() - 100;
    await send("a");
    expect(Date.parse(door.sent[0][0].timestampUtcMs)).toBe(Date.now() - 99);
  });

  it("are the only thing that changes when it is signed again", async () => {
    const { door, send } = setting();
    // Somebody else was faster, with a clock that is a little ahead.
    door.changedAt = Date.now() + 90;
    const sent = send("a", "b");
    await vi.advanceTimersByTimeAsync(1000);
    await sent;
    expect(door.sent).toHaveLength(2);
    const plain = (actions: Action[]) =>
      actions.map(({ id, type, input }) => ({
        ...{ id, type },
        input: { ...(input as object), at: null },
      }));
    expect(plain(door.sent.at(-1)!)).toEqual(plain(door.sent[0]));
  });

  it("aren't tried again if the server's clock was put back", async () => {
    const { door, send } = setting();
    door.changedAt = Date.now() + 40_000;
    expect(await endOf(send("a"))).toMatchObject({ code: "CLOCK" });
    expect(door.sent).toHaveLength(1);
  });
});

describe("without an answer", () => {
  it("the very same goes again, and counts once", async () => {
    const { door, watch, send } = setting();
    door.ways = ["answer lost", "lost", "answer lost"];
    await expect(send("a")).resolves.toBe(DONE);
    expect(door.sent).toHaveLength(4);
    for (const actions of door.sent) expect(actions).toBe(door.sent[0]);
    expect(door.in.size).toBe(1);
    expect(watch.lost).toHaveBeenCalledTimes(3);
  });

  it.each([
    ...["NOT_A_MEMBER", "POST_NOT_FOUND", "FORBIDDEN", "BUSY", "FAILED"],
    "INTERNAL_SERVER_ERROR",
  ])("the very same goes again, also after a no: %s", async (code) => {
    const { door, send } = setting();
    const no = () => new Refused("No.", code);
    door.ways = ["answer lost", no, "answer lost", no, no];
    const sent = send("a");
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(sent).resolves.toBe(DONE);
    expect(door.sent).toHaveLength(6);
    for (const actions of door.sent) expect(actions).toBe(door.sent[0]);
    expect(door.in.size).toBe(1);
  });

  it("a no that stays doesn’t say that nothing was done", async () => {
    const { door, send } = setting();
    const no = () => new Refused("No.", "POST_NOT_FOUND");
    door.ways = ["answer lost", ...Array.from({ length: 90 }, () => no)];
    const end = endOf(send("a"));
    await vi.advanceTimersByTimeAsync(62_000);
    expect(await end).toBeInstanceOf(NoAnswer);
    for (const actions of door.sent) expect(actions).toBe(door.sent[0]);
  });

  it("a no to the first one is asked about once more, and then told", async () => {
    const { door, send } = setting();
    const no = () => new Refused("No.", "NOT_A_MEMBER");
    door.ways = [no, no];
    expect(await endOf(send("a"))).toMatchObject({ code: "NOT_A_MEMBER" });
    expect(door.sent).toHaveLength(2);
    expect(door.sent[1]).toBe(door.sent[0]);
  });

  it("nothing knocks while nobody is there, and it ends after a minute", async () => {
    const { door, send } = setting();
    door.ways = ["lost"];
    door.isThere = false;
    const end = endOf(send("a"));
    // The second one waits for the first, and has never left.
    const other = endOf(send("b"));
    await vi.advanceTimersByTimeAsync(62_000);
    expect(await end).toBeInstanceOf(NoAnswer);
    expect(await other).toBeInstanceOf(NeverSent);
    expect(door.sent).toHaveLength(1);
  });
});

it("a slow service that fails at once is asked less and less often", async () => {
  const watch = { lost: vi.fn(), wake: vi.fn(), fresh: async () => {} };
  const call = vi.fn(() => Promise.reject(new NoAnswer("")));
  const end = endOf(
    untilAnswered(
      { watch, now: Date.now },
      Date.now() + 60_000,
      call,
      60_000,
    ),
  );
  await vi.advanceTimersByTimeAsync(61_000);
  expect(await end).toBeInstanceOf(NoAnswer);
  expect(call.mock.calls.length).toBeGreaterThan(3);
  expect(call.mock.calls.length).toBeLessThan(10);
});

it("sends one after the other, in the order in which they were done", async () => {
  const { door, send } = setting();
  door.ways = ["answer lost"];
  await Promise.all([send("a"), send("b"), send("c")]);
  const ids = door.sent.map(([{ input }]) => (input as { id: string }).id);
  expect(ids).toEqual(["a", "a", "b", "c"]);
});

it("signs nothing for somebody who has gone", async () => {
  const { door, send, signOut } = setting();
  signOut();
  expect(await endOf(send("a"))).toBeInstanceOf(SignedOut);
  expect(door.sent).toHaveLength(0);
});
