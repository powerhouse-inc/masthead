import { describe, expect, it } from "vitest";
import { ink, isMarked, type Ink } from "./ink.js";

const fresh = (parts: Ink[]) =>
  parts.filter((part) => part.fresh).map((part) => part.text);
const text = (parts: Ink[]) => parts.map((part) => part.text).join("");

describe("which words are new", () => {
  it("is none when nothing changed", () => {
    expect(ink("Two screws.", "Two screws.")).toEqual([
      { text: "Two screws.", fresh: false, cut: false },
    ]);
  });

  it("is all of them without an approval", () => {
    expect(ink("Two screws.", null)).toEqual([
      { text: "Two screws.", fresh: true, cut: false },
    ]);
  });

  it("is only what was put in or exchanged", () => {
    const before = "We asked four makers why. Two answered.";
    const now = "We asked six makers why. Three answered, one by phone.";
    expect(fresh(ink(now, before))).toEqual([
      "six ",
      "Three answered, one by phone.",
    ]);
    expect(text(ink(now, before))).toBe(now);
  });

  it("marks where approved words are gone", () => {
    const parts = ink("Nobody is paid.", "Nobody here is ever paid.");
    expect(parts).toEqual([
      { text: "Nobody ", fresh: false, cut: false },
      { text: "is ", fresh: false, cut: true },
      { text: "paid.", fresh: false, cut: true },
    ]);
  });

  it("marks words cut from the end", () => {
    expect(ink("Stay.", "Stay. Or go.").at(-1)).toMatchObject({ cut: true });
  });

  it("needs no mark for a cut where new words stand", () => {
    const parts = ink("one 2 three", "one two three");
    expect(parts.every((part) => !part.cut)).toBe(true);
  });

  it("treats {link} as one word", () => {
    expect(fresh(ink("Read it: {link}", "Read it:"))).toEqual(["{link}"]);
  });

  it("doesn't mark what only got more space around it", () => {
    const parts = ink("One.\n\nTwo.", "One. Two.");
    expect(fresh(parts).join("").trim()).toBe("");
  });

  it("has nothing for an empty text, and says if all was cut", () => {
    expect(ink("", null)).toEqual([]);
    expect(ink("", "")).toEqual([]);
    expect(ink("", "All gone")).toEqual([
      { text: "", fresh: false, cut: true },
    ]);
  });
});

/** The same numbers every time. */
function dice(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
}

const WORDS =
  "the a of and it is not motor spring wire coil repair card 1961 tea glue".split(
    " ",
  );
const page = (roll: (below: number) => number, length: number) =>
  Array.from({ length }, (_, index) =>
    index % 40 === 39 ? "end.\n\n" : `${WORDS[roll(WORDS.length)]}${roll(90)} `,
  ).join("");

describe("the promise that black words were approved", () => {
  it("holds for any change: they are in the approved text, in that order", () => {
    const roll = dice(7);
    for (let round = 0; round < 200; round++) {
      const before = page(roll, roll(60));
      const tokens = before.match(/\S+\s*/g) ?? [];
      const after = tokens
        .flatMap((token) => {
          const luck = roll(12);
          if (luck === 0) return [];
          if (luck === 1) return [token, `new${roll(9)} `];
          if (luck === 2) return [`other${roll(9)} `];
          return [token];
        })
        .join("");
      const parts = ink(after, before);
      expect(text(parts)).toBe(after);

      const old = parts
        .filter((part) => !part.fresh)
        .flatMap((part) => part.text.match(/\S+/g) ?? []);
      const approved: string[] = before.match(/\S+/g) ?? [];
      let from = 0;
      for (const word of old) {
        from = approved.indexOf(word, from) + 1;
        expect(from).toBeGreaterThan(0);
      }
    }
  });
});

describe("speed", () => {
  const roll = dice(3);
  const before = page(roll, 1900);

  const milliseconds = (after: string) => {
    ink(after, before);
    const start = performance.now();
    for (let run = 0; run < 5; run++) ink(after, before);
    return (performance.now() - start) / 5;
  };

  it("takes a few milliseconds for 10,000 characters", () => {
    expect(before.length).toBeGreaterThan(10_000);
    const typed = `${before.slice(0, 5000)}x${before.slice(5000)}`;
    const many = before.replace(/repair/g, "mend");
    expect(milliseconds(typed)).toBeLessThan(16);
    expect(milliseconds(many)).toBeLessThan(16);
    expect(milliseconds(page(roll, 1900))).toBeLessThan(50);
  });
});

describe("when words are marked at all", () => {
  it("is from the first review on, so that a first draft is black", () => {
    expect(isMarked({ status: "IDEA", reviews: [] })).toBe(false);
    expect(isMarked({ status: "DRAFT", reviews: [] })).toBe(false);
    expect(isMarked({ status: "IN_REVIEW", reviews: [] })).toBe(true);
    expect(isMarked({ status: "DRAFT", reviews: [{}] })).toBe(true);
    expect(isMarked({ status: "CHANGES_REQUESTED", reviews: [{}] })).toBe(true);
  });
});
