import { markOf } from "./mark.js";

it("marks each delivery with a comment of its own, without its id", () => {
  expect(markOf("delivery-1")).toMatch(/^<!-- masthead:[\da-f]{16} -->$/);
  expect(markOf("delivery-1")).toBe(markOf("delivery-1"));
  expect(markOf("delivery-2")).not.toBe(markOf("delivery-1"));
  expect(markOf("a-->b")).not.toContain("a-->b");
});
