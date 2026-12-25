import { dev } from "./module.js";

describe("the DEV module", () => {
  it("takes the whole article with a cover, and always returns a link", () => {
    expect(dev.content).toMatchObject({
      shape: "article",
      roles: ["MAIN", "COPY"],
      links: "clickable",
      returnsLink: "always",
      canonical: true,
      image: { use: "optional" },
      video: { use: "none" },
    });
    expect(dev.delivery).toMatchObject({
      kind: "piece",
      actionName: "publish",
    });
  });

  it("says that the alt text of the cover isn't sent", () => {
    expect(dev.notes.join(" ")).toMatch(/alt text isn't sent/);
  });

  it("says that a draft is checked before anybody sees it", () => {
    expect(dev.notes.join(" ")).toMatch(/draft.*checks.*only then/);
    expect(dev.notes.join(" ")).toMatch(/Tabs in code/);
  });
});
