import { describe, expect, it } from "vitest";
import { untilNewKeys } from "./next-there.js";

const says = (lost: number, held: number, isOn = true) =>
  untilNewKeys("X", { lost, held, isOn });

describe("what new keys do to a channel, until they work", () => {
  it("names how many posts lose it", () => {
    expect(says(1, 0)).toBe(
      "Until the new ones work, X gets nothing, and 1 post loses it:",
    );
    expect(says(11, 2)).toBe(
      "Until the new ones work, X gets nothing, and 11 posts lose it:",
    );
  });

  it("says that none is planned", () => {
    expect(says(0, 0, false)).toBe(
      "Until the new ones work, X gets nothing. No post is planned for it.",
    );
  });

  it("says what waits for a channel that is switched off", () => {
    expect(says(0, 11, false)).toBe(
      "It gets nothing now anyway, and 11 posts wait for it.",
    );
    expect(says(0, 1, false)).toBe(
      "It gets nothing now anyway, and 1 post waits for it.",
    );
  });

  it("says what waits already, where it is on", () => {
    expect(says(0, 3)).toBe(
      "Until the new ones work, X gets nothing. 3 posts wait for it already.",
    );
  });
});
