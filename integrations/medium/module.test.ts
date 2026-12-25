import { medium } from "./module.js";

describe("the Medium module", () => {
  it("takes the whole article with a cover, and always returns a link", () => {
    expect(medium.content).toMatchObject({
      shape: "article",
      roles: ["MAIN", "COPY"],
      returnsLink: "always",
      canonical: true,
      image: { use: "optional" },
      video: { use: "none" },
    });
  });

  it("says that Medium gives out no new tokens", () => {
    expect(medium.notes.join(" ")).toMatch(/gives out no new ones/);
    expect(medium.notes.join(" ")).toMatch(/Tables may not/);
  });

  it("says to look before sending again", () => {
    expect(medium.notes.join(" ")).toMatch(/before you send it again/);
  });
});
