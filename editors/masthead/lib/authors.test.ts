import { describe, expect, it } from "vitest";
import { authorsAfter, writtenBy, type Stretch } from "./authors.js";

/** The text cut up by who wrote it. */
const shown = (text: string, stretches: readonly Stretch[]) => {
  let from = 0;
  return stretches.map(({ by, length }) => {
    const part = text.slice(from, (from += length));
    return `${by}: ${part.trim()}`;
  });
};

const by = (...changes: [who: string, text: string][]) => {
  let [was, stretches]: [string, Stretch[]] = ["", []];
  for (const [who, text] of changes) {
    stretches = writtenBy(stretches, was, text, who);
    was = text;
  }
  return shown(was, stretches);
};

describe("who wrote which words", () => {
  it("gives new words to whoever typed them, and leaves the others", () => {
    expect(
      by(
        ["dario", "We asked makers why."],
        ["noor", "We asked six makers why. Three answered."],
      ),
    ).toEqual([
      "dario: We asked",
      "noor: six",
      "dario: makers why.",
      "noor: Three answered.",
    ]);
  });

  it("follows words that moved down, and forgets those that are gone", () => {
    expect(
      by(["dario", "One.\n\nTwo."], ["noor", "Zero.\n\nOne.\n\nTwo."]),
    ).toEqual(["noor: Zero.", "dario: One.\n\nTwo."]);
    expect(by(["dario", "One two"], ["noor", "Three"])).toEqual([
      "noor: Three",
    ]);
  });

  it("covers the whole text, whatever is typed", () => {
    let [text, stretches]: [string, Stretch[]] = ["", []];
    let seed = 3;
    const next = (most: number) => (seed = (seed * 16807) % 2147483647) % most;
    for (let round = 0; round < 500; round++) {
      const at = next(text.length + 1);
      const now = `${text.slice(0, at)}${["a b", " ", "\n\n", "{link}", "漢"][next(5)]}${text.slice(at + next(3))}`;
      stretches = writtenBy(stretches, text, now, `p${next(3)}`);
      text = now;
      const sum = stretches.reduce((all, { length }) => all + length, 0);
      expect(sum).toBe(text.length);
    }
  });

  it("leaves words unnamed whose history nobody knows", () => {
    // Noor's words, but only Dario's screen is asked, and its history is empty.
    expect(writtenBy([], "Noor’s words", "Noor’s words", "dario")).toEqual([
      { by: null, length: 12 },
    ]);
    expect(
      writtenBy([], "Noor’s words", "Noor’s words, mine", "dario"),
    ).toEqual([
      { by: null, length: 7 },
      { by: "dario", length: 11 },
    ]);
    // The history begins too late for the end of the text.
    const known = [{ by: "mika", length: 4 }];
    expect(writtenBy(known, "One two three", "One two three", "dario")).toEqual(
      [
        { by: "mika", length: 4 },
        { by: null, length: 9 },
      ],
    );
  });

  it("goes field by field, and drops the places that are gone", () => {
    const first = authorsAfter({}, {}, { body: "A", "text:x": "B" }, "dario");
    const now = { body: "A", title: "C" };
    const second = authorsAfter(
      first,
      { body: "A", "text:x": "B" },
      now,
      "noor",
    );
    expect(second).toEqual({
      body: [{ by: "dario", length: 1 }],
      title: [{ by: "noor", length: 1 }],
    });
  });
});
