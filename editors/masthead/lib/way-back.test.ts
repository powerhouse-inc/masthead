import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sampleNewsroom } from "../dev/sample.js";
import { atDesk, value } from "../dev/testing.js";
import type { MemoryNewsroom } from "./memory-newsroom.js";
import type { PostDoc } from "./newsroom.js";
import { slotOf } from "./standing.js";
import { wayBack, whyNoSwapBack } from "./way-back.js";
import { MINUTE } from "./time.js";

beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-26") }));
afterEach(() => void vi.useRealTimers());

const at = (text: string) => Date.parse(`2027-01-${text}:00.000Z`);
const SUNDAY = at("17T10:00");
const nowOf = (newsroom: MemoryNewsroom) =>
  Date.now() + newsroom.snapshot().offset;

/** Puts it on the free slot on Sunday, or on none. */
async function moved(newsroom: MemoryNewsroom, id: string, to: number | null) {
  const { actions, post } = atDesk(newsroom);
  const move = { before: post(id), to, movedAt: nowOf(newsroom) };
  await value(
    to === null
      ? actions.unschedule(id)
      : actions.schedule(id, { at: new Date(to), slotId: "7-10:00" }),
  );
  return (later = 0) =>
    wayBack(move, newsroom.snapshot(), nowOf(newsroom) + later);
}

const carriedOut = async (
  newsroom: MemoryNewsroom,
  id: string,
  back: ReturnType<typeof wayBack>,
): Promise<PostDoc> => {
  const { actions, post } = atDesk(newsroom);
  if (back.kind === "schedule") await value(actions.schedule(id, back.slot));
  if (back.kind === "unschedule") await value(actions.unschedule(id));
  return post(id);
};

describe("the way back", () => {
  it("leads to the slot it had", async () => {
    const newsroom = sampleNewsroom();
    const back = await moved(newsroom, "kettle", SUNDAY);
    const { state } = await carriedOut(newsroom, "kettle", back());
    expect(state.schedule).toEqual({
      slotAt: "2027-01-13T12:00:00.000Z",
      slotId: "3-12:00",
    });
  });

  it("leads to the old time, also if the slot has another one by now", async () => {
    const newsroom = sampleNewsroom();
    const { actions } = atDesk(newsroom);
    const thursday = { id: "4-10:00", weekday: 4 };
    await value(actions.saveSlot({ ...thursday, time: "11:00" }));
    const back = await moved(newsroom, "tram", SUNDAY);
    const { state } = await carriedOut(newsroom, "tram", back());
    expect(slotOf(state)).toBe(at("14T10:00"));
    expect(state.schedule?.slotId).toBeNull();
  });

  it("leads to no slot if it had none", async () => {
    const newsroom = sampleNewsroom();
    const back = await moved(newsroom, "bulb", SUNDAY);
    expect(back()).toEqual({ kind: "unschedule" });
    const { state } = await carriedOut(newsroom, "bulb", back());
    expect(slotOf(state)).toBeNull();
  });

  it("isn't there once the old slot has passed, and says so", async () => {
    // The sewing machine's slot is 41 minutes away.
    for (const to of [null, SUNDAY]) {
      const newsroom = sampleNewsroom();
      const back = await moved(newsroom, "sewing", to);
      expect(back(30 * MINUTE).kind).toBe("schedule");
      expect(back(50 * MINUTE)).toEqual({
        kind: "stay",
        why:
          to === null
            ? "The slot has passed meanwhile, so “The sewing machine that outlived its factory” still has none. Give it another one."
            : "The old slot has passed meanwhile, so “The sewing machine that outlived its factory” keeps the new one.",
      });
    }
  });

  it("isn't there if a colleague has moved it on", async () => {
    const newsroom = sampleNewsroom();
    const back = await moved(newsroom, "kettle", SUNDAY);
    const friday = { at: new Date(at("22T16:00")), slotId: "5-16:00" };
    await value(atDesk(newsroom, "dario").actions.schedule("kettle", friday));
    expect(back()).toEqual({
      kind: "stay",
      why: "Somebody has moved “Why your kettle has no screws” since, so it stays where it is.",
    });
  });
});

describe("the way back of a swap", () => {
  const swapped = { at: at("12T10:00"), otherAt: at("13T12:00") };

  it("is there as long as both slots are to come", () => {
    expect(whyNoSwapBack(swapped, at("12T09:59"))).toBeNull();
    const without = { ...swapped, at: null };
    expect(whyNoSwapBack(without, at("12T11:00"))).toBeNull();
  });

  it("says why there is none once one of them has passed", () => {
    expect(whyNoSwapBack(swapped, at("12T10:00"))).toBe(
      "One of the two slots has passed meanwhile, so both posts stay where they are.",
    );
  });
});
