import { describe, expect, it } from "vitest";
import { moduleById } from "../integrations/registry.js";
import { newChannel, whereLeads } from "./new-channel.js";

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

  it("names somebody's page at Medium, not Medium or another site", () => {
    const medium = moduleById("medium-import")!;
    for (const typed of [
      "https://medium.com/@putright",
      "https://medium.com/put-right",
      "https://putright.medium.com",
    ]) {
      expect(newChannel(medium, typed), typed).toMatchObject({ isReady: true });
    }
    for (const typed of [
      "https://example.com",
      "https://medium.com",
      "https://medium.com/me/stories",
      "https://medium.com/p/import",
      "https://notmedium.com/@putright",
      "https://www.medium.com",
    ]) {
      expect(newChannel(medium, typed), typed).toEqual({
        code: "INVALID_ADDRESS",
        message:
          "Enter the address of your own page or publication there, such as https://medium.com/@name.",
      });
    }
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
  it("leads to something on the page, to the page itself, or away", () => {
    const page = "https://example.com/@me";
    expect(whereLeads("https://example.com/@me/a-post?ref=1", page)).toBe(
      "there",
    );
    for (const link of [page, `${page}/`, `${page}/?a=1#top`]) {
      expect(whereLeads(link, page), link).toBe("start");
    }
    // As WordPress names a post if its links are plain.
    expect(whereLeads("https://a.example/?p=12", "https://a.example")).toBe(
      "there",
    );
    for (const link of ["https://a.example/?p=", "https://a.example/?page=2"]) {
      expect(whereLeads(link, "https://a.example"), link).toBe("start");
    }
    for (const link of [
      "https://example.com/@meg/a-post",
      "https://example.com/a-post",
      "http://example.com/@me/a-post",
      "https://example.com.evil.example/@me/a-post",
      "a-post",
    ]) {
      expect(whereLeads(link, page), link).toBe("elsewhere");
    }
    expect(whereLeads("https://a.example/p/1", "https://a.example")).toBe(
      "there",
    );
  });
});
