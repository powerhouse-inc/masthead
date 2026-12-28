import { FORMAT } from "./kept-copy.js";
import { describe, expect, it, vi } from "vitest";
import type { LiveNewsroom } from "./live-newsroom.js";
import { memoryShelf } from "./shelf.js";
import { createHere, followSignIns, type SignIns } from "./who-is-here.js";

const ADA = "0xada";
const BO = "0xbo";

async function device() {
  const shelf = memoryShelf();
  for (const address of [ADA, BO]) {
    const about = { format: FORMAT, visitedAt: Date.now(), time: 1, offset: 0 };
    await shelf.set({
      [`copy ${address} drive base`]: { posts: "All of them" },
      [`about ${address} drive base`]: about,
    });
  }
  const whose = () =>
    new Set([...shelf.entries.keys()].map((key) => key.split(" ")[1]));
  return { shelf, whose, here: createHere(shelf) };
}
const closed = vi.fn();
const room = () => ({ close: () => void closed() }) as unknown as LiveNewsroom;
const soon = () => new Promise((go) => setTimeout(go, 5));

/** Connect's Renown, which comes a moment after the page. */
function connect() {
  const users = new Set<() => void>();
  const looks = new Set<() => void>();
  const others = new Set<() => void>();
  const state = {
    user: undefined as SignIns["user"],
    renown: undefined as SignIns | undefined,
  };
  const on =
    (all: Set<() => void>) =>
    (listener: () => void): (() => void) => {
      all.add(listener);
      return () => void all.delete(listener);
    };
  const tell = (all: Set<() => void>) => {
    for (const one of all) one();
  };
  return {
    page: {
      find: () => state.renown,
      whenSet: on(looks),
      onStorage: on(others),
    },
    start: (address?: string) => {
      state.user = address === undefined ? undefined : { address };
      state.renown = {
        get user() {
          return state.user;
        },
        on: (_, listener) => on(users)(listener),
      };
      tell(looks);
    },
    turn: (address?: string) => {
      state.user = address === undefined ? undefined : { address };
      tell(users);
    },
    elsewhere: (address?: string) => {
      state.user = address === undefined ? undefined : { address };
      tell(others);
    },
  };
}

describe("copies on the device", () => {
  it("go in the moment of a sign-out, without a Masthead on the screen", async () => {
    const { here, whose } = await device();
    const { page, start, turn } = connect();
    followSignIns(here, page);
    start("0xAda");
    await soon();
    expect(whose()).toEqual(new Set([ADA]));
    turn(undefined);
    await soon();
    expect(whose()).toEqual(new Set());
  });

  it("go at each start, if nobody or somebody else is signed in", async () => {
    for (const [who, left] of [
      [undefined, []],
      [BO, [BO]],
    ] as const) {
      const { here, whose } = await device();
      const { page, start } = connect();
      followSignIns(here, page);
      await soon();
      // Connect doesn't know yet, so nothing is lost by it.
      expect(whose().size).toBe(2);
      start(who);
      await soon();
      expect(whose()).toEqual(new Set(left));
    }
  });

  it("go when another tab signs out, too", async () => {
    const { here, whose } = await device();
    const { page, start, elsewhere } = connect();
    followSignIns(here, page);
    start(ADA);
    elsewhere(undefined);
    await soon();
    expect(whose()).toEqual(new Set());
  });
});

describe("a newsroom", () => {
  it("is the same for one person and publication, and closed with the sign-in", async () => {
    const { here } = await device();
    await here.is(ADA);
    const make = vi.fn(room);
    const at = (driveId: string, address = ADA) =>
      here.newsroom({ address, driveId, base: "base" }, make);
    const first = at("one");
    expect(at("two")).not.toBe(first);
    expect(at("one")).toBe(first);
    expect(make).toHaveBeenCalledTimes(2);
    // News of the same person, such as their picture.
    await here.is("0xAda");
    expect(closed).not.toHaveBeenCalled();
    await here.is(null);
    // Both of them.
    expect(closed).toHaveBeenCalledTimes(2);
    await here.is(ADA);
    expect(at("one")).not.toBe(first);
  });
});
