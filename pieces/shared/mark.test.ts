import { ANY_MARK, markOf } from "./mark.js";

it("marks each delivery with a comment of its own, without its id", () => {
  expect(markOf("delivery-1")).toMatch(/^<!-- \w+:\w{16} -->$/);
  expect(markOf("delivery-1")).toBe(markOf("delivery-1"));
  expect(markOf("delivery-2")).not.toBe(markOf("delivery-1"));
  expect(markOf("a-->b")).not.toContain("a-->b");
});

it("has no word in it that a reader could search a blog for", () => {
  for (let at = 0; at < 1000; at++) {
    expect(markOf(`delivery-${at}`)).not.toMatch(/[aeiouy]/i);
  }
});

it("starts every mark alike", () => {
  expect(markOf("delivery-1").startsWith(ANY_MARK)).toBe(true);
});
