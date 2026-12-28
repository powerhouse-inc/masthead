import { whyStill } from "./looking.js";
import { stepSeen } from "./revision.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dice as diceOf, type Dice } from "../dev/random-newsroom.js";
import { sampleNewsroom, type Person } from "../dev/sample.js";
import { atDesk, done, refusal, value } from "../dev/testing.js";
import { slotTimes } from "../../../lib/slots.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import type { Arrow } from "./moving.js";
import { roomOf } from "./room.js";
import { plannedSays } from "./said.js";
import { keyOf, NO_SLOT, slotRules, timeOf } from "./moving-slots.js";
import { slotOf } from "./standing.js";
import { DAY, HOUR } from "./time.js";
import { wayBack } from "./way-back.js";

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-26") }));
afterEach(() => void vi.useRealTimers());

const at = (text: string) => Date.parse(`2027-01-${text}:00.000Z`);
const key = (text: string) => keyOf(at(text));

/** What the screen would know at this moment. */
function rulesOf(newsroom: MemoryNewsroom) {
  const ready = newsroom.snapshot();
  const now = Date.now() + ready.offset;
  return slotRules(ready.posts, roomOf(ready), now, whyStill(ready));
}

/** Carries it out, as the screen does. */
function carryOut(newsroom: MemoryNewsroom, id: string, to: string) {
  const { actions, post } = atDesk(
    newsroom,
    newsroom.snapshot().me.id as Person,
  );
  const move = rulesOf(newsroom).moveTo(id, to);
  const timeAt = (one: string) => {
    const slot = slotOf(post(one).state);
    return slot === null ? null : new Date(slot);
  };
  switch (move?.kind) {
    case "take":
      return actions.schedule(id, {
        at: new Date(move.at),
        slotId: move.slotId,
      });
    case "swap":
      return actions.swapSlots(id, move.other.id, {
        at: timeAt(id),
        otherAt: timeAt(move.other.id),
      });
    case "leave":
      return actions.unschedule(id);
    default:
      return null;
  }
}

describe("where a post can go", () => {
  const newsroom = () => sampleNewsroom();

  it("is any slot to come: a free one, or a taken one to swap with", () => {
    const { target } = rulesOf(newsroom());
    expect(target("kettle", key("17T10:00"))).toMatchObject({
      verb: "Put it here",
      place: "Sun 17 Jan, 10:00",
      says: "It goes out only if it is approved by then.",
      why: null,
    });
    expect(target("kettle", key("14T10:00"))).toMatchObject({
      verb: "Swap",
      says: "It goes out only if it is approved by then. “A week in the tram depot, on the night shift” gets tomorrow, 12:00.",
      why: null,
    });
    // It has no slot to give in return.
    expect(target("bulb", key("14T10:00"))).toMatchObject({
      verb: "Take this slot",
      says: "It stays approved. “A week in the tram depot, on the night shift” loses this slot and has none then.",
    });
    expect(target("kettle", key("13T12:00"))).toMatchObject({
      says: "It is there now.",
      why: null,
      isHome: true,
    });
    expect(target("sewing", NO_SLOT)?.says).toBe(
      "It doesn’t go out until it gets another slot.",
    );
  });

  it("isn't the past, and not a time without a slot", () => {
    const { target } = rulesOf(newsroom());
    expect(target("kettle", key("11T18:00"))?.why).toBe(
      "This time has passed.",
    );
    expect(target("kettle", key("16T11:00"))?.why).toBe(
      "There is no slot at this time.",
    );
    expect(target("nobody", key("17T10:00"))).toBeNull();
  });

  it("says before what is wrong with an approved post", () => {
    const { target } = rulesOf(newsroom());
    expect(target("tram", key("17T10:00"))?.says).toBe(
      "It stays approved. LinkedIn gets nothing until somebody signs in there again.",
    );
  });
});

