import {
  countGraphemes,
  countWithLink,
  countX,
  fillLink,
  fit,
  shorten,
} from "./text.js";
import twitterText from "twitter-text";

const FAMILY = "👨‍👩‍👧";

describe("countGraphemes", () => {
  it.each([
    ["", 0],
    ["abc", 3],
    [FAMILY, 1],
    ["🇩🇪🇫🇷", 2],
    ["e\u0301", 1],
    ["مَرْحَبًا", 5],
    ["שלום", 4],
  ])("counts %j as %i", (text, count) => {
    expect(countGraphemes(text)).toBe(count);
  });
});

describe("countX", () => {
  it("counts every link as 23", () => {
    expect(countX("https://example.com/" + "a".repeat(200))).toBe(23);
    expect(countX("https://a.de")).toBe(23);
    expect(countX("see example.com")).toBe(4 + 23);
  });

  it("leaves punctuation after a link out of it", () => {
    expect(countX("https://example.com/x.")).toBe(24);
    expect(countX("(https://example.com/x)!")).toBe(26);
  });

  it.each([FAMILY, "🇩🇪", "👍🏽", "❤️", "1️⃣", "🐦‍🔥", "🧑‍🧑‍🧒"])(
    "counts the emoji %s as 2",
    (emoji) => {
      expect(countX(emoji)).toBe(2);
    },
  );

  it("counts {link} as the link that takes its place", () => {
    expect(countX("{link}")).toBe(23);
    expect(countX("a {link}.")).toBe(26);
    expect(countX("see:{link}{link}")).toBe(4 + 46);
  });

  it("weighs characters as X does", () => {
    expect(countX("a b")).toBe(3);
    expect(countX("日本語")).toBe(6);
    expect(countX("e\u0301")).toBe(1);
    expect(countX("שלום")).toBe(4);
    expect(countX("a".repeat(500))).toBe(500);
  });
});

