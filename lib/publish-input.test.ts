import { describe, expect, it } from "vitest";
import { modules } from "../integrations/registry.js";
import { randomPost } from "../editors/masthead/dev/random-post.js";
import { publishInput } from "./publish-input.js";

const LINK = "https://putright.example/the-post?a=1&b=2";
const module = (id: string) => modules.find((one) => one.id === id)!;
const sending = {
  link: LINK,
  addressOf: ({ id }: { id: string }) => `https://masthead.example/m/${id}`,
  deliveryId: "d-1",
};

/** A post that goes to `id` in this role, with this text. */
function given(id: string, role: "MAIN" | "TEASER" | "COPY", text: string) {
  const { state, place } = randomPost(3, module(id));
  const main = { ...place, channelId: "main", role: "MAIN" as const };
  const own = { ...place, role, text };
  const destinations = role === "MAIN" ? [own] : [main, own];
  const post = { ...state, destinations, tags: ["one"] };
  return (link: string | null = LINK) =>
    publishInput(post, id, module(id), { ...sending, link });
}

describe("what a place is sent", () => {
  it("has the main post's link where the text says so", () => {
    const teaser = given("x", "TEASER", "Look: {link}.")();
    expect(teaser).toMatchObject({ text: `Look: ${LINK}.`, link: LINK });
    expect(teaser.canonicalUrl).toBeUndefined();
    const copy = given("dev", "COPY", "First [there]({link}), or {link}")();
    expect(copy).toMatchObject({ link: LINK, canonicalUrl: LINK });
    const address = LINK.replace("&", "&amp;");
    expect(copy.html).toContain(`<a href="${address}"`);
    expect(copy.html).toContain(`>${address}</a>`);
    expect(copy.markdown).toBe(`First [there](${LINK}), or ${LINK}`);
  });

  it("leaves it as typed where there is none", () => {
    expect(given("x", "TEASER", "Look: {link}")(null)).toMatchObject({
      text: "Look: {link}",
    });
    const main = given("blog", "MAIN", "Look: {link}")();
    expect(main.text).toBe("Look: {link}");
    expect(main).not.toHaveProperty("link");
    expect(main).not.toHaveProperty("canonicalUrl");
  });

  it("names a file by its address, with its size if that is known", () => {
    const { state } = randomPost(3, module("x"));
    const file = {
      id: "file",
      ref: "attachment://v1:file" as const,
      kind: "IMAGE" as const,
      alt: "A press",
      mimeType: "image/png",
      bytes: 28,
      width: 1200,
      height: null,
      seconds: null,
      aiGenerated: true,
    };
    const post = { ...state, media: [file], coverId: "file" };
    expect(publishInput(post, "x", module("x"), sending).media).toEqual([
      {
        url: "https://masthead.example/m/file",
        kind: "IMAGE",
        mimeType: "image/png",
        bytes: 28,
        alt: "A press",
        aiGenerated: true,
        width: 1200,
      },
    ]);
  });
});