describe("who and what stays", () => {
  it("is for editors and admins to move", () => {
    const newsroom = sampleNewsroom({ me: "mika" });
    expect(rulesOf(newsroom).whyNot("sewing")).toBe(
      "Editors and admins choose the slot.",
    );
    newsroom.become("dario");
    expect(rulesOf(newsroom).whyNot("sewing")).toBeNull();
    expect(rulesOf(newsroom).paused).toBeNull();
    newsroom.setOnline(false);
    const { whyNot, paused } = rulesOf(newsroom);
    // A pause, and not the post's or the person's own reason.
    expect(paused).toMatch(/offline/);
    expect(whyNot("sewing")).toBe(paused);
    expect(whyNot("glue")).not.toBe(paused);
    newsroom.become("mika");
    expect(rulesOf(newsroom).whyNot("sewing")).toMatch(/^Editors/);
  });

  it("is over once it goes out", () => {
    const { whyNot } = rulesOf(sampleNewsroom());
    expect(whyNot("glue")).toBe(
      "“Three glues, one broken mug” is going out, so it can’t be moved any more.",
    );
    expect(whyNot("hinge")).toMatch(/ is out, /);
    expect(whyNot("nobody")).toBe("This post isn’t there any more.");
  });
});

describe("choosing with the arrow keys", () => {
  const walk = (id: string, from: string, ...arrows: Arrow[]) => {
    const { next } = rulesOf(sampleNewsroom());
    return arrows.map((arrow) => {
      const to = next(id, from, arrow);
      if (to !== null) from = to;
      return to === null
        ? null
        : new Date(timeOf(to)!).toISOString().slice(5, 16);
    });
  };

  it("starts at its own slot, or at the first free one", () => {
    const { startOf } = rulesOf(sampleNewsroom());
    expect(startOf("kettle")).toBe(key("13T12:00"));
    expect(startOf("bulb")).toBe(key("17T10:00"));
  });

  it("goes from slot to slot, and up and down by weeks", () => {
    expect(
      walk("kettle", key("13T12:00"), "right", "left", "left", "left", "left"),
    ).toEqual([
      "01-14T10:00",
      "01-13T12:00",
      "01-12T16:00",
      "01-12T10:00",
      null,
    ]);
    expect(walk("kettle", key("13T12:00"), "down", "down", "up")).toEqual([
      "01-20T12:00",
      "01-27T12:00",
      "01-20T12:00",
    ]);
    expect(walk("kettle", key("13T12:00"), "up")).toEqual([null]);
  });

  it("keeps to the slot's own time over a clock change", () => {
    // Lisbon's clocks go forward on 28 March 2027.
    const friday = keyOf(Date.parse("2027-03-26T16:00:00.000Z"));
    expect(walk("kettle", friday, "down", "up")).toEqual([
      "04-02T15:00",
      "03-26T16:00",
    ]);
  });

  it("has nowhere to go without slots", async () => {
    const newsroom = sampleNewsroom();
    const { actions } = atDesk(newsroom);
    for (const { id } of newsroom.snapshot().publication.state.slots) {
      await value(actions.removeSlot(id));
    }
    const rules = rulesOf(newsroom);
    expect(rules.startOf("bulb")).toBeNull();
    expect(rules.nowhere).toMatch(/settings/);
  });
});

describe("what others do meanwhile", () => {
  it("never gives anybody a slot that nobody chose", async () => {
    const newsroom = sampleNewsroom();
    const { actions } = atDesk(newsroom);
    const seen = {
      at: new Date(at("13T12:00")),
      otherAt: new Date(at("14T10:00")),
    };
    // Dario moves the other one just before.
    const sunday = { at: new Date(at("17T10:00")), slotId: "7-10:00" };
    await value(actions.schedule("tram", sunday));
    const refused = await refusal(actions.swapSlots("kettle", "tram", seen));
    expect(refused.message).toMatch(/just moved “A week in the tram depot/);
    const { post } = atDesk(newsroom);
    expect(slotOf(post("kettle").state)).toBe(at("13T12:00"));
  });
});

describe("after a slot has got another time", () => {
  it("two posts still trade their times, and Undo works", async () => {
    const newsroom = sampleNewsroom();
    const { actions, post } = atDesk(newsroom);
    await value(actions.saveSlot({ id: "4-10:00", weekday: 4, time: "11:00" }));
    const [tram, kettle] = [at("14T10:00"), at("13T12:00")];
    expect(rulesOf(newsroom).target("tram", keyOf(kettle))?.why).toBeNull();
    await value(carryOut(newsroom, "tram", keyOf(kettle))!);
    expect(slotOf(post("tram").state)).toBe(kettle);
    expect(slotOf(post("kettle").state)).toBe(tram);
    // No slot falls on that time any more.
    expect(post("kettle").state.schedule?.slotId).toBeNull();
    await value(actions.swapSlots("kettle", "tram"));
    expect(slotOf(post("tram").state)).toBe(tram);
    expect(slotOf(post("kettle").state)).toBe(kettle);
  });
});

