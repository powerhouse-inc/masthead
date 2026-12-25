import { hashnode } from "./module.js";

const { count } = hashnode.content;

describe("the Hashnode module", () => {
  it("takes the whole article with a cover, and always returns a link", () => {
    expect(hashnode.content).toMatchObject({
      shape: "article",
      roles: ["MAIN", "COPY"],
      returnsLink: "always",
      canonical: true,
      image: { use: "optional" },
      video: { use: "none" },
    });
  });

  it.each([
    ["abc", 3],
    ["ü", 2],
    ["<", 4],
    ['say "hi"\n', 12],
    ["{link}", 200],
  ])("counts %j in bytes", (text, bytes) => {
    expect(count(text)).toBe(bytes);
  });

  it("says that it is paid", () => {
    expect(hashnode.notes.join(" ")).toMatch(/Pro plan/);
  });

  it("says to look before sending again", () => {
    expect(hashnode.notes.join(" ")).toMatch(/before you send it again/);
  });
});
