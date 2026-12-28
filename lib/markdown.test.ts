import {
  fixedImages,
  imagesIn,
  renderMarkdown,
  withCopies,
  withImages,
} from "./markdown.js";

const html = (md: string) => renderMarkdown(md).html;
const text = (md: string) => renderMarkdown(md).text;

describe("renderMarkdown html", () => {
  it("renders Markdown", () => {
    expect(html("# Title\n\nSome *words*.")).toBe(
      "<h1>Title</h1>\n<p>Some <em>words</em>.</p>\n",
    );
  });

  it("leaves raw HTML off", () => {
    expect(html("<script>x</script>")).not.toContain("<script");
    expect(html('a <img src="x" onerror="y">')).not.toContain("<img");
  });

  it.each([
    "[a](javascript:x)",
    "[a](JavaScript:x)",
    "[a](&#106;avascript:x)",
    "[a](data:text/html,x)",
    "[a](vbscript:x)",
    "[a](file:///etc/passwd)",
    "[a](ftp://a.de)",
    "[a](//a.de)",
    "[a](/relative)",
    "<javascript:x>",
    "![a](javascript:x)",
  ])("makes no tag from %s", (md) => {
    expect(html(md)).not.toMatch(/<a|<img/);
  });

  it.each(["http://a.de", "https://a.de", "mailto:a@b.de"])(
    "keeps links to %s",
    (address) => {
      expect(html(`[a](${address})`)).toContain(`href="${address}"`);
    },
  );

  it("links bare addresses", () => {
    expect(html("see https://a.de/x.")).toContain('href="https://a.de/x"');
  });

  it("gives every link rel", () => {
    const result = html("[a](https://a.de) <https://b.de> https://c.de");
    expect(result.match(/rel="noopener noreferrer"/g)).toHaveLength(3);
  });

  it("shows images from https only", () => {
    expect(html("![A cat](https://a.de/c.png)")).toContain(
      '<img src="https://a.de/c.png" alt="A cat">',
    );
    expect(html("![A cat](http://a.de/c.png)")).toBe("<p>A cat</p>\n");
    expect(html("![A cat](mailto:a@b.de)")).toBe("<p>A cat</p>\n");
  });

  it("escapes the alt text of an image it doesn't show", () => {
    expect(html('![<b>"](http://a.de/c.png)')).toBe("<p>&lt;b&gt;&quot;</p>\n");
  });
});

describe("renderMarkdown text", () => {
  it("drops the marks and keeps paragraphs apart", () => {
    expect(text("# Title\n\nSome **bold** `code`\nwords.\n\n> Quoted")).toBe(
      "Title\n\nSome bold code words.\n\nQuoted",
    );
  });

  it("writes links as label (address)", () => {
    expect(text("See [the **docs**](https://a.de/d).")).toBe(
      "See the docs (https://a.de/d).",
    );
  });

  it.each(["https://a.de/ä", "a.de", "a@b.de", "<https://a.de>"])(
    "writes the bare address %s once",
    (address) => {
      expect(text(`See ${address}`)).toBe(
        `See ${address.replace(/[<>]/g, "")}`,
      );
    },
  );

  it("keeps lists", () => {
    expect(text("- one\n- two\n  - inner\n\n3. three\n4. four\n\nEnd")).toBe(
      "- one\n- two\n  - inner\n\n3. three\n4. four\n\nEnd",
    );
  });

  it("keeps code blocks and line breaks", () => {
    expect(text("a  \nb\n\n```\nx = 1\n\ny = 2\n```")).toBe(
      "a\nb\n\nx = 1\n\ny = 2",
    );
  });

  it("writes tables row by row", () => {
    expect(text("| a | b |\n| - | - |\n| 1 | 2 |")).toBe("a | b\n1 | 2");
  });

  it("writes an image as its alt text", () => {
    expect(text("![A cat](https://a.de/c.png)")).toBe("A cat");
  });

  it("is empty for an empty text", () => {
    expect(renderMarkdown("")).toEqual({ html: "", text: "" });
  });
});

describe("imagesIn", () => {
  it("gives the address the page uses, and one to read", () => {
    const text = "![a](https://a.de/%E4.png) ![b](<https://ü.de/a b.png>)";
    expect(imagesIn(text)).toStrictEqual([
      // No UTF-8, which only the address to read can't show.
      { src: "https://a.de/%E4.png", shown: "https://a.de/\ufffd.png" },
      { src: "https://xn--tda.de/a%20b.png", shown: "https://ü.de/a b.png" },
    ]);
  });
});