describe("what has changed at a slot", () => {
  const sunday = key("17T10:00");
  const newsroom = sampleNewsroom;

  it("names who has taken it, and who has left it", async () => {
    const one = newsroom();
    const { actions } = atDesk(one, "dario");
    const before = rulesOf(one);
    const slot = { at: new Date(at("17T10:00")), slotId: "7-10:00" };
    await value(actions.schedule("bulb", slot));
    const after = rulesOf(one);
    expect(after.news!("kettle", sunday, before.target("kettle", sunday))).toBe(
      "“Darning, explained with a light bulb” has just taken this slot.",
    );
    expect(before.news!("kettle", sunday, after.target("kettle", sunday))).toBe(
      "“Darning, explained with a light bulb” has just left this slot.",
    );
  });

  const changed = "This has just changed.";

  it("doesn't guess what else has changed", async () => {
    const one = newsroom();
    const before = rulesOf(one).target("battery", sunday);
    const { actions, post } = atDesk(one, "noor");
    await value(actions.approve(post("battery")));
    expect(rulesOf(one).news!("battery", sunday, before)).toBe(changed);
  });

  it("knows a post again that has got another title", async () => {
    const one = newsroom();
    const { actions, post } = atDesk(one);
    const thursday = key("14T10:00");
    const before = rulesOf(one).target("kettle", thursday);
    await value(actions.withdraw("tram", stepSeen(post("tram").state)));
    const { contentRevision } = post("tram").state;
    await value(actions.editPost("tram", { title: "Trams" }, contentRevision));
    expect(rulesOf(one).news!("kettle", thursday, before)).toBe(changed);
  });

  it("says nothing of a post that goes out at that moment", () => {
    const one = newsroom();
    const slot = key("12T10:00");
    const before = rulesOf(one).target("tram", slot);
    expect(before?.other?.id).toBe("sewing");
    one.skip(42 * 60_000);
    const after = rulesOf(one);
    // Not that it has left the slot. The reason is enough.
    expect(after.target("tram", slot)?.why).toBe("This time has passed.");
    expect(after.news!("tram", slot, before)).toBeNull();
  });

  it("says nothing if an admin takes the slot away", async () => {
    const one = newsroom();
    const before = rulesOf(one).target("kettle", sunday);
    await value(atDesk(one).actions.removeSlot("7-10:00"));
    const after = rulesOf(one);
    expect(after.target("kettle", sunday)?.why).toMatch(/no slot/);
    expect(after.news!("kettle", sunday, before)).toBeNull();
  });

  it("doesn't say that a post has come if another one has gone", async () => {
    const one = newsroom();
    const { actions } = atDesk(one);
    const at10 = new Date(at("14T10:00"));
    await value(actions.schedule("bulb", { at: at10 }));
    const thursday = key("14T10:00");
    const before = rulesOf(one).target("kettle", thursday);
    expect(before?.why).toMatch(/^2 posts/);
    await value(actions.unschedule("bulb"));
    expect(rulesOf(one).news!("kettle", thursday, before)).toBe(changed);
  });
});

/**
 * Whatever has happened, a place that the app offers is one that the newsroom
 * accepts, and what it says of it comes true.
 */
async function changeSlots(newsroom: MemoryNewsroom, dice: Dice) {
  const { me, publication } = newsroom.snapshot();
  const { actions } = atDesk(newsroom, "noor");
  const { id, weekday } = dice.pick(publication.state.slots);
  const time = dice.pick(["09:00", "10:00", "11:30", "16:00"]);
  if (dice.chance(0.2)) {
    const timezone = dice.pick(["Europe/Berlin", "Asia/Kolkata"]);
    await value(actions.updateSettings({ timezone }));
  } else await value(actions.saveSlot({ id, weekday, time }));
  newsroom.become(me.id);
}

