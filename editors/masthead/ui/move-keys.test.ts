import { expect, it } from "vitest";
import { moveKey } from "./move-keys.js";

it("a key moves something only where nobody types or presses", () => {
  expect(moveKey("Enter", "elsewhere", true)).toBe("drop");
  expect(moveKey("ArrowDown", "pressable", true)).toBe("down");
  // In a search, Enter and the arrows are the field's.
  expect(moveKey("Enter", "field", true)).toBeNull();
  expect(moveKey("ArrowLeft", "field", true)).toBeNull();
  // A link opens, and a button in the bar does what it says.
  expect(moveKey("Enter", "pressable", true)).toBeNull();
  expect(moveKey("x", "elsewhere", true)).toBeNull();
});

it("Escape always leaves it where it was, and a drag takes no other key", () => {
  for (const at of ["field", "pressable", "elsewhere"] as const) {
    expect(moveKey("Escape", at, true)).toBe("cancel");
    expect(moveKey("Escape", at, false)).toBe("cancel");
    expect(moveKey("Enter", at, false)).toBeNull();
    expect(moveKey("ArrowUp", at, false)).toBeNull();
  }
});
