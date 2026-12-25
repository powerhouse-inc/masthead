import { countGraphemes } from "../../lib/text.js";
import { blog } from "./module.js";

describe("the blog module", () => {
  it("takes the main place or a copy, and always returns a link", () => {
    expect(blog.content).toMatchObject({
      roles: ["MAIN", "COPY"],
      returnsLink: "always",
      canonical: true,
      image: { use: "optional" },
      video: { use: "optional" },
    });
    expect(blog.delivery).toEqual({ kind: "blog" });
    expect(blog.content.count).toBe(countGraphemes);
  });
});
