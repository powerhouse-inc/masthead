import { describe, expect, it } from "vitest";
import { countX } from "../../../../lib/text.js";
import { countWords } from "../../lib/count-words.js";
import { slugFor } from "../../lib/slug.js";
import { overFrom } from "./limits.js";
import { linesOf, marksOf, newWordsBy, type MarksOf } from "./marks.js";
import {
  begun,
  isAddress,
  linked,
  marked,
  withLink,
  type Typed,
} from "./typing.js";

const plain: MarksOf = {
  approved: null,
  isMarked: true,
  authors: [],
  over: null,
  hasLink: true,
};

describe("the parts of a text", () => {
  it("are blue where they are new, with whose they are", () => {
    const text = "We asked six makers. Three answered.";
    const marks = marksOf(text, {
      ...plain,
      approved: "We asked makers.",
      authors: [
        { by: "dario", length: 9 },
        { by: "noor", length: 4 },
        { by: "dario", length: 8 },
        { by: "mika", length: 15 },
      ],
    });
    expect(marks.map(({ text: part, by }) => [part, by])).toEqual([
      ["We asked ", null],
      ["six ", "noor"],
      ["makers. ", null],
      ["Three answered.", "mika"],
    ]);
    expect(newWordsBy(marks)).toEqual([
      ["mika", 2],
      ["noor", 1],
    ]);
  });

  it("show {link}, what is too long, and where words are gone", () => {
    const marks = marksOf("See {link} now", { ...plain, over: 11 });
    expect(marks.map(({ text, link, over }) => [text, link, over])).toEqual([
      ["See ", false, false],
      ["{link}", true, false],
      [" ", false, false],
      ["now", false, true],
    ]);
    const cut = marksOf("One three", { ...plain, approved: "One two three" });
    expect(cut.map((mark) => [mark.text, mark.cut])).toEqual([
      ["One ", false],
      ["three", true],
    ]);
  });

  it("are black in a first draft, and always the whole text", () => {
    const text = "One\n\n{link} two\n";
    const marks = marksOf(text, { ...plain, isMarked: false });
    expect(marks.some(({ fresh }) => fresh)).toBe(false);
    expect(marks.map((mark) => mark.text).join("")).toBe(text);
    const lines = linesOf(marks).map((line) => line.map((one) => one.text));
    expect(lines).toEqual([["One"], [], ["{link}", " two"], []]);
  });
});

describe("a text that is too long", () => {
  const letters = (text: string) => text.length;
  it("is marked from the first character too many", () => {
    expect(overFrom("abcdef", 4, letters)).toBe(4);
    expect(overFrom("abcd", 4, letters)).toBeNull();
    expect(overFrom("a".repeat(5000), 280, countX)).toBe(280);
    // An address counts as 23, however long it is.
    const address = `https://example.com/${"a".repeat(300)}`;
    const text = `${address} ${"b".repeat(300)}`;
    expect(overFrom(text, 280, countX)).toBe(address.length + 280 - 23);
  });

  it("is never cut within an emoji", () => {
    const text = `${"a".repeat(279)}👋`;
    expect(overFrom(text, 280, countX)).toBe(279);
  });
});

describe("words", () => {
  it("are counted as people do", () => {
    expect(countWords("- One, two – three!")).toBe(3);
    expect(countWords("")).toBe(0);
    expect(countWords("港で働く")).toBeGreaterThan(1);
  });
});

const after = (text: string, { from, to, ...typed }: Typed) => {
  const now = text.slice(0, from) + typed.text + text.slice(to);
  const [start, end] = typed.select;
  return `${now.slice(0, from + start)}|${now.slice(from + start, from + end)}|${now.slice(from + end)}`;
};

describe("formatting", () => {
  it("puts marks around the words, and takes them away again", () => {
    expect(after("a word b", marked("a word b", 2, 7, "**"))).toBe(
      "a **|word|** b",
    );
    const bold = "a **word** b";
    expect(after(bold, marked(bold, 4, 8, "**"))).toBe("a |word| b");
    expect(after(bold, marked(bold, 2, 10, "**"))).toBe("a |word| b");
    expect(after("ab", marked("ab", 1, 1, "**"))).toBe("a**||**b");
  });

  it("makes a link of the words, with the address that is pasted on them", () => {
    const address = "https://example.com/a_(b)";
    expect(after("a word b", linked("a word b", 2, 6, address))).toBe(
      "a [word](https://example.com/a_%28b%29)|| b",
    );
    expect(after("a word b", linked("a word b", 2, 6))).toBe("a [word](||) b");
    expect(isAddress(" https://example.com ")).toBe(true);
    expect(isAddress("see https://example.com")).toBe(false);
  });

  it("puts {link} where the cursor is", () => {
    expect(after("Read it", withLink("Read it", 7))).toBe(
      "Read it\n\n{link}||",
    );
    expect(after("Read it", withLink("Read it", 4))).toBe("Read {link}|| it");
    expect(after("", withLink("", 0))).toBe("{link}||");
  });
});

describe("an address from a title", () => {
  it("has what the document takes", () => {
    expect(slugFor("Why your kettle has no screws")).toBe(
      "why-your-kettle-has-no-screws",
    );
    expect(slugFor("  Größe & Co.: it’s “fine” ")).toBe("grosse-co-its-fine");
    expect(slugFor("港")).toBe("");
    const long = slugFor("word ".repeat(40));
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long).toMatch(/word$/);
  });
});

describe("the beginning of a line", () => {
  /** The text with the selection in brackets, before and after. */
  const press = (marked: string, mark: "## " | "- ") => {
    const from = marked.indexOf("[");
    const to = marked.indexOf("]") - 1;
    const text = marked.replace(/[[\]]/g, "");
    const typed = begun(text, from, to, mark);
    const whole = text.slice(0, typed.from) + typed.text + text.slice(typed.to);
    const [start, end] = typed.select.map((at) => at + typed.from);
    return `${whole.slice(0, start)}[${whole.slice(start, end)}]${whole.slice(end)}`;
  };

  it.each([
    ["One\nTw[]o\nThree", "## ", "One\n## Tw[]o\nThree"],
    ["One\n## Tw[]o\nThree", "## ", "One\nTw[]o\nThree"],
    ["[]", "## ", "## []"],
    ["One\n\n[]", "- ", "One\n\n- []"],
    ["One\n[]\nTwo", "- ", "One\n\n- []\n\nTwo"],
    ["- One\n[]", "- ", "- One\n- []"],
    ["- On[]e", "## ", "## On[]e"],
    ["# On[]e", "## ", "## On[]e"],
    ["Say [it] now", "## ", "## Say [it] now"],
    ["[One\nTwo\n]Three", "- ", "[- One\n- Two]\nThree"],
    ["[- One\n- Two]", "- ", "[One\nTwo]"],
    ["[One\n\n- Two]", "- ", "[- One\n\n- Two]"],
  ] as const)("%j and %j make %j", (before, mark, after) => {
    expect(press(before, mark)).toBe(after);
  });
});
