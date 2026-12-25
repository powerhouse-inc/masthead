import { discord } from "./module.js";

const { count } = discord.content;

describe("the Discord module", () => {
  it("takes short posts and teasers, and returns a link", () => {
    expect(discord.content).toMatchObject({
      shape: "short",
      roles: ["TEASER", "POST"],
      maxLength: 2000,
      links: "clickable",
      returnsLink: "always",
      canonical: false,
      image: { use: "optional", maxBytes: 20 * 1024 * 1024, maxAlt: 1024 },
      video: { use: "optional", maxBytes: 20 * 1024 * 1024, maxAlt: 1024 },
    });
  });

  it.each([
    ["", 0],
    // As cautious as can be: an emoji counts as its UTF-16 units.
    ["Grüße 👋🏽", 10],
    ["See {link}", 84],
    // As Discord gets them.
    ["*a* _b_", 11],
  ])("counts %j", (text, length) => {
    expect(count(text)).toBe(length);
  });
});
