import { expect, it } from "vitest";
import { SeenThings } from "./use-seen.js";

/** A frame on the screen with things of these names, all in sight. */
function frameWith(...names: string[]) {
  const frame = {
    names,
    contains: () => true,
    getClientRects: () => [{}],
    ownerDocument: { hidden: false, elementFromPoint: () => frame },
    querySelectorAll: () =>
      frame.names.map((see) => ({
        dataset: { see },
        querySelector: () => null,
        getClientRects: () => [
          { left: 0, right: 90, top: 0, bottom: 20, width: 90, height: 20 },
        ],
      })),
  };
  return frame;
}
const asElement = (frame: ReturnType<typeof frameWith>) =>
  frame as unknown as HTMLElement;

it("knows at once that a text which has just come in wasn't read", () => {
  const frame = frameWith("old");
  const things = new SeenThings();
  things.look(asElement(frame), 0);
  things.look(asElement(frame), 400);
  expect(things.isAllSeen(asElement(frame))).toBe(true);
  // "Show the new text", and Approve before the page has looked again.
  frame.names = ["old", "new"];
  expect(things.isAllSeen(asElement(frame))).toBe(false);
  things.look(asElement(frame), 500);
  things.look(asElement(frame), 900);
  expect(things.isAllSeen(asElement(frame))).toBe(true);
});

it("has seen nothing of what isn't there", () => {
  expect(new SeenThings().isAllSeen(null)).toBe(false);
});
