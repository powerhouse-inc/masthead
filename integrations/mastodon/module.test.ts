import { mastodon } from "./module.js";

const { count } = mastodon.content;

describe("the Mastodon module", () => {
  it("takes short posts and teasers, and always returns a link", () => {
    expect(mastodon.content).toMatchObject({
      shape: "short",
      roles: ["TEASER", "POST"],
      maxLength: 500,
      links: "clickable",
      returnsLink: "always",
      canonical: false,
      image: { use: "optional", maxBytes: 16 * 1024 * 1024 },
      video: { use: "optional", maxBytes: 99 * 1024 * 1024 },
    });
  });

  it.each([
    ["", 0],
    ["Grüße 👋🏽", 7],
    // Every link is worth 23 characters, `{link}` too.
    ["{link}", 23],
    ["See {link}", 27],
    ["See https://example.com", 27],
    [`See https://example.com/${"a".repeat(200)} and {link}`, 55],
    // Without https:// it is no link there.
    ["See example.com", 15],
    // Only the name of a mention counts, not its server.
    ["Hi @anna@social.example!", 9],
    ["Hi @anna, mail a@b.example", 26],
    // A profile's address is a link, not a mention.
    ["https://social.example/@anna@other.example", 23],
  ])("counts %j as Mastodon does", (text, length) => {
    expect(count(text)).toBe(length);
  });
});
