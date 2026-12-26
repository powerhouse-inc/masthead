import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../../../../../lib/markdown.js";
import { withLoadButtons } from "./images.js";

const none = new Set<string>();
const shown = (markdown: string, wanted = none) =>
  withLoadButtons(renderMarkdown(markdown).html, wanted);

describe("images from other servers", () => {
  it("load only once somebody asks, by the server's name", () => {
    const text = "![A mill](https://example.com/1.png?a=1&b=2)";
    const html = shown(text);
    expect(html).not.toContain("<img");
    expect(html).toContain("Load image from example.com");
    expect(html).toContain("<small>A mill</small>");
    const wanted = new Set(["https://example.com/1.png?a=1&b=2"]);
    expect(shown(text, wanted)).toContain(
      '<img src="https://example.com/1.png?a=1&amp;b=2" alt="A mill" referrerpolicy="no-referrer"',
    );
  });

  it("keep one image apart from the next", () => {
    const html = shown(
      "![](https://a.example/1.png) ![](https://b.example/2.png)",
      new Set(["https://a.example/1.png"]),
    );
    expect(html.match(/<img/g)).toHaveLength(1);
    expect(html).toContain("Load image from b.example");
  });

  it("can't be broken out of", () => {
    const html = shown(
      '![x" onerror="alert(1)](https://example.com/"onerror="alert(2)) ![<script>](https://example.com/<b>)',
    );
    expect(html).not.toMatch(/<script|<b>|<img/);
    // Quotes in it stay inside the attribute.
    for (const [tag] of html.matchAll(/<button[^>]*>/g)) {
      expect(tag.replace(/"[^"]*"/g, "")).toMatch(
        /^<button type= class= data-src= data-alt=>$/,
      );
    }
  });
});
