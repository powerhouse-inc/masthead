import { describe, expect, it } from "vitest";
import {
  ChannelNotFound,
  DuplicateDestination,
  MainPlaceNeeded,
  PresetNotFound,
  TwoMainPlaces,
} from "../errors.js";
import { actions, expectRejected, setUp } from "./helpers.js";

const addX = actions.saveChannel({ id: "x1", moduleId: "x", name: "X" });
const main = { channelId: "blog", role: "MAIN", delayMinutes: 0 } as const;
const teaser = { channelId: "x1", role: "TEASER", delayMinutes: 30 } as const;
const both = actions.savePreset({
  id: "p1",
  name: "Blog and X",
  destinations: [main, teaser],
});

describe("Publication v1 presets", () => {
  it("creates a preset and replaces it by id", () => {
    expect(setUp(addX, both).state.global.presets).toStrictEqual([
      { id: "p1", name: "Blog and X", destinations: [main, teaser] },
    ]);
    const replace = actions.savePreset({
      id: "p1",
      name: "Blog",
      destinations: [main],
    });
    expect(setUp(addX, both, replace).state.global.presets).toStrictEqual([
      { id: "p1", name: "Blog", destinations: [main] },
    ]);
  });

  it("removing a preset clears it from slots", () => {
    const state = setUp(
      addX,
      both,
      actions.savePreset({ id: "p2", name: "Blog", destinations: [main] }),
      actions.saveSlot({ id: "s1", weekday: 1, time: "09:00", presetId: "p1" }),
      actions.saveSlot({ id: "s2", weekday: 2, time: "09:00", presetId: "p2" }),
      actions.removePreset({ id: "p1" }),
    ).state.global;
    expect(state.presets.map((preset) => preset.id)).toStrictEqual(["p2"]);
    expect(state.slots.map((slot) => slot.presetId)).toStrictEqual([
      null,
      "p2",
    ]);
  });

  it("refuses two main places", () => {
    expectRejected(
      setUp(addX),
      actions.savePreset({
        id: "p1",
        name: "Two",
        destinations: [main, { ...teaser, role: "MAIN" }],
      }),
      TwoMainPlaces,
    );
  });

  it("accepts posts that stand on their own, with or without a main place", () => {
    const post = { ...teaser, role: "POST" } as const;
    const onBlog = { ...main, role: "POST" } as const;
    for (const destinations of [
      [onBlog, post],
      [main, post],
    ]) {
      const save = actions.savePreset({ id: "p1", name: "P", destinations });
      expect(
        setUp(addX, save).state.global.presets[0]?.destinations,
      ).toStrictEqual(destinations);
    }
  });

  it("refuses a teaser or a copy without a main place", () => {
    for (const role of ["TEASER", "COPY"] as const) {
      expectRejected(
        setUp(addX),
        actions.savePreset({
          id: "p1",
          name: "No main place",
          destinations: [
            { ...main, role: "POST" },
            { ...teaser, role },
          ],
        }),
        MainPlaceNeeded,
      );
    }
  });

  it("refuses the same channel twice", () => {
    expectRejected(
      setUp(),
      actions.savePreset({
        id: "p1",
        name: "Twice",
        destinations: [main, { ...main, role: "COPY" }],
      }),
      DuplicateDestination,
    );
  });

  it("refuses a channel that does not exist", () => {
    expectRejected(setUp(), both, ChannelNotFound);
  });

  it("refuses to remove a preset that does not exist", () => {
    expectRejected(setUp(), actions.removePreset({ id: "no" }), PresetNotFound);
  });
});