describe("withImages", () => {
  const at = (src: string) => `https://copies.example/${src.length}`;
  const swap = (markdown: string) => withImages(markdown, at);
  const PHOTO = "https://a.example/photo.jpg";

  it("gives each image its new address, and leaves the rest", () => {
    const text = `Hello ![A *cat*](${PHOTO} "Our cat") and [a link](${PHOTO}).`;
    expect(swap(text)).toEqual({
      markdown: `Hello ![A *cat*](${at(PHOTO)} "Our cat") and [a link](${PHOTO}).`,
      left: [],
    });
  });

  it("finds images however they are written", () => {
    for (const text of [
      `![][one]\n\n[one]: ${PHOTO} "Our \\"cat\\""`,
      `![one]\n\n[one]: ${PHOTO}`,
      `> - ![x](<${PHOTO}>)`,
      `[![x](${PHOTO})](https://b.example/)`,
      `![a](${PHOTO}) ![a](${PHOTO}) ![b](https://a.example/%C3%BC.png)`,
      `![b](https://a.example/ü.png?a=1&amp;b=2)`,
      `| a |\n|---|\n| ![x](${PHOTO}) |`,
    ]) {
      const { markdown, left } = swap(text);
      expect(left).toEqual([]);
      const addresses = imagesIn(markdown).map(({ src }) => src);
      expect(addresses.length).toBeGreaterThan(0);
      for (const address of addresses) {
        expect(address).toMatch(/^https:\/\/copies\.example\//);
      }
      // Everything else of the page stays as it is.
      const plain = (html: string) => html.replace(/src="[^"]*"/g, "src");
      expect(plain(renderMarkdown(markdown).html)).toBe(
        plain(renderMarkdown(text).html),
      );
    }
  });

  it("takes no time for many", () => {
    const image = (n: number) => `![x](https://a.example/${"n".repeat(n)}.png)`;
    const lines = Array.from(
      { length: 800 },
      (_, n) => `${n}: \`${image(n)}\` and ${image(n)}, again ${image(n)}`,
    );
    const start = performance.now();
    const { markdown, left } = swap(lines.join("\n\n"));
    expect(performance.now() - start).toBeLessThan(2000);
    expect(left).toEqual([]);
    expect(imagesIn(markdown)).toHaveLength(800);
    expect(markdown.match(/a\.example/g)).toHaveLength(800);
  });

  it("leaves what only looks like one, such as in a code block", () => {
    const image = `![x](${PHOTO})`;
    const text = `\`${image}\`\n\n    ${image}\n\n${image}\n\n\`\`\`\n${image}\n\`\`\``;
    const { markdown, left } = swap(text);
    expect(left).toEqual([]);
    expect(markdown.split(PHOTO)).toHaveLength(4);
    expect(renderMarkdown(markdown).html).toContain(`src="${at(PHOTO)}"`);
  });

  it("says which image it can't move", () => {
    // Over two lines of a quote, the text isn't there in one piece.
    const text = `> ![a cat\n> on a mat](${PHOTO})`;
    expect(swap(text)).toEqual({ markdown: text, left: [PHOTO] });
  });

  it("gives up in time if the same images stand in code again and again", () => {
    const line = Array.from(
      { length: 80 },
      (_, n) => `![a](https://a.example/${n}.png)`,
    ).join(" ");
    const code = Array(80).fill(line).join("\n");
    const start = performance.now();
    const { left } = withImages(`\`\`\`\n${code}\n\`\`\`\n\n${line}`, (src) =>
      src.replace("a.example", "b.example"),
    );
    expect(left.length).toBeGreaterThan(0);
    // It took 15 seconds, while nothing else could happen.
    expect(performance.now() - start).toBeLessThan(3000);
  });

  it("keeps an image where it is if there is no other address", () => {
    const text = `![x](${PHOTO})`;
    expect(withImages(text, (src) => src)).toEqual({
      markdown: text,
      left: [],
    });
  });
});

describe("withCopies", () => {
  /** As the publisher has them: a long name, and another one for each image. */
  const copyOf = (src: string) =>
    `https://masthead-media.invalid/${src.length}-${"0".repeat(36)}.png`;

  it("leaves exactly what the checks before a review have named", () => {
    let count = 0;
    // Around the limit of the slow search.
    for (let images = 40; images <= 48; images += 4) {
      for (let again = 6; again <= 10; again++) {
        const all = Array.from(
          { length: images },
          (_, n) => `![i](https://a.example/${n}.png)`,
        );
        const code = Array.from({ length: again }, () => all.join(" "));
        const text = `\`\`\`\n${code.join("\n")}\n\`\`\`\n\n${all.join("\n\n")}`;
        const named = fixedImages(text);
        const { markdown, left } = withCopies(text, copyOf);
        expect(left).toEqual(named);
        const others = imagesIn(markdown).filter(({ src }) =>
          src.startsWith("https://a.example/"),
        );
        expect(others.length === 0).toBe(named.length === 0);
        count += named.length > 0 ? 1 : 0;
      }
    }
    // Some are over the limit, and some aren't.
    expect(count).toBeGreaterThan(0);
    expect(count).toBeLessThan(15);
  }, 60_000);

  it("moves each image to its own copy, and nothing else", () => {
    const text =
      "![a](https://a.example/a.png) `https://masthead-copy.invalid/100000000` [l](https://a.example/a.png) ![b](https://a.example/bb.png) ![c](http://a.example/c.png)";
    const { markdown, left } = withCopies(text, copyOf);
    expect(left).toEqual([]);
    expect(markdown).toBe(
      text
        .replace(
          "![a](https://a.example/a.png",
          `![a](${copyOf("https://a.example/a.png")}`,
        )
        .replace(
          "https://a.example/bb.png",
          copyOf("https://a.example/bb.png"),
        ),
    );
  });
});
