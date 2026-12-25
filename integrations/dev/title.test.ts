import { lostInTitle, savedTitle, named } from "./title.js";

describe("DEV's titles", () => {
  it.each([
    "Plain words, with punctuation: (yes) - 'really'?!",
    "C++ < Rust | $5 = €4 ~ ^ ` > + ™ © ®",
    "Ünïcode, 日本語, हिन्दी, 42 and snake_case",
    "Emoji 🎉 👨‍👩‍👧 ☕ ✂️ 1️⃣ ↔",
  ])("keeps all of %j", (title) => {
    expect(lostInTitle(title)).toEqual([]);
    expect(savedTitle(title)).toBe(title);
  });

  it.each<[string, string[]]>([
    ["A → B", ["→"]],
    ["3 × 4 ≤ 12", ["×", "≤"]],
    ["x² and ½", ["²", "½"]],
    ["→ and → again, 25 °C ± 1", ["→", "°", "±"]],
  ])("names what DEV takes out of %j, each sign once", (title, signs) => {
    expect(lostInTitle(title)).toEqual(signs);
  });

  it("gives the title as DEV saves it", () => {
    expect(savedTitle(" A → B \n\t ×× C ")).toBe("A B C");
  });

  it.each(["Wer kommt\u00a0?", "\u00a0A\u2003\u00a0 B\u3000"])(
    "keeps the special spaces of %j, as Ruby does",
    (title) => {
      expect(savedTitle(title)).toBe(title);
    },
  );
});

it("doesn't name a byte order mark, which the piece takes", () => {
  expect(lostInTitle("\uFEFFA\uFEFFtitle")).toStrictEqual([]);
});

it("names an emoji of several signs as a whole", () => {
  const england = "🏴\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}";
  expect(lostInTitle(`Go ${england}!`)).toStrictEqual([england]);
  expect(named(england)).toBe(england);
  expect(lostInTitle("a\u200bb")).toStrictEqual(["\u200b"]);
  expect(named("\u200b")).toBe("U+200B");
});
