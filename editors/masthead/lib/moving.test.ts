import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMover,
  type Arrow,
  type Mover,
  type MoveRules,
} from "./moving.js";

/** Three places in a row, the second closed, and things that lie on them. */
const ROW = ["left", "middle", "right"];

let locked: string | null;
let closed: string | null;
let home: string | null;
let answer: (isDone: boolean) => void;
let dropped: string[];
let told: string[];
let refused: string[];
let mover: Mover;

const rules = (): MoveRules => ({
  nameOf: (id) => id.toUpperCase(),
  whyNot: (id) => (locked === id ? "It is locked." : null),
  startOf: () => ROW[0],
  nowhere: "There is nowhere to go.",
  next(_, from, arrow: Arrow) {
    const step = arrow === "right" ? 1 : arrow === "left" ? -1 : 0;
    return step === 0 ? null : (ROW[ROW.indexOf(from) + step] ?? null);
  },
  target: (_, key) =>
    ROW.includes(key)
      ? {
          key,
          verb: "Here",
          place: key,
          says: "Fine.",
          why: closed === key ? "It is closed." : null,
          isHome: home === key,
        }
      : null,
  drop(id, key) {
    dropped.push(`${id} ${key}`);
    return new Promise((resolve) => {
      answer = resolve;
    });
  },
});

beforeEach(() => {
  locked = null;
  closed = "middle";
  home = null;
  dropped = [];
  told = [];
  refused = [];
  mover = createMover(rules(), {
    tell: (text) => told.push(text),
    refuse: (text) => refused.push(text),
  });
});

const settled = () => new Promise((resolve) => setTimeout(resolve));

describe("choosing with the keys", () => {
  it("picks up, steps and drops, and says each step", async () => {
    expect(mover.pickUp("a", "choose")).toBe(true);
    expect(mover.held()).toEqual({ id: "a", how: "choose", aim: "left" });
    mover.step("right");
    mover.step("right");
    expect(told.slice(1)).toEqual(["middle. It is closed.", "right. Fine."]);
    expect(told[0]).toMatch(/^Moving “A”\. left\. Fine\. .*Enter.*Escape/);
    void mover.drop();
    expect(dropped).toEqual(["a right"]);
    expect(mover.held()).toBeNull();
    expect(mover.landing("a")).toBe("right");
    expect([mover.isTaking("right"), mover.isTaking("left")]).toEqual([
      true,
      false,
    ]);
    answer(true);
    await settled();
    expect(mover.landing("a")).toBeNull();
    expect(mover.landed()).toEqual({ id: "a", key: "right" });
  });

  it("says why a place is closed, and goes on", async () => {
    mover.pickUp("a", "choose");
    mover.step("right");
    await mover.drop();
    expect(refused).toEqual(["It is closed."]);
    expect(dropped).toEqual([]);
    expect(mover.held()?.aim).toBe("middle");
  });

  it("stops at the end of the row", () => {
    mover.pickUp("a", "choose");
    mover.step("left");
    expect(mover.held()?.aim).toBe("left");
    expect(told.at(-1)).toBe("There is nothing further that way.");
  });

  it("lets go without a change", () => {
    mover.pickUp("a", "choose");
    mover.cancel();
    expect(mover.held()).toBeNull();
    expect(dropped).toEqual([]);
    expect(told.at(-1)).toBe("“A” stays where it was.");
  });
});

it("changes nothing where it is already", async () => {
  home = "left";
  for (const how of ["choose", "drag"] as const) {
    mover.pickUp("a", how);
    mover.aimAt("left");
    await mover.drop();
    expect(mover.held()).toBeNull();
    expect(dropped).toEqual([]);
    expect(refused).toEqual([]);
    expect(told.at(-1)).toBe("“A” stays where it was.");
  }
});

describe("dragging", () => {
  it("has no aim until it is over a place, and ends beside one", async () => {
    mover.pickUp("a", "drag");
    expect(mover.held()?.aim).toBeNull();
    mover.aimAt("right");
    mover.aimAt(null);
    await mover.drop();
    expect(mover.held()).toBeNull();
    expect(dropped).toEqual([]);
  });

  it("ends on a closed place, with the reason", async () => {
    mover.pickUp("a", "drag");
    mover.aimAt("middle");
    await mover.drop();
    expect(mover.held()).toBeNull();
    expect(refused).toEqual(["It is closed."]);
    expect(dropped).toEqual([]);
  });
});

describe("what others do meanwhile", () => {
  it("counts at the moment of the drop", async () => {
    mover.pickUp("a", "drag");
    mover.aimAt("right");
    closed = "right";
    await mover.drop();
    expect(refused).toEqual(["It is closed."]);
  });

  it("ends the move of what can't be moved any more", () => {
    mover.pickUp("a", "choose");
    mover.follow(rules());
    expect(mover.held()).not.toBeNull();
    locked = "a";
    mover.follow(rules());
    expect(mover.held()).toBeNull();
    expect(refused).toEqual(["It is locked."]);
  });
});

it("doesn't pick up what is locked or still on its way", async () => {
  locked = "a";
  expect(mover.pickUp("a", "drag")).toBe(false);
  expect(refused).toEqual(["It is locked."]);
  mover.pickUp("b", "choose");
  void mover.drop();
  expect(mover.pickUp("b", "choose")).toBe(false);
  expect(refused.at(-1)).toBe("“B” is being moved already.");
  // Another one can go meanwhile.
  expect(mover.pickUp("c", "choose")).toBe(true);
  answer(false);
  await settled();
  expect(mover.landed()).toBeNull();
  expect(mover.held()?.id).toBe("c");
});

it("tells its listeners, and only when something has changed", () => {
  const listener = vi.fn();
  const stop = mover.subscribe(listener);
  mover.pickUp("a", "drag");
  mover.aimAt("right");
  mover.aimAt("right");
  expect(listener).toHaveBeenCalledTimes(2);
  stop();
  mover.cancel();
  expect(listener).toHaveBeenCalledTimes(2);
});