describe("fit", () => {
  const graphemes = (text: string, max: number) =>
    fit(text, max, countGraphemes);

  it("returns a text that fits unchanged", () => {
    expect(graphemes("Hello world ", 12)).toBe("Hello world ");
  });

  it("cuts at a word and adds an ellipsis", () => {
    expect(graphemes("Hello wonderful world", 14)).toBe("Hello…");
    expect(graphemes("Hello wonderful world", 16)).toBe("Hello wonderful…");
  });

  it("drops punctuation before the ellipsis", () => {
    expect(graphemes("Hello, wonderful world", 9)).toBe("Hello…");
  });

  it("cuts right-to-left text at a word", () => {
    expect(graphemes("שלום עולם וברוכים הבאים", 12)).toBe("שלום עולם…");
  });

  it("cuts text without spaces at a word", () => {
    const result = graphemes("東京は日本の首都です", 6);
    expect(result).toBe("東京は日本…");
  });

  it("never splits an emoji", () => {
    expect(graphemes(FAMILY.repeat(5), 3)).toBe(`${FAMILY}${FAMILY}…`);
    expect(graphemes("🇩🇪🇫🇷🇮🇹", 2)).toBe("🇩🇪…");
  });

  it("keeps combining marks with their letter", () => {
    expect(graphemes("e\u0301".repeat(5), 3)).toBe("e\u0301e\u0301…");
  });

  it("cuts a word longer than the limit between graphemes", () => {
    expect(graphemes("Supercalifragilistic", 6)).toBe("Super…");
  });

  it("doesn't cut inside a word that would fit by itself", () => {
    expect(graphemes("Hello world", 5)).toBe("…");
  });

  it("never cuts inside a link", () => {
    const text =
      "Read https://example.com/a-very-long-path then https://b.de today";
    expect(graphemes(text, 45)).toBe("Read… https://b.de …");
  });

  it("keeps the ellipsis apart from a link that had punctuation", () => {
    expect(graphemes("See https://a.de/x, and then more", 21)).toBe(
      "See https://a.de/x …",
    );
  });

  it("needs no ellipsis when only space is too much", () => {
    expect(graphemes("Hello\n\n", 5)).toBe("Hello");
  });

  it("never cuts inside {link}", () => {
    expect(graphemes("Read {link} and then more", 9)).toBe("… {link}");
  });

  it.each([
    ["{link}", "words"],
    ["{link}", "#news #today"],
  ])("keeps %s and shortens the %s after it", (link, after) => {
    const text = `Read this ${link} ${after} and then even more`;
    expect(graphemes(text, 20)).toBe(`Read this ${link} …`);
  });

  it("shortens the text after {link} before the text before it", () => {
    expect(graphemes("Read {link} one two three", 17)).toBe("Read {link} one…");
    expect(graphemes("Read all of it {link} now", 17)).toBe("Read… {link} …");
  });

  it("keeps {link} at the start", () => {
    expect(graphemes("{link} is where the story goes on", 16)).toBe(
      "{link} is where…",
    );
  });

  it("keeps {link} in the middle of a long text", () => {
    expect(graphemes("One two three {link} four five six", 16)).toBe(
      "One… {link} …",
    );
  });

  it("cuts a long word after the link between graphemes", () => {
    expect(graphemes("{link} Supercalifragilisticexpialidocious", 16)).toBe(
      "{link} Supercal…",
    );
  });

  it("keeps the last of two links", () => {
    const text = "One https://a.de two https://b.de three four five";
    expect(graphemes(text, 24)).toBe("One… https://b.de …");
  });

  it("keeps {link} rather than a real link", () => {
    const text = "Read {link} and also https://a.de/long-address";
    expect(graphemes(text, 20)).toBe("Read {link} and…");
  });

  it("keeps the last {link} of two", () => {
    expect(graphemes("{link} one two three {link}", 14)).toBe("… {link}");
  });

  it.each([
    "https://example.com and more",
    "Some words here https://example.com",
    "Some https://example.com words",
  ])("refuses a limit smaller than the link in %j", (text) => {
    expect(() => graphemes(text, 10)).toThrow(RangeError);
    expect(() => graphemes(text, 10)).toThrow("limit of 10");
  });

  it.each(["{link}", "https://example.com/x", "http://localhost:3000/p/a"])(
    "keeps %s at the end and shortens the text before it",
    (link) => {
      const text = `A rather long sentence about things ${link}`;
      const result = graphemes(text, link.length + 10);
      expect(result).toBe(`A rather… ${link}`);
    },
  );

  it.each([".", "!", ")", " 👉", "\n"])(
    "keeps a final link followed by %j",
    (after) => {
      const text = `A rather long sentence about things {link}${after}`;
      const result = graphemes(text, 17 + countGraphemes(after));
      expect(result.endsWith(`{link}${after}`.trimEnd())).toBe(true);
      expect(result.startsWith("A rather… ")).toBe(true);
    },
  );

  it("keeps the line break before a final link", () => {
    expect(graphemes("One two three four\n\n{link}", 14)).toBe(
      "One…\n\n{link}",
    );
  });

  it("gives the link alone when no text fits beside it", () => {
    expect(graphemes("Some words here {link}", 7)).toBe("{link}");
  });

  const URL_ = "https://example.com/a/rather/long/address";
  it.each([
    ["{link}", "{link} starts a text that goes on for a while #news #today"],
    ["{link}", "Some words before {link} and then some words after it."],
    ["{link}", "A text that ends with the place for its link: {link}"],
    ["{link}", "👨‍👩‍👧 שלום עולם {link} 東京は日本の首都です 🇩🇪🇫🇷"],
    ["{link}", `First ${URL_} then {link} then https://b.de too.`],
    [URL_, `Read https://a.de first, then ${URL_} and nothing else.`],
    [URL_, `Supercalifragilisticexpialidocious ${URL_} expialidocious`],
  ])("always fits and keeps %s in %j", (link, text) => {
    for (const count of [countX, countGraphemes]) {
      const smallest = count(link);
      expect(() => fit(text, smallest - 1, count)).toThrow(RangeError);
      for (let max = smallest; max <= count(text) + 1; max++) {
        const result = fit(text, max, count);
        expect(count(result), `at ${max}`).toBeLessThanOrEqual(max);
        expect(result, `at ${max}`).toContain(link);
      }
    }
  });

  it("counts with the function it is given", () => {
    const text = `${"word ".repeat(10)}https://example.com/${"a".repeat(100)}`;
    const result = fit(text, 40, countX);
    expect(countX(result)).toBeLessThanOrEqual(40);
    expect(result).toBe(
      `word word word… https://example.com/${"a".repeat(100)}`,
    );
  });

  const JAPANESE = "https://example.com/日本語のとても長いパス/ページ";
  const GREEK = "https://example.com/Ελληνικά-σελίδα-με-μεγάλο-όνομα";
  const HEBREW = "HTTPS://example.com/שלום/עולם?q=ארוך_(מאוד)";

  it.each([JAPANESE, GREEK, HEBREW])("never cuts the address %s", (url) => {
    const text = `Read this ${url} and then more words here`;
    for (const count of [countX, countGraphemes]) {
      for (let max = 1; max < count(text); max++) {
        let result: string;
        try {
          result = fit(text, max, count);
        } catch (error) {
          expect(error).toBeInstanceOf(RangeError);
          continue;
        }
        expect(result, `at ${max}`).toContain(url);
        expect(count(result), `at ${max}`).toBeLessThanOrEqual(max);
      }
    }
  });

  it("refuses rather than cut a non-ASCII address", () => {
    expect(() => graphemes(GREEK, 30)).toThrow(RangeError);
    expect(() => fit(`Read this ${JAPANESE} now`, 40, countX)).toThrow(
      RangeError,
    );
  });

  it.each([".", "。", "！", "）", "」", "”", '"', ">", "), and", "。続きの文"])(
    "ends an address before %s",
    (after) => {
      const url = "https://example.com/Ελληνικά";
      const text = `A rather long sentence ${url}${after} and more words`;
      expect(graphemes(text, url.length + 8)).toBe(`A… ${url} …`);
    },
  );

  it("keeps the brackets that belong to an address", () => {
    const url = "https://example.com/Ελλ_(α)";
    expect(graphemes(`A rather long sentence (${url})`, 40)).toBe(
      `A rather… ${url})`,
    );
  });

  it("keeps a symbol after the final link without an ellipsis", () => {
    const text = "A rather long sentence about things {link} → $";
    expect(graphemes(text, 20)).toBe("A rather… {link} → $");
  });

  it.each([0, -1])("is empty at a limit of %i without a link", (max) => {
    expect(graphemes("Hello world", max)).toBe("");
    expect(fit("Hello world", max, countX)).toBe("");
  });

  it("finds the cut with few counts in a long text", () => {
    let calls = 0;
    const counted = (text: string) => {
      calls++;
      return countGraphemes(text);
    };
    const result = fit("word ".repeat(4000), 10_000, counted);
    expect(result).toBe(`${"word ".repeat(1999)}word…`);
    expect(calls).toBeLessThan(30);
  });

  it("fits even when a longer cut can count for less", () => {
    // Counts the word "drei" as nothing, so the count isn't growing.
    const odd = (text: string) => countGraphemes(text.replace("drei", ""));
    const text = "eins zwei drei vier fünf sechs sieben";
    for (let max = 1; max < odd(text); max++) {
      expect(odd(fit(text, max, odd))).toBeLessThanOrEqual(max);
    }
  });
});

