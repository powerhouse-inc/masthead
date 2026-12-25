import { slack } from "./module.js";

const { count } = slack.content;

describe("the Slack module", () => {
  it("takes short posts and teasers, and can't always give a link", () => {
    expect(slack.content).toMatchObject({
      shape: "short",
      roles: ["TEASER", "POST"],
      maxLength: 4000,
      links: "clickable",
      returnsLink: "sometimes",
      canonical: false,
      image: { use: "optional", maxAlt: 1000 },
      video: { use: "optional", maxAlt: 1000 },
    });
  });

  it.each([
    ["", 0],
    ["Grüße 👋🏽", 10],
    ["See {link}", 84],
    // As Slack gets them.
    ["a & <b>", 17],
  ])("counts %j", (text, length) => {
    expect(count(text)).toBe(length);
  });
});
