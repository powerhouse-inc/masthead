import { describe, expect, it } from "vitest";
import type { NewPart } from "../../lib/what-is-new.js";
import {
  heardOf,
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
  fileId: null,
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
    expect(nextToRead(parts, marks)).toMatchObject({
      part: parts[0],
      newWords: 4,
    });
    marks.add([first.key, second.key]);
    expect(nextToRead(parts, marks)).toMatchObject({ newWords: 1 });
    marks.add([third.key]);
    expect(nextToRead(parts, marks)).toBeNull();
    const changed = [part({ text: "One.\nTwo, two.\nOne.", newWords: 4 })];
    expect(nextToRead(changed, marks)).toMatchObject({
      part: changed[0],
      newWords: 2,
    });
  });

  it("is every approved word that was taken out, too", () => {
    const old = "One.\n\nTwo two.\n\nThree.";
    const text = "One.\n\nThree.";
    const body = part({ text, approved: old, gone: ["Two two."] });
    const units = unitsOf(body);
    // Where they stood, and the words themselves.
    expect(units.map(({ line, run }) => [line, run])).toEqual([
      [2, null],
      [null, 0],
    ]);
    const marks = new ReadMarks();
    expect(nextToRead([body], marks)).toMatchObject({
      newWords: 0,
      goneWords: 2,
    });
    marks.add([units[0].key]);
    expect(nextToRead([body], marks)).toMatchObject({ goneWords: 2 });
    marks.add([units[1].key]);
    expect(nextToRead([body], marks)).toBeNull();
  });

  it("asks again if more was taken out beside a line that was read", () => {
    const old = "One.\n\nTwo.\n\nThree.\n\nFour.";
    const before = part({
      text: "One.\n\nTwo.\n\nFour.",
      approved: old,
      gone: ["Three."],
    });
    const marks = new ReadMarks();
    marks.add(unitsOf(before).map(({ key }) => key));
    expect(nextToRead([before], marks)).toBeNull();
    const after = part({
      text: "One.\n\nFour.",
      approved: old,
      gone: ["Two.\n\nThree."],
    });
    expect(nextToRead([after], marks)).toMatchObject({ goneWords: 2 });
    expect(unitsOf(after).every(({ key }) => !marks.has(key))).toBe(true);
  });

  it("takes the same correction in another line for one that nobody has read", () => {
    const old = "See you on Tuesday.\n\nBring glue.\n\nSee you on Tuesday.";
    const [tue, glue, wed] = [
      "See you on Tuesday.",
      "Bring glue.",
      "See you on Wednesday.",
    ];
    const bodyWith = (...rows: string[]) =>
      part({ text: rows.join("\n\n"), approved: old });
    const marks = new ReadMarks();
    const last = bodyWith(tue, glue, wed);
    marks.add(unitsOf(last).map(({ key }) => key));
    expect(nextToRead([last], marks)).toBeNull();
    // Taken back there, and made in the first line instead.
    expect(nextToRead([bodyWith(wed, glue, tue)], marks)).not.toBeNull();
    // In both of them. The first hasn't been read.
    const both = bodyWith(wed, glue, wed);
    const [first] = unitsOf(both);
    expect(marks.has(first.key)).toBe(false);
    // A line above doesn't make anybody read the rest again.
    const more = bodyWith(tue, "And tea.", glue, wed);
    expect(unitsOf(more).filter(({ key }) => !marks.has(key))).toHaveLength(1);
  });

  it("knows no more which of two lines was read once a first draft says one twice", () => {
    const marks = new ReadMarks();
    const once = part({ text: "Bring glue.\n\nBring tea." });
    marks.add(unitsOf(once).map(({ key }) => key));
    const twice = part({ text: "Bring tea.\n\nBring glue.\n\nBring tea." });
    const left = unitsOf(twice).filter(({ key }) => !marks.has(key));
    expect(left.map(({ line }) => line)).toEqual([0, 4]);
  });

  it("asks again if a place gets yet another image", () => {
    const place = {
      key: "place:x" as const,
      approved: "",
      what: "another image now",
    };
    const marks = new ReadMarks();
    const [mill, press] = ["mill", "press"].map((fileId) =>
      part({ ...place, fileId }),
    );
    marks.add(unitsOf(mill).map(({ key }) => key));
    expect(nextToRead([mill], marks)).toBeNull();
    expect(nextToRead([press], marks)?.part).toBe(press);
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

  it("reads the new words out, and those that are gone", () => {
    const body = part({
      text: "One.\n\nTwo new.\n\nThree.",
      approved: "One.\n\nTwo old.\n\nThree.",
      newWords: 1,
      gone: ["old."],
    });
    expect(heardOf(body, unitsOf(body))).toBe(
      "The text. New: “new.” Taken out: “old.”",
    );
    const first = part({ text: "All of it.\n\nIs new." });
    expect(heardOf(first, unitsOf(first).slice(0, 1))).toBe(
      "The text. “All of it.”",
    );
    const place = part({
      key: "place:x",
      name: "X",
      approved: "",
      what: "a new place",
    });
    expect(heardOf(place, unitsOf(place))).toBe("X, a new place.");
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
