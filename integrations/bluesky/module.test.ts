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
      // What a link card's thumbnail takes, so that it is said before the review.
      image: { use: "optional", maxBytes: 1_000_000 },
      video: { use: "optional", maxBytes: 100_000_000, maxSeconds: 180 },
    });
  });

  it("says that a link card's thumbnail has no alt text", () => {
    expect(bluesky.notes).toContain(
      "Images have up to 1 MB. On a teaser or copy the image becomes the thumbnail of the link’s card, which has no alt text.",
    );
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
