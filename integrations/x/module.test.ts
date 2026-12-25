import { x } from "./module.js";

describe("the X module", () => {
  it("takes short posts and teasers, counted as X does", () => {
    expect(x.content).toMatchObject({
      shape: "short",
      roles: ["TEASER", "POST"],
      maxLength: 280,
      links: "clickable",
      returnsLink: "always",
      canonical: false,
      image: { use: "optional", maxBytes: 5 * 1024 * 1024, maxAlt: 1000 },
      video: {
        use: "optional",
        minSeconds: 0.5,
        maxSeconds: 1200,
        maxAlt: 1000,
      },
    });
    expect(x.content.count("See {link}")).toBe(27);
    expect(x.content.count("港 👋🏽")).toBe(5);
  });

  it("says what a post costs, on which day, and when to sign in again", () => {
    const notes = x.notes.join("\n");
    expect(notes).toMatch(/\$0\.015.*\$0\.20.*link/s);
    expect(notes).toMatch(/25 December 2026/);
    expect(notes).toMatch(/six months/);
    expect(notes).toMatch(/made with AI/);
  });
});
