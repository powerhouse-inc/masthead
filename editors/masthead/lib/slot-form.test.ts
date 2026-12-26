import { describe, expect, it } from "vitest";
import type { Slot } from "./newsroom.js";
import { slotForm, typedOver } from "./slot-form.js";

const opened: Slot = {
  id: "s",
  weekday: 1,
  time: "10:00",
  label: null,
  presetId: null,
};

describe("an open slot form", () => {
  it("shows the slot, and what was typed over it", () => {
    const { fields, isChanged } = slotForm(opened, opened, { label: "Read" });
    expect(isChanged).toBe(false);
    expect(fields).toEqual({
      weekday: 1,
      time: "10:00",
      label: "Read",
      presetId: "",
    });
  });

  it("follows a colleague where nothing was typed, and says so", () => {
    const now = { ...opened, time: "15:00" };
    const { fields, isChanged } = slotForm(opened, now, { label: "Read" });
    expect(isChanged).toBe(true);
    expect(fields.time).toBe("15:00");
    expect(fields.label).toBe("Read");
  });

  it("forgets what was typed back to how the slot is", () => {
    const typed = typedOver({}, opened, { time: "11:00" });
    expect(typed).toEqual({ time: "11:00" });
    expect(typedOver(typed, opened, { time: "10:00" })).toEqual({});
  });
});
