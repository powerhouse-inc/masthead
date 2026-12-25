import { countGraphemes, countX, fillLink, fit } from "./text.js";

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
    const text = "Read https://example.com/a-very-long-path and then more";
    expect(graphemes(text, 20)).toBe("Read…");
    expect(graphemes(text, 45)).toBe(
      "Read https://example.com/a-very-long-path …",
    );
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
    expect(graphemes("Read {link} and then more", 9)).toBe("Read…");
  });

  it("drops a link that leads a text too long for it", () => {
    expect(graphemes("https://example.com/long and more", 10)).toBe("…");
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
      expect(result.endsWith(`{link}${after}`)).toBe(true);
      expect(result.startsWith("A rather… ")).toBe(true);
    },
  );

  it("keeps the line break before a final link", () => {
    expect(graphemes("One two three four\n\n{link}", 14)).toBe(
      "One…\n\n{link}",
    );
  });

  it("keeps several final links together", () => {
    expect(graphemes("One two three four {link} https://a.de", 30)).toBe(
      "One two… {link} https://a.de",
    );
  });

  it("gives the final link alone when no text fits beside it", () => {
    expect(graphemes("Some words here {link}", 7)).toBe("{link}");
    expect(graphemes("Some words here https://example.com", 5)).toBe(
      "https://example.com",
    );
  });

  it("counts with the function it is given", () => {
    const text = `${"word ".repeat(10)}https://example.com/${"a".repeat(100)}`;
    const result = fit(text, 40, countX);
    expect(countX(result)).toBeLessThanOrEqual(40);
    expect(result).toBe(
      `word word word… https://example.com/${"a".repeat(100)}`,
    );
  });
});

describe("fillLink", () => {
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
