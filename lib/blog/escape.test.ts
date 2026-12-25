import { renderMarkdown } from "../markdown.js";
import { cleanLine, cleanText } from "./escape.js";

/** Control characters, halves of an emoji and what XML can't hold. */
const JUNK = "\u0000\u0008\u000b\u001f\uFFFE\uFFFF\uD83D.\uDE00";

describe("cleaning a text", () => {
  it("removes what no reader can take, and keeps the lines", () => {
    expect(cleanText(`a\n\tb${JUNK}c 😀`)).toBe("a\n\tb \uFFFD.\uFFFDc 😀");
  });

  it("keeps the words apart that a form feed or vertical tab did", () => {
    expect(cleanText("a\fb\vc\n\fd")).toBe("a b c\n d");
    expect(renderMarkdown("a\fb\vc").text).toBe("a b c");
  });

  it("makes one line without right-to-left overrides", () => {
    expect(cleanLine("a\u202Eb\u202Dc\r\nd\te")).toBe("abc d e");
    const isolated = "\u2066a\u2067b\u2068c\u2069";
    expect(cleanLine(isolated)).toBe(isolated);
  });

  it("happens to Markdown before it is rendered", () => {
    const { html, text } = renderMarkdown(
      `a${JUNK}b [x](https://e.example/\uD800)\n\n\`\`\`\n\u0008\n\`\`\``,
    );
    for (const output of [html, text]) {
      expect(cleanText(output)).toBe(output);
    }
  });
});
