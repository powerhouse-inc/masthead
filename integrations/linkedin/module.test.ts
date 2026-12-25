import { linkedin } from "./module.js";

const { count } = linkedin.content;

describe("the LinkedIn module", () => {
  it("takes short posts and teasers, and always returns a link", () => {
    expect(linkedin.content).toMatchObject({
      shape: "short",
      roles: ["TEASER", "POST"],
      maxLength: 3000,
      links: "clickable",
      returnsLink: "always",
      canonical: false,
      image: { use: "optional", maxBytes: 5_000_000, maxAlt: 4085 },
      video: {
        use: "optional",
        minSeconds: 3,
        maxSeconds: 1800,
        maxAlt: 4085,
      },
    });
    expect(linkedin.content.image).not.toMatchObject({
      types: expect.arrayContaining(["image/webp"]) as string[],
    });
  });

  it("says what a person needs, how long it lasts, and what isn't built", () => {
    const notes = linkedin.notes.join("\n");
    expect(notes).toMatch(/app of your own.*LinkedIn page/s);
    expect(notes).toMatch(/60 days/);
    expect(notes).toMatch(/company page/i);
    expect(notes).toMatch(/video.*look/i);
  });

  it.each([
    ["", 0],
    ["Grüße", 5],
    // LinkedIn doesn't say how it counts, so this is the longest way.
    ["👋🏽", 4],
    ["See {link}", 84],
  ])("counts %j with care", (text, length) => {
    expect(count(text)).toBe(length);
  });
});