describe("fillLink", () => {
  it.each([
    [
      "https://a.de/?to={link}&t=1",
      "https://a.de/?to=https%3A%2F%2Fb.de%2F%3Fx%3D1%26y&t=1",
    ],
    [
      "https://a.de/?a={link}&b={link}",
      "https://a.de/?a=https%3A%2F%2Fb.de%2F%3Fx%3D1%26y&b=https%3A%2F%2Fb.de%2F%3Fx%3D1%26y",
    ],
    [
      "[a](https://a.de/{link})",
      "[a](https://a.de/https%3A%2F%2Fb.de%2F%3Fx%3D1%26y)",
    ],
    ["[https://a.de]({link})", "[https://a.de](https://b.de/?x=1&y)"],
    ["https://a.de {link}", "https://a.de https://b.de/?x=1&y"],
  ])("encodes it inside another address only: %s", (text, filled) => {
    expect(fillLink(text, "https://b.de/?x=1&y")).toBe(filled);
  });

  it("replaces every {link}", () => {
    expect(fillLink("{link} and {link}.", "https://a.de/x?a=$&")).toBe(
      "https://a.de/x?a=$& and https://a.de/x?a=$&.",
    );
  });

  it("takes http too", () => {
    expect(fillLink("{link}", "http://a.de")).toBe("http://a.de");
  });

  it.each([
    "javascript:alert(1)",
    "mailto:a@b.de",
    "ftp://a.de",
    "a.de",
    "https:a.de",
    "",
    "https://a.de/a b",
  ])("refuses the address %j", (url) => {
    expect(() => fillLink("{link}", url)).toThrow("http");
  });

  it("refuses to leave a {link} behind", () => {
    expect(() => fillLink("{link}", "https://a.de/{link}")).toThrow("{link}");
  });
});

describe("countWithLink", () => {
  it("counts each {link} at the length of the link", () => {
    const count = countWithLink(23);
    expect(count("Read 👨‍👩‍👧 {link}")).toBe(30);
    expect(count("{link}{link}")).toBe(46);
    expect(count("No link")).toBe(7);
  });
});

it("counts plain Latin text without cutting it, with the same result", () => {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const ranges = [
    [0x20, 0x7e],
    [0xa0, 0x2ff],
    [0x2010, 0x2027],
  ];
  const all = ranges.flatMap(([from, to]) =>
    Array.from({ length: to - from + 1 }, (_, at) =>
      String.fromCodePoint(from + at),
    ),
  );
  // Each beside each, as a grapheme is made of neighbours.
  const text = all.flatMap((one) => all.map((two) => one + two)).join("\n");
  expect(countGraphemes(text)).toBe([...segmenter.segment(text)].length);
});

