import { describe, expect, it } from "vitest";
import type { NewPart } from "../../lib/what-is-new.js";
import {
  newLines,
  nextToRead,
  ReadMarks,
  stopsOf,
  unitsOf,
} from "./reading.js";

const part = (more: Partial<NewPart>): NewPart => ({
  key: "body",
  channelId: "blog",
  isHidden: false,
  name: "the text",
  text: "",
  approved: null,
  newWords: 0,
  gone: [],
  what: null,
  ...more,
});

describe("what has to be on the screen before somebody can approve it", () => {
  it("is every line with new words, or without some that were approved", () => {
    const old = "One.\n\nTwo two.\n\nThree.\n\nFour.";
    expect(newLines("One.\n\nTwo new.\n\nThree.\n\nFour.", old)).toEqual([2]);
    // Something is gone before "Three", and at the end.
    expect(newLines("One.\n\nThree.", old)).toEqual([2]);
    expect(newLines("One.", "One. Two.")).toEqual([0]);
    expect(newLines("", "One.")).toEqual([0]);
    expect(newLines("a\n\nb", null)).toEqual([0, 2]);
    // Nobody could see that.
    expect(newLines("One.\n\n\nTwo two.", "One.\n\nTwo two.")).toEqual([]);
  });

  it("counts a line again once it says something else", () => {
    const marks = new ReadMarks();
    const parts = [part({ text: "One.\nTwo two.\nOne.", newWords: 4 })];
    const [first, second, third] = unitsOf(parts[0]);
    // The same words twice are two lines.
    expect(new Set([first.key, second.key, third.key]).size).toBe(3);
    expect(nextToRead(parts, marks)).toEqual({ part: parts[0], newWords: 4 });
    marks.add([first.key, second.key]);
    expect(nextToRead(parts, marks)).toEqual({ part: parts[0], newWords: 1 });
    marks.add([third.key]);
    expect(nextToRead(parts, marks)).toBeNull();
    const changed = [part({ text: "One.\nTwo, two.\nOne.", newWords: 4 })];
    expect(nextToRead(changed, marks)).toEqual({
      part: changed[0],
      newWords: 2,
    });
  });

  it("goes on from the open tab, and then starts again at the first", () => {
    const [blog, x, bluesky] = ["blog", "x", "bluesky"].map((channelId) =>
      part({ key: `text:${channelId}`, channelId, text: "Hey", newWords: 1 }),
    );
    const parts = [blog, x, bluesky];
    const marks = new ReadMarks();
    expect(nextToRead(parts, marks, "x")?.part).toBe(x);
    marks.add(unitsOf(x).map(({ key }) => key));
    expect(nextToRead(parts, marks, "x")?.part).toBe(bluesky);
    marks.add(unitsOf(bluesky).map(({ key }) => key));
    expect(nextToRead(parts, marks, "bluesky")?.part).toBe(blog);
  });

  it("is a new place or an image as well, which have no words", () => {
    const place = part({ key: "place:x", approved: "", what: "a new place" });
    const file = part({
      key: "file:a",
      what: "new",
      text: "A mill",
      newWords: 2,
    });
    expect(unitsOf(place).map(({ line }) => line)).toEqual([null]);
    // The image itself, and the line that describes it.
    expect(unitsOf(file).map(({ line }) => line)).toEqual([null, 0]);
    const other = { ...file, key: "file:b" as const };
    expect(unitsOf(other)[0].key).not.toBe(unitsOf(file)[0].key);
  });

  it("stops once for new lines that stand together", () => {
    const text = "New one.\n\nNew two.\n\nThree.\n\nNew four.";
    const body = part({ text, approved: "Three.", newWords: 6 });
    const x = part({ key: "text:x", channelId: "x", text: "Hey" });
    const lines = stopsOf([body, x]).map((stop) => [
      stop.part.key,
      stop.units.map(({ line }) => line),
    ]);
    expect(lines).toEqual([
      ["body", [0, 2]],
      ["body", [6]],
      ["text:x", [0]],
    ]);
  });

  it("tells whoever asks that something was read, once", () => {
    const marks = new ReadMarks();
    let told = 0;
    const stop = marks.subscribe(() => told++);
    marks.add(["a", "b"]);
    marks.add(["a"]);
    expect(told).toBe(1);
    stop();
    marks.add(["c"]);
    expect(told).toBe(1);
  });
});