describe("what the app offers is what the newsroom does", () => {
  it("in random series of moves", async () => {
    const seen = {
      take: 0,
      swap: 0,
      leave: 0,
      stay: 0,
      refused: 0,
      undone: 0,
    };
    for (let seed = 1; seed <= 25; seed++) {
      const dice = diceOf(seed);
      const newsroom = sampleNewsroom();
      for (let step = 0; step < 30; step++) {
        const where = `seed ${seed}, step ${step}`;
        newsroom.become(dice.pick(["noor", "dario", "dario", "mika"]));
        if (dice.chance(0.1)) {
          newsroom.skip(dice.pick([1, 5, 30]) * HOUR);
          if (dice.chance(0.7)) newsroom.tick();
        }
        if (dice.chance(0.1)) await changeSlots(newsroom, dice);
        const ready = newsroom.snapshot();
        const room = roomOf(ready);
        const now = Date.now() + ready.offset;
        const doc = dice.pick(ready.posts);
        const { id, state } = doc;
        const { slots, timezone } = room.publication;
        const times = slotTimes(
          slots,
          timezone!,
          new Date(now - 3 * DAY),
          new Date(now + 18 * DAY),
        );
        const to = dice.chance(0.1)
          ? NO_SLOT
          : keyOf(dice.pick(times).at.getTime());
        const rules = rulesOf(newsroom);
        const target = rules.target(id, to)!;
        const move = rules.moveTo(id, to);
        const may = rules.whyNot(id) === null && target.why === null;
        expect(move !== null, where).toBe(may);

        if (move === null) {
          seen.refused++;
          const time = timeOf(to);
          const { actions } = ready;
          const slotId = times.find((one) => one.at.getTime() === time)?.slotId;
          const tried =
            time === null
              ? actions.unschedule(id)
              : actions.schedule(id, { at: new Date(time), slotId });
          const answer = await done(tried);
          // A time that has just passed for the post itself is a reason, too.
          const mine = slotOf(state);
          const isOwn = mine !== null && mine <= now;
          expect(
            answer.ok && !isOwn,
            `${where}: ${rules.whyNot(id) ?? target.why}`,
          ).toBe(false);
          continue;
        }
        seen[move.kind]++;
        if (move.kind === "stay") continue;
        const mine = slotOf(state);
        await value(carryOut(newsroom, id, to)!);
        const { post } = atDesk(newsroom, ready.me.id as Person);
        expect(slotOf(post(id).state), where).toBe(timeOf(to));
        if (move.kind === "swap") {
          expect(slotOf(post(move.other.id).state), where).toBe(mine);
        }
        if (move.kind !== "leave") {
          const said = plannedSays(post(id), roomOf(newsroom.snapshot()), now);
          const isOpen = target.says.includes("only if it is approved by then");
          expect(said.includes("if it is approved by then"), where).toBe(
            isOpen,
          );
        }
        if (dice.chance(0.5)) continue;
        seen.undone++;
        const { actions } = newsroom.snapshot();
        if (move.kind === "swap") {
          await value(actions.swapSlots(move.other.id, id));
          expect(slotOf(post(move.other.id).state), where).toBe(timeOf(to));
        } else {
          const undo = { before: doc, to: timeOf(to), movedAt: now };
          const back = wayBack(undo, newsroom.snapshot(), now);
          if (back.kind === "stay") throw new Error(`${where}: ${back.why}`);
          await value(
            back.kind === "schedule"
              ? actions.schedule(id, back.slot)
              : actions.unschedule(id),
          );
        }
        // One whose slot had passed already has none.
        const old = mine !== null && mine <= now ? null : mine;
        expect(slotOf(post(id).state), where).toBe(old);
      }
    }
    for (const [what, count] of Object.entries(seen)) {
      expect(count, what).toBeGreaterThan(10);
    }
  });
});

describe("a swap", () => {
  it("can be taken back, also if one of the two had no slot", async () => {
    for (const [one, had] of [
      ["kettle", at("13T12:00")],
      ["bulb", null],
    ] as const) {
      const newsroom = sampleNewsroom();
      const { actions, post } = atDesk(newsroom);
      const tram = at("14T10:00");
      const seen = {
        at: had === null ? null : new Date(had),
        otherAt: new Date(tram),
      };
      await value(actions.swapSlots(one, "tram", seen));
      expect(slotOf(post(one).state)).toBe(tram);
      expect(slotOf(post("tram").state)).toBe(had);
      // Now each has what the other had.
      await value(actions.swapSlots("tram", one, seen));
      expect(slotOf(post(one).state)).toBe(had);
      expect(slotOf(post("tram").state)).toBe(tram);
    }
  });
});

it("doesn't guess which of two posts at one time should give way", async () => {
  const newsroom = sampleNewsroom();
  const { actions } = atDesk(newsroom);
  // Somebody has typed in the time of a slot that is taken.
  await value(actions.schedule("bulb", { at: new Date(at("14T10:00")) }));
  const target = rulesOf(newsroom).target("kettle", key("14T10:00"));
  expect(target?.why).toBe(
    "2 posts have this time already. Move one of them first.",
  );
});
