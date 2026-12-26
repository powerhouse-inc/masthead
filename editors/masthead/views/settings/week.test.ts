import { describe, expect, it } from "vitest";
import { roomFor } from "../../dev/testing.js";
import { slotName, taken, weekOf } from "./week.js";

const { slots } = roomFor("noor").room.publication;

describe("the week", () => {
  it("has seven days from Monday on, each with its slots in order", () => {
    const week = weekOf(slots.toReversed());
    expect(week.map(({ name }) => name).at(0)).toBe("Monday");
    expect(week).toHaveLength(7);
    expect(week[1].slots.map(({ time }) => time)).toEqual(["10:00", "16:00"]);
    expect(week[5].slots).toEqual([]);
  });

  it("names a slot, also one without a name", () => {
    expect(slotName(slots[1])).toBe("Long read, Tuesday, 10:00");
    expect(slotName({ ...slots[1], label: null })).toBe("Tuesday, 10:00");
  });

  it("knows where there is one already, other than itself", () => {
    expect(taken(slots, [1, 2, 4], "10:00")).toEqual(["Tuesday", "Thursday"]);
    expect(taken(slots, [2], "10:00", "2-10:00")).toEqual([]);
  });
});
