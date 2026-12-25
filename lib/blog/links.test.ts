import {
  articleUrl,
  blogUrl,
  feedUrl,
  openCursor,
  safeUrl,
  sealCursor,
  tagUrl,
} from "./links.js";
import { BASE, blog } from "./testing.js";

describe("the link of an article", () => {
  it("is the built-in page without a site", () => {
    expect(articleUrl(blog(), "hello", BASE)).toBe(`${BASE}/the-daily/hello`);
  });

  it("is the site's address with the slug filled in", () => {
    const own = blog({ siteAddress: "https://blog.example.com/p/{slug}" });
    expect(articleUrl(own, "hello", BASE)).toBe(
      "https://blog.example.com/p/hello",
    );
  });

  it("can't leave its place through the slug", () => {
    const own = blog({
      siteAddress: "https://blog.example.com/p/{slug}?v={slug}",
    });
    expect(articleUrl(own, 'a/../"<?#', BASE)).toBe(
      "https://blog.example.com/p/a%2F..%2F%22%3C%3F%23?v=a%2F..%2F%22%3C%3F%23",
    );
    expect(articleUrl(blog(), "a/b", BASE)).toBe(`${BASE}/the-daily/a%2Fb`);
    expect(() => articleUrl(blog(), "\uD800", BASE)).not.toThrow();
  });

  it.each([
    "javascript:alert(1)//{slug}",
    "data:text/html,{slug}",
    "/relative/{slug}",
    "https://blog.example.com/no-placeholder",
    "",
  ])("ignores the site's address %j", (siteAddress) => {
    expect(articleUrl(blog({ siteAddress }), "hello", BASE)).toBe(
      `${BASE}/the-daily/hello`,
    );
  });
});

describe("the other addresses", () => {
  it("are under the blog's", () => {
    expect(blogUrl(blog(), BASE)).toBe(`${BASE}/the-daily`);
    expect(blogUrl(blog(), BASE, "abc")).toBe(`${BASE}/the-daily?after=abc`);
    expect(tagUrl(blog(), "a/b&c", BASE)).toBe(
      `${BASE}/the-daily?tag=a%2Fb%26c`,
    );
    expect(tagUrl(blog(), "x", BASE, "abc")).toBe(
      `${BASE}/the-daily?tag=x&after=abc`,
    );
    expect(feedUrl(blog(), "feed.xml", BASE)).toBe(
      `${BASE}/the-daily/feed.xml`,
    );
  });

  it("from outside must be web addresses", () => {
    expect(safeUrl("https://a.example/x y")).toBe("https://a.example/x%20y");
    for (const bad of [
      "javascript:x",
      " JAVASCRIPT:x",
      "data:x",
      "//a",
      "",
      null,
    ]) {
      expect(safeUrl(bad)).toBeNull();
    }
  });
});

describe("a cursor", () => {
  it("opens for its own blog only", () => {
    const sealed = sealCursor(blog(), "2027-01-12|hello ü")!;
    expect(sealed).toMatch(/^[\w-]+$/);
    expect(openCursor(blog(), sealed)).toBe("2027-01-12|hello ü");
    expect(openCursor(blog({ slug: "other" }), sealed)).toBeNull();
  });

  it("is never a bare number", () => {
    expect(sealCursor(blog(), "42")).not.toMatch(/^\d+$/);
    for (const bad of [
      "42",
      "",
      "!!!",
      btoa("[1]"),
      btoa('["the-daily",1]'),
      btoa("null"),
    ]) {
      expect(openCursor(blog(), bad)).toBeNull();
    }
  });

  it("is not read when it is long", () => {
    const sealed = sealCursor(blog(), "x".repeat(800))!;
    expect(sealed.length).toBeGreaterThan(1000);
    expect(openCursor(blog(), sealed)).toBeNull();
  });

  it("is none when there is no more", () => {
    expect(sealCursor(blog(), null)).toBeNull();
  });
});
