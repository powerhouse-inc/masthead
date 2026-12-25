import { describe, expect, it } from "vitest";
import { moduleById } from "../integrations/registry.js";
import { isOnPage, newChannel } from "./new-channel.js";

const substack = moduleById("substack")!;
const x = moduleById("x")!;

describe("a new channel", () => {
  it("starts with the address, if people publish there by hand", () => {
    for (const typed of [
      "https://letters.example",
      " https://Letters.example/ ",
      "https://letters.example/?token=1#top",
    ]) {
      expect(newChannel(substack, typed)).toEqual({
        settings: [{ key: "address", value: "https://letters.example" }],
        isReady: true,
      });
    }
    expect(newChannel(substack, "https://example.com/@me/")).toMatchObject({
      settings: [{ value: "https://example.com/@me" }],
    });
  });

  it("isn't added without a good one", () => {
    for (const typed of [
      undefined,
      null,
      "",
      "letters.example",
      "http://letters.example",
      "https://me:secret@letters.example",
    ]) {
      expect(newChannel(substack, typed)).toMatchObject({
        code: "INVALID_ADDRESS",
      });
    }
  });

  it("has none where nobody would ever look at it", () => {
    expect(newChannel(x)).toEqual({ settings: [], isReady: false });
    expect(newChannel(x, "https://x.example")).toMatchObject({
      code: "ADDRESS_NOT_USED",
    });
  });
});

describe("a pasted link", () => {
  it("is on the page, and isn't the page itself", () => {
    const page = "https://example.com/@me";
    expect(isOnPage("https://example.com/@me/a-post?ref=1", page)).toBe(true);
    for (const link of [
      page,
      `${page}/`,
      "https://example.com/@meg/a-post",
      "https://example.com/a-post",
      "http://example.com/@me/a-post",
      "https://example.com.evil.example/@me/a-post",
      "a-post",
    ]) {
      expect(isOnPage(link, page), link).toBe(false);
    }
    expect(isOnPage("https://a.example/p/1", "https://a.example")).toBe(true);
  });
});
