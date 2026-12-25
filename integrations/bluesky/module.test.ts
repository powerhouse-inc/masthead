import { bluesky } from "./module.js";

const { count } = bluesky.content;

describe("the Bluesky module", () => {
  it("takes short posts and teasers, and always returns a link", () => {
    expect(bluesky.content).toMatchObject({
      shape: "short",
      roles: ["TEASER", "POST"],
      maxLength: 300,
      links: "clickable",
      returnsLink: "always",
      canonical: false,
      image: { use: "optional", maxBytes: 2_000_000 },
      video: { use: "optional", maxBytes: 100_000_000, maxSeconds: 180 },
    });
  });

  it.each([
    ["", 0],
    ["Grüße 👋🏽", 7],
    // Every letter of a link counts, so room is kept for a long one.
    ["{link}", 80],
    ["See https://example.com", 23],
  ])("counts %j", (text, length) => {
    expect(count(text)).toBe(length);
  });
});
