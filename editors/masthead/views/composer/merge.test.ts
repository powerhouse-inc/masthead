import { describe, expect, it } from "vitest";
import { merge, settle, type Joins, type Merged } from "./merge.js";

const body = (base: string, mine: string, theirs: string) =>
  merge(base, mine, theirs, "long");

const START = "One.\n\nTwo.\n\nThree.";

describe("merging a text that two people changed", () => {
  it("joins changes to different paragraphs, also when they are neighbors", () => {
    const mine = "One, by me.\n\nTwo.\n\nThree.";
    const theirs = "One.\n\nTwo, by Dario.\n\nThree.";
    const merged = body(START, mine, theirs);
    expect(merged.text).toBe("One, by me.\n\nTwo, by Dario.\n\nThree.");
    expect(merged.clashes).toEqual([]);
    expect(merged.base).toBe(theirs);
  });

  it("takes theirs where I changed nothing, and mine where they didn't", () => {
    expect(body(START, START, "New.").text).toBe("New.");
    expect(body(START, "New.", START).text).toBe("New.");
    expect(body(START, "New.", "New.").clashes).toEqual([]);
  });

  it("keeps both if each added a paragraph in the same place", () => {
    const merged = body(START, `${START}\n\nMine.`, `${START}\n\nTheirs.`);
    expect(merged.text).toBe(`${START}\n\nTheirs.\n\nMine.`);
    expect(merged.clashes).toEqual([]);
    expect(body("", "Mine.", "Theirs.").text).toBe("Theirs.\n\nMine.");
  });

  it("keeps a new paragraph beside one that the other changed", () => {
    const merged = body("One.", "One.\n\nMine.", "One, longer.");
    expect(merged.text).toBe("One, longer.\n\nMine.");
  });

  it("lets one delete a paragraph while the other changes the next", () => {
    const merged = body(START, "One.\n\nThree.", "One.\n\nTwo.\n\nThree!");
    expect(merged.text).toBe("One.\n\nThree!");
    expect(merged.clashes).toEqual([]);
  });

  it("shows both versions of a paragraph that both changed, and joins the rest", () => {
    const mine = "One.\n\nTwo, mine.\n\nThree.";
    const theirs = "One, theirs.\n\nTwo, theirs.\n\nThree.";
    const merged = body(START, mine, theirs);
    expect(merged.text).toBe("One, theirs.\n\nTwo, mine.\n\nThree.");
    expect(merged.clashes).toHaveLength(1);
    const [clash] = merged.clashes;
    expect(clash).toMatchObject({ mine: "Two, mine.", theirs: "Two, theirs." });
    expect(merged.text.slice(clash.from, clash.to)).toBe("Two, mine.");
  });

  it("is a clash if one deleted what the other changed", () => {
    const merged = body(START, "One.\n\nThree.", "One.\n\nTwo!\n\nThree.");
    expect(merged.clashes).toMatchObject([{ mine: "", theirs: "Two!" }]);
  });

  it("changes nothing when it runs again on its own result", () => {
    const mine = "Mine.\n\nOne.\n\nTwo, mine.\n\nThree.";
    const theirs = "Theirs.\n\nOne.\n\nTwo, theirs.\n\nThree.\n\nFour.";
    const once = body(START, mine, theirs);
    const twice = body(once.base, once.text, theirs);
    expect(twice.text).toBe(once.text);
    expect(twice.base).toBe(once.base);
    expect(twice.clashes).toEqual(once.clashes);
  });

  it("keeps the spaces and lines as they were typed", () => {
    const mine = "  One.\n\n\n    code\n\nTwo. \n";
    expect(body(mine, mine, mine).text).toBe(mine);
    expect(body(START, mine, START).text).toBe(mine);
    expect(body("A\n\nB", "A\n\nB\n\n", "A!\n\nB").text).toBe("A!\n\nB\n\n");
  });

  it("knows where the cursor is afterwards", () => {
    const mine = "One.\n\nTwo, mi";
    const merged = body("One.\n\nTwo.", mine, "Zero.\n\nOne.\n\nTwo.");
    expect(merged.text).toBe(`Zero.\n\n${mine}`);
    expect(merged.moved(mine.length)).toBe(merged.text.length);
    expect(merged.moved(0)).toBe("Zero.\n\n".length);
  });

  it("leaves me my empty line at the end if theirs came there", () => {
    const merged = body("One.", "One.\n\n", "One.\n\nTheirs.");
    expect(merged.text).toBe("One.\n\nTheirs.\n\n");
    expect(merged.moved("One.\n\n".length)).toBe(merged.text.length);
  });
});

