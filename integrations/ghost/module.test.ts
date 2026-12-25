import { ghost } from "./module.js";

describe("the Ghost module", () => {
  it("takes the whole article with a cover, and always returns a link", () => {
    expect(ghost.content).toMatchObject({
      shape: "article",
      roles: ["MAIN", "COPY"],
      returnsLink: "always",
      canonical: true,
      image: { use: "optional" },
      video: { use: "none" },
    });
  });

  it("says that no email is sent", () => {
    expect(ghost.notes.join(" ")).toMatch(/No email is sent/);
    expect(ghost.notes.join(" ")).toMatch(/everybody can read/);
  });
});
