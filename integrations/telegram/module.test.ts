import { telegram } from "./module.js";

const { count } = telegram.content;

describe("the Telegram module", () => {
  it("takes posts, and returns a link for public chats only", () => {
    expect(telegram.content).toMatchObject({
      shape: "short",
      roles: ["TEASER", "POST"],
      maxLength: 4096,
      maxLengthWithMedia: 1024,
      links: "clickable",
      returnsLink: "sometimes",
      canonical: false,
      image: { use: "optional", maxBytes: 10_000_000 },
      video: { use: "optional", maxBytes: 50_000_000 },
    });
  });

  it("says that a text with a picture can be only a quarter as long", () => {
    expect(telegram.notes.join(" ")).toMatch(/1,024/);
  });

  it.each([
    ["", 0],
    // Telegram counts characters, not what looks like one.
    ["Grüße 👋🏽", 8],
    ["{link}", 80],
    ["See {link}", 84],
  ])("counts %j", (text, length) => {
    expect(count(text)).toBe(length);
  });
});