describe("merging a line", () => {
  const line = (base: string, mine: string, theirs: string) =>
    merge(base, mine, theirs, "line");

  it("is a clash as soon as both changed it, also from nothing", () => {
    expect(line("", "Mine", "Theirs").clashes).toMatchObject([
      { mine: "Mine", theirs: "Theirs" },
    ]);
    expect(line("A", "A", "B").text).toBe("B");
  });
});

describe("merging a short text", () => {
  it("doesn't put two new texts one after the other", () => {
    const merged = merge("", "Mine {link}", "Theirs {link}", "short");
    expect(merged.clashes).toHaveLength(1);
    expect(merged.text).toBe("Mine {link}");
  });
});

describe("settling a clash", () => {
  const theirs = "One, theirs.\n\nTwo, theirs.\n\nThree.";
  const merged = body(START, "One.\n\nTwo, mine.\n\nThree.", theirs);
  const after = (choice: "mine" | "theirs" | "both", joins: Joins = "long") => {
    const next = settle(merged, 0, choice);
    return merge(next.base, next.text, theirs, joins);
  };

  it("takes what the person chose, and nothing is open any more", () => {
    expect(after("mine").text).toBe("One, theirs.\n\nTwo, mine.\n\nThree.");
    expect(after("theirs").text).toBe(theirs);
    expect(after("both").text).toBe(
      "One, theirs.\n\nTwo, theirs.\n\nTwo, mine.\n\nThree.",
    );
    for (const choice of ["mine", "theirs", "both"] as const) {
      expect(after(choice).clashes, choice).toEqual([]);
    }
  });
});

/** Changes one text at random, with words that are found again. */
function typing(random: () => number, text: string, who: string) {
  const parts = text.split("\n\n").filter((part) => part !== "");
  const at = Math.floor(random() * Math.max(1, parts.length));
  const word = `${who}${Math.floor(random() * 1e6)}`;
  const roll = random();
  if (roll < 0.5 && parts.length > 0) parts[at] = `${parts[at]} ${word}`;
  else if (roll < 0.8) parts.splice(at, 0, word);
  else parts.splice(at, 1);
  return parts.join("\n\n");
}

/** The new words of both, wherever a person sees them. */
const onScreen = ({ text, clashes }: Merged) =>
  [text, ...clashes.map(({ theirs }) => theirs)]
    .join(" ")
    .match(/\b[mt]\d+/g) ?? [];

describe("whatever two people type", () => {
  it("is in the joined text or in a clash, and a clash is only about itself", () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let round = 0; round < 3000; round++) {
      let base = "";
      for (let i = 0; i < 5; i++) base = typing(random, base, "b");
      let [mine, theirs] = [base, base];
      for (let i = 0; i < 3; i++) mine = typing(random, mine, "m");
      for (let i = 0; i < 3; i++) theirs = typing(random, theirs, "t");
      const once = body(base, mine, theirs);
      const typed = `${mine} ${theirs}`.match(/\b[mt]\d+/g) ?? [];
      const seen = onScreen(once);
      for (const word of typed) expect(seen, `${round}`).toContain(word);
      if (once.clashes.length === 0) expect(once.base).toBe(theirs);
      for (const { from, to, mine: words } of once.clashes) {
        expect(once.text.slice(from, to)).toBe(words);
      }
      // Again on its own result, as after every change: nothing is lost or
      // there twice, and nothing that was joined falls apart.
      const again = body(once.base, once.text, theirs);
      expect(again.clashes.length).toBeLessThanOrEqual(once.clashes.length);
      expect(onScreen(again).toSorted(), `${round}`).toEqual(seen.toSorted());
    }
  });
});