describe("shorten", () => {
  const link = `https://example.com/harbour?utm_source=${"x".repeat(140)}`;
  const count = (text: string) => text.length;

  it.each([
    [`Read more: ${link}`, "Read more…"],
    [`Read more: ${link} and then some`, "Read more…"],
    [link, "…"],
    [`${link} after it`, "…"],
  ])("cuts before a link that doesn't fit: %s", (text, shortened) => {
    expect(shorten(text, 150, count)).toBe(shortened);
  });

  it("is `fit` where the link fits", () => {
    const text = `${"word ".repeat(40)}{link}`;
    expect(shorten(text, 50, count)).toBe(fit(text, 50, count));
  });

  it("never throws and never gives more than the limit", () => {
    const parts = ["a", " ", "word ", "{link}", link, "👋", ". ", "漢字"];
    let seed = 5;
    const below = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    for (let run = 0; run < 2000; run++) {
      const text = Array.from(
        { length: below(8) },
        () => parts[below(parts.length)],
      ).join("");
      const max = below(200);
      expect(count(shorten(text, max, count))).toBeLessThanOrEqual(max);
    }
  });
});

describe("countX on a long run without spaces", () => {
  const own = (text: string) => twitterText.parseTweet(text).weightedLength;
  const path = "harbour-news/".repeat(60);
  const p = "p".repeat(500);

  it.each([
    `Look: https://example.com/${path}?utm_source=x, and more.`,
    `(https://example.com/${path}) https://a.de/n`,
    "漢字の長い文章です。".repeat(80),
    `${"漢字。".repeat(200)}https://example.com/a${"漢字。".repeat(200)}`,
    "ü".repeat(1300),
    `${"a".repeat(600)} https://example.com/${path} end`,
    `Plan:https://intranet/${"a".repeat(600)}`,
    `https://a.de/Foo_(bar)_(baz(x(y)))/${p}`,
    `https://${"a".repeat(600)}`,
    `https://host.notanending/${p}`,
    `https://user@a.de/${p}`,
    `https://my_host.de/${p}`,
    `abchttps://a.de/${p}`,
    `https://a.de/${"ü|".repeat(300)}`,
    `${"x".repeat(495)}.a.de${p}`,
  ])("counts as twitter-text does: %#", (text) => {
    expect(countX(text)).toBe(own(text));
  });

  /** Random words from parts that decide what is a link. */
  const words = (seed: number) => {
    const below = (n: number) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return Math.floor((seed / 2 ** 32) * n);
    };
    const parts = [
      "https://",
      "http://",
      "a.de",
      "example.com",
      ".notanending",
      "user@",
      "_",
      "/",
      "/path",
      "?q=",
      "(",
      ")",
      "[",
      ".",
      ",",
      ":",
      "#",
      "$",
      "{link}",
      "👋",
      "e\u0301",
      "ü",
      "|",
      "漢",
      "。",
      "“",
      "©",
      "-",
    ];
    /** A run of about this many signs, with a few of the parts in it. */
    return (length: number) => {
      let word = "";
      const filler = ["a", "p", "漢", ".b", "-"][below(5)];
      while (word.length < length) {
        word += parts[below(parts.length)];
        if (below(3) === 0) word += filler.repeat(below(length / 4));
      }
      return word;
    };
  };
  const filled = (text: string) =>
    text.replaceAll("{link}", "·".repeat(23)).replace(/\p{RGI_Emoji}/gv, "字");

  it("counts random texts as twitter-text does, up to very long runs", () => {
    const word = words(7);
    for (let run = 0; run < 1500; run++) {
      const text = `${word(20)} ${word(400 + (run % 250))} ${word(30)}`;
      expect([text, countX(text)]).toStrictEqual([text, own(filled(text))]);
    }
  });

  it("is never lower than twitter-text on a run that it gets in parts", () => {
    const word = words(11);
    for (let run = 0; run < 600; run++) {
      const text = `${word(20)} ${word(1900 + (run % 400))} end`;
      expect(countX(text)).toBeGreaterThanOrEqual(own(filled(text)));
    }
  });

  it("stays close on such a run", () => {
    const japanese = "漢字の長い文章です。".repeat(300);
    expect(countX(japanese)).toBe(own(japanese));
    const link = `https://example.com/${path}${path}${path}`;
    expect(countX(`${link}${japanese}`)).toBe(own(`${link}${japanese}`));
    expect(countX(`${japanese}${link}`)).toBe(own(`${japanese}${link}`));
    // Every dot before two letters may be a link's.
    const bare = `${japanese}see.here`;
    expect(countX(bare) - own(bare)).toBeLessThanOrEqual(23);
  });

  it("is quick also where twitter-text isn't", () => {
    for (const run of ["a.", '"', "“", "·"]) {
      const from = performance.now();
      countX(`https://a.de/${run.repeat(100_000 / run.length)}a`);
      expect(performance.now() - from).toBeLessThan(2_000);
    }
  });
});
