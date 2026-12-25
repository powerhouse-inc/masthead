import { wordpress } from "./module.js";

describe("the WordPress module", () => {
  it("takes the whole article with a cover, and always returns a link", () => {
    expect(wordpress.content).toMatchObject({
      shape: "article",
      roles: ["MAIN", "COPY"],
      returnsLink: "always",
      canonical: true,
      image: { use: "optional" },
      video: { use: "none" },
    });
  });

  it("says how a copy names its original", () => {
    expect(wordpress.notes.join(" ")).toMatch(/First published at/);
    expect(wordpress.notes.join(" ")).toMatch(
      /your name.*default category.*as soon as it is uploaded/,
    );
  });
});
