import { describe, expect, it } from "vitest";
import { ink, isMarked, type Ink } from "./ink.js";

const fresh = (parts: Ink[]) =>
  parts.filter((part) => part.fresh).map((part) => part.text);
const text = (parts: Ink[]) => parts.map((part) => part.text).join("");

const part = (text: string, fresh = false, gone = ""): Ink => ({
  text,
  fresh,
  gone,
});

describe("which words are new", () => {
  it("is none when nothing changed", () => {
    expect(ink("Two screws.", "Two screws.")).toEqual([part("Two screws.")]);
  });

  it("is all of them without an approval", () => {
    expect(ink("Two screws.", null)).toEqual([part("Two screws.", true)]);
  });

  it("is only what was put in, and it knows what stood there before", () => {
    const before = "We asked four makers why. Two answered.";
    const now = "We asked six makers why. Three answered, one by phone.";
    expect(ink(now, before)).toEqual([
      part("We asked "),
      part("six ", true, "four "),
      part("makers why. "),
      part("Three answered, one by phone.", true, "Two answered."),
    ]);
  });

  it("names the approved words that are gone, where they stood", () => {
    expect(ink("Nobody is paid.", "Nobody here is ever paid.")).toEqual([
      part("Nobody "),
      part("is ", false, "here "),
      part("paid.", false, "ever "),
    ]);
  });

  it("names words that are gone from the end", () => {
    expect(ink("Stay. ", "Stay. Or go.")).toEqual([
      part("Stay. "),
      part("", false, "Or go."),
    ]);
  });

  it("treats {link} as one word", () => {
    expect(fresh(ink("Read it: {link}", "Read it:"))).toEqual(["{link}"]);
  });

  it("doesn't mark what only got more space around it", () => {
    expect(fresh(ink("One.  Two.", "One. Two."))).toEqual([]);
  });

  it("marks a line break that is new, and one that is gone", () => {
    expect(ink("One.\n\nTwo.", "One. Two.")).toEqual([
      part("One."),
      part("\n\n", true),
      part("Two."),
    ]);
    expect(ink("One. Two.", "One.\n\nTwo.")).toEqual([
      part("One. "),
      part("Two.", false, "\n\n"),
    ]);
    expect(fresh(ink("One.\nTwo.", "One.\n\nTwo."))).toEqual(["\n"]);
  });

  it("has nothing for an empty text, and says if all was cut", () => {
    expect(ink("", null)).toEqual([]);
    expect(ink("", "")).toEqual([]);
    expect(ink("", "All gone")).toEqual([part("", false, "All gone")]);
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

      const wordsIn = (text: string): string[] => text.match(/\S+|\n+/g) ?? [];
      const old = parts
        .filter((part) => !part.fresh)
        .flatMap((part) => wordsIn(part.text));
      const approved = wordsIn(before);
      let from = 0;
      for (const word of old) {
        from = approved.indexOf(word, from) + 1;
        expect(from).toBeGreaterThan(0);
      }
      // Black and gone together are the approved text again, word for word.
      const rebuilt = parts.flatMap((part) => [
        ...wordsIn(part.gone),
        ...(part.fresh ? [] : wordsIn(part.text)),
      ]);
      expect(rebuilt).toEqual(approved);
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

describe("the lines that are the same at both ends", () => {
  /** The parts of each word, compared in one piece as a single line. */
  const flat = (text: string) => text.replaceAll("\n", " ");
  it("change nothing about which words are new", () => {
    let seed = 11;
    const next = (most: number) => (seed = (seed * 16807) % 2147483647) % most;
    const line = () =>
      Array.from({ length: 1 + next(4) }, () => "abcdef"[next(6)]).join(" ");
    for (let round = 0; round < 2000; round++) {
      const lines = Array.from({ length: 1 + next(8) }, line);
      const changed = lines.flatMap((one) => {
        const roll = next(10);
        return roll === 0
          ? []
          : roll === 1
            ? [`${one} new`]
            : roll === 2
              ? [line(), one]
              : [one];
      });
      const [old, text] = [lines.join("\n"), changed.join("\n")];
      const parts = ink(text, old);
      expect(parts.map((part) => part.text).join("")).toBe(text);
      // Black words are words of the old text, in their order.
      const black = parts
        .filter(({ fresh }) => !fresh)
        .map((part) => part.text);
      const words = flat(old).split(" ");
      let at = 0;
      for (const word of flat(black.join("\n")).split(" ").filter(Boolean)) {
        while (at < words.length && words[at] !== word) at++;
        expect(at, `${round}: ${old} | ${text}`).toBeLessThan(words.length);
        at++;
      }
      // Nothing is lost: old words are black or told as gone.
      const kept = [...black, ...parts.map(({ gone }) => gone)].join("\n");
      expect(flat(kept).split(" ").filter(Boolean).toSorted()).toEqual(
        words.toSorted(),
      );
    }
  });
});
