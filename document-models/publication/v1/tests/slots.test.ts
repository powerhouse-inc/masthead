import { describe, expect, it } from "vitest";
import { InvalidTime, PresetNotFound, SlotNotFound } from "../errors.js";
import { actions, expectRejected, setUp } from "./helpers.js";

const preset = actions.savePreset({
  id: "p1",
  name: "Blog only",
  destinations: [{ channelId: "blog", role: "MAIN", delayMinutes: 0 }],
});

describe("Publication v1 slots", () => {
  it("creates a slot, replaces it by id and removes it", () => {
    const create = actions.saveSlot({
      id: "s1",
      weekday: 1,
      time: "00:00",
      label: "Morning",
      presetId: "p1",
    });
    expect(setUp(preset, create).state.global.slots).toStrictEqual([
      {
        id: "s1",
        weekday: 1,
        time: "00:00",
        label: "Morning",
        presetId: "p1",
      },
    ]);
    const replace = actions.saveSlot({ id: "s1", weekday: 7, time: "23:59" });
    expect(setUp(preset, create, replace).state.global.slots).toStrictEqual([
      { id: "s1", weekday: 7, time: "23:59", label: null, presetId: null },
    ]);
    const remove = actions.removeSlot({ id: "s1" });
    expect(setUp(preset, create, remove).state.global.slots).toStrictEqual([]);
  });

  it("refuses a time or weekday that does not exist", () => {
    for (const [weekday, time] of [
      [1, "24:00"],
      [1, "12:60"],
      [1, "9:00"],
      [1, "09:00 "],
      [0, "09:00"],
      [8, "09:00"],
      [1.5, "09:00"],
    ] as const) {
      expectRejected(
        setUp(),
        actions.saveSlot({ id: "s1", weekday, time }),
        InvalidTime,
      );
    }
  });

  it("refuses a preset that does not exist", () => {
    expectRejected(
      setUp(),
      actions.saveSlot({ id: "s1", weekday: 1, time: "09:00", presetId: "no" }),
      PresetNotFound,
    );
  });

  it("refuses to remove a slot that does not exist", () => {
    expectRejected(setUp(), actions.removeSlot({ id: "no" }), SlotNotFound);
  });
});
