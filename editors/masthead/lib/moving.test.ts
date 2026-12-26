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
/** Who lies where, if anybody. */
let there: Record<string, string>;
let clock: number;
let answer: (isDone: boolean) => void;
let dropped: string[];
let told: string[];
let refused: string[];
let mover: Mover;

const rules = (here = { ...there }, shut = closed): MoveRules => ({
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
          says: here[key] ? `Swaps with ${here[key]}.` : "Fine.",
          why: shut === key ? "It is closed." : null,
          isHome: home === key,
        }
      : null,
  news: (_, key) =>
    here[key] ? `${here[key]} has just come here.` : "It is free now.",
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
  there = {};
  clock = 10_000;
  dropped = [];
  told = [];
  refused = [];
  mover = createMover(
    rules(),
    {
      tell: (text) => told.push(text),
      refuse: (text) => refused.push(text),
    },
    () => clock,
  );
});

/** Somebody else puts something there, and the screen hears of it. */
function comes(who: string, key: string) {
  there = { [key]: who };
  mover.follow(rules());
}

const settled = () => new Promise((resolve) => setTimeout(resolve));

describe("choosing with the keys", () => {
  it("picks up, steps and drops, and says each step", async () => {
    expect(mover.pickUp("a", "choose")).toBe(true);
    expect(mover.held()).toMatchObject({
      id: "a",
      how: "choose",
      aim: "left",
    });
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
    expect(told.at(-1)).toBe("It is closed.");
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
    mover.follow(rules());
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

describe("an offer that changes under the hand", () => {
  it("is told again, with what has changed", () => {
    mover.pickUp("a", "choose");
    mover.step("right");
    mover.step("right");
    comes("Bo", "right");
    expect(told.at(-1)).toBe("Bo has just come here. right. Swaps with Bo.");
    expect(mover.held()?.news).toBe("Bo has just come here.");
    const count = told.length;
    // Nothing new, or something new elsewhere.
    mover.follow(rules());
    there = { ...there, left: "Cy" };
    mover.follow(rules());
    expect(told).toHaveLength(count);
  });

  it("isn't taken up by a key that was meant for the one before", async () => {
    mover.pickUp("a", "choose");
    mover.aimAt("right");
    clock += 5000;
    comes("Bo", "right");
    clock += 900;
    await mover.drop();
    expect(dropped).toEqual([]);
    expect(mover.held()).toEqual({
      id: "a",
      how: "choose",
      aim: "right",
      pointed: null,
      news: "Bo has just come here.",
    });
    // Now that they have had the time to see it, it counts.
    clock += 200;
    void mover.drop();
    expect(dropped).toEqual(["a right"]);
  });

  it("stays in the hand after a drag, to be dropped on purpose", async () => {
    mover.pickUp("a", "drag");
    mover.aimAt("right");
    comes("Bo", "right");
    clock += 300;
    await mover.drop();
    expect(dropped).toEqual([]);
    expect(mover.held()).toMatchObject({ how: "choose", aim: "right" });
    expect(mover.held()?.news).toBe("Bo has just come here.");
    expect(told.at(-1)).toContain("Bo has just come here.");
  });

  it("counts for a place that is pressed, too, and not only for the aim", async () => {
    mover.pickUp("a", "choose");
    comes("Bo", "right");
    clock += 300;
    await mover.drop("right");
    expect(dropped).toEqual([]);
    expect(mover.held()).toMatchObject({
      aim: "right",
      news: "Bo has just come here.",
    });
  });

  it("is forgotten once one aims elsewhere", () => {
    mover.pickUp("a", "choose");
    mover.aimAt("right");
    comes("Bo", "right");
    mover.aimAt("left");
    expect(mover.held()?.news).toBeNull();
  });

  it("doesn't stop a drop on another place, or one that says the same", async () => {
    mover.pickUp("a", "choose");
    comes("Bo", "left");
    void mover.drop("right");
    expect(dropped).toEqual(["a right"]);
    await settled();
  });

  it("needs no news where the reason says it all", async () => {
    mover.pickUp("a", "choose");
    mover.aimAt("right");
    closed = "right";
    mover.follow({ ...rules(), news: () => null });
    expect(told.at(-1)).toBe("right. It is closed.");
    expect(mover.held()?.news).toBeNull();
    // Not even then does a drop go through that nobody could expect.
    closed = null;
    there = { right: "Bo" };
    mover.follow({ ...rules(), news: () => null });
    await mover.drop();
    expect(dropped).toEqual([]);
  });

  it("has words for a screen that brings none", () => {
    const { news: _, ...plain } = rules();
    mover.follow(plain);
    mover.pickUp("a", "choose");
    mover.aimAt("right");
    there = { right: "Bo" };
    const { news: __, ...next } = rules();
    mover.follow(next);
    expect(mover.held()?.news).toBe("This has just changed.");
  });
});

describe("a pointer over a place", () => {
  it("shows what a click would do there, and chooses nothing", async () => {
    mover.pickUp("a", "choose");
    mover.aimAt("right");
    const count = told.length;
    mover.pointAt("left");
    expect(mover.held()).toMatchObject({ aim: "right", pointed: "left" });
    // Whoever hears it uses no pointer.
    expect(told).toHaveLength(count);
    mover.pointAt(null);
    expect(mover.held()).toMatchObject({ aim: "right", pointed: null });
    mover.pointAt("left");
    void mover.drop();
    expect(dropped).toEqual(["a right"]);
    await settled();
  });

  it("gives way to the keys", () => {
    mover.pickUp("a", "choose");
    mover.pointAt("right");
    mover.step("right");
    expect(mover.held()).toMatchObject({ aim: "middle", pointed: null });
  });

  it("counts once it is clicked", async () => {
    mover.pickUp("a", "choose");
    mover.pointAt("right");
    void mover.drop("right");
    expect(dropped).toEqual(["a right"]);
    await settled();
  });

  it("is the aim itself in a drag", () => {
    mover.pickUp("a", "drag");
    mover.pointAt("right");
    expect(mover.held()).toMatchObject({ aim: null, pointed: null });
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
