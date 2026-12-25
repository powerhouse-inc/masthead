import { countGraphemes } from "../../lib/text.js";
import { webhook } from "./module.js";

describe("the webhook module", () => {
  it("takes the whole post in every role, and may return a link", () => {
    expect(webhook.content).toMatchObject({
      shape: "article",
      roles: ["MAIN", "TEASER", "COPY", "POST"],
      links: "clickable",
      returnsLink: "sometimes",
      canonical: true,
    });
    expect(webhook.content.maxLength).toBeUndefined();
    expect(webhook.content.count).toBe(countGraphemes);
  });

  it("takes every image and video that Masthead does", () => {
    const { image, video } = webhook.content;
    expect(image).toMatchObject({
      use: "optional",
      types: ["image/jpeg", "image/png", "image/webp", "image/gif"],
    });
    expect(video).toMatchObject({ use: "optional", types: ["video/mp4"] });
  });
});
