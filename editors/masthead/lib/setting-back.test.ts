import { describe, expect, it, vi } from "vitest";
import { sampleNewsroom } from "../dev/sample.js";
import { samePreset, rulesBack, settingBack } from "./setting-back.js";

const ready = sampleNewsroom().snapshot();
const { state } = ready.publication;
const rules = (requiredApprovals: number, allowSelfApproval: boolean) => ({
  requiredApprovals,
  allowSelfApproval,
});

describe("an Undo in the settings", () => {
  it("goes only as long as it is what one has set oneself", async () => {
    const back = vi.fn(() =>
      Promise.resolve({ ok: true, value: null } as const),
    );
    let budget = 20;
    const undo = settingBack({
      latest: () => ({
        ...ready,
        publication: {
          ...ready.publication,
          state: { ...state, monthlyBudgetUsd: budget },
        },
      }),
      isMine: (now) => now.monthlyBudgetUsd === 20,
      stays: "Somebody has changed the budget since, so it stays.",
      back,
    });
    expect(await undo()).toMatchObject({ ok: true });
    budget = 50;
    expect(await undo()).toMatchObject({
      ok: false,
      error: { code: "REFUSED", message: expect.stringMatching(/budget/) },
    });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("does nothing once nobody is signed in any more", async () => {
    const back = vi.fn(() =>
      Promise.resolve({ ok: true, value: null } as const),
    );
    const undo = settingBack({
      latest: () => ({ status: "loading" }),
      isMine: () => true,
      stays: "",
      back,
    });
    expect(await undo()).toMatchObject({ error: { code: "SIGNED_OUT" } });
    expect(back).not.toHaveBeenCalled();
  });
});

describe("an Undo of the review rules", () => {
  it("takes back only the rule that one has changed", () => {
    const back = rulesBack(rules(1, false), rules(2, false));
    expect(back(rules(2, false))).toEqual(rules(1, false));
    // Another admin has changed the other rule since. That stays.
    expect(back(rules(2, true))).toEqual(rules(1, true));
  });

  it("leaves a rule alone that somebody has changed again", () => {
    expect(rulesBack(rules(1, false), rules(2, false))(rules(3, false))).toBe(
      null,
    );
    expect(rulesBack(rules(1, false), rules(2, true))(rules(2, false))).toBe(
      null,
    );
  });
});

describe("an Undo of a new preset", () => {
  it("doesn’t go once somebody has changed it, or a slot starts with it", () => {
    const [preset] = state.presets;
    const free = { ...state, slots: [] };
    expect(samePreset(free, preset)).toBe(true);
    const slots = [{ ...state.slots[0], presetId: preset.id }];
    expect(samePreset({ ...state, slots }, preset)).toBe(false);
    const other = { ...preset, name: "Another" };
    expect(samePreset({ ...free, presets: [other] }, preset)).toBe(false);
    expect(samePreset({ ...free, presets: [] }, preset)).toBe(false);
    const less = { ...preset, destinations: preset.destinations.slice(1) };
    expect(samePreset({ ...free, presets: [less] }, preset)).toBe(false);
  });
});
