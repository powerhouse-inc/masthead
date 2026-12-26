import { inMarkdown, renderMarkdown } from "./markdown.js";
import { misplacedLink, renderWithLink } from "./markdown-link.js";
import { fillLink } from "./text.js";

const LINK = "https://daily.example/our-day";
const EVIL = "https://evil.example/login";

describe("the link in a text", () => {
  it("is put where the text says so, in every form", () => {
    const text = "[our *blog*]({link}), <{link}>, {link}.\n\n`{link}`";
    const { html, text: plain } = renderWithLink(text, `${LINK}?a=1&b=(2)`);
    const href = `${LINK}?a=1&amp;b=%282%29`;
    expect(html.match(/href="[^"]*"/g)).toEqual(
      Array(3).fill(`href="${href}"`),
    );
    expect(html).toContain(`<code>${href}</code>`);
    expect(plain).toContain(`our blog (${LINK}?a=1&b=(2))`);
  });

  it("never gives a text another meaning", () => {
    const text = `Read [our blog][{link}] and ![a][{link}].\n\n[${LINK}]: ${EVIL}`;
    const { html } = renderWithLink(text, LINK);
    expect(html).not.toContain(EVIL);
    expect(html).not.toContain("<img");
  });
});

describe("a {link} that would mean something else with another address", () => {
  it.each([
    ["the name of a link", `[our blog][{link}]\n\n[${LINK}]: ${EVIL}`],
    ["the name of an image", `![a][{link}]\n\n[${LINK}]: ${EVIL}`],
    ["its own name", `[{link}]\n\n[${LINK}]: ${EVIL}`],
    ["a part of a name", `[a][see {link}]\n\n[see ${LINK}]: ${EVIL}`],
    ["a name that nothing explains", "[our blog][{link}]"],
    ["what is explained", `[{link}]: ${EVIL}\n\n[a][b]`],
    ["the explanation", "[our blog][b]\n\n[b]: {link}"],
    ["a part of it", "[our blog][b]\n\n[b]: https://a.example/?to={link}"],
    ["its title", `[our blog][b]\n\n[b]: ${EVIL} "{link}"`],
  ])("is refused as %s", (_, text) => {
    expect(misplacedLink(text)).toBe("reference");
  });

  it.each(["![a]({link})", "![a](https://a.example/{link}.png)"])(
    "is refused as an image's address: %s",
    (text) => expect(misplacedLink(text)).toBe("image"),
  );

  it.each([
    "Read [our blog]({link}).",
    "First [here]({link}), then ![a](https://a.example/a.png).",
    "[a][b] and {link}\n\n[b]: https://a.example",
    "Share: https://a.example/?to={link}",
    "News [{link}]",
    "```\n[a][{link}]\n```",
    "No link, [a][b]\n\n[b]: https://a.example",
  ])("is taken otherwise: %s", (text) => {
    expect(misplacedLink(text)).toBeUndefined();
  });
});

it("changes nothing but itself, for random texts and links", () => {
  const LINKS = [
    LINK,
    "https://b.example/x_(y)?p=1&q=*2*#z",
    "https://c.example/",
  ];
  const PARTS = [
    ...["{link}", "[our blog]({link})", "[{link}]", "[a][{link}]", "[b][]"],
    ...["![a][{link}]", "![a]({link})", "![a](https://a.example/a.png)"],
    ...["[a][b]", "[a](https://a.example/?u={link})", "<{link}>", "`{link}`"],
    ...["*kettle*", "**{link}**", "_{link}_", "word", "{link}s", "({link})"],
    ...["https://a.example/?u={link}", "|", "[", "]", "!", "\\", "> ", "- "],
    ...["\n", "\n\n", "\n\n[b]: https://a.example\n\n", "\n\n[b]: {link}\n\n"],
    ...[`\n\n[{link}]: ${EVIL}\n\n`, "```\n", "\n| a | {link} |\n| - | - |\n"],
    ...LINKS.map((one) => `\n\n[${one}]: ${EVIL}\n\n`),
    ...LINKS.map((one) => `\n\n[${inMarkdown(one)}]: ${EVIL}\n\n`),
  ];
  let state = 1;
  const upTo = (most: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >> 8) % most;
  };
  let taken = 0;
  for (let n = 0; n < 6_000; n++) {
    const count = 1 + upTo(9);
    const text = Array.from({ length: count }, () => PARTS[upTo(PARTS.length)])
      .join(" ")
      .replaceAll(" \n", "\n")
      .replaceAll("\n ", "\n");
    if (misplacedLink(text)) continue;
    if (text.includes("{link}")) taken++;
    const seen = LINKS.map((link) => {
      const { html } = renderWithLink(text, link);
      // A platform reads the Markdown itself, and comes to the same tags.
      const there = renderMarkdown(fillLink(text, inMarkdown(link))).html;
      const tags = (page: string) => page.match(/<[^>]*>/g)?.join("");
      expect(tags(there), text).toBe(tags(html));
      const address = inMarkdown(link).replaceAll("&", "&amp;");
      return (
        html
          .replaceAll(encodeURIComponent(inMarkdown(link)), "THERE")
          .replaceAll(address, "THERE")
          .replaceAll(link.replaceAll("&", "&amp;"), "THERE")
          // Who writes the address of a post by hand always means that one.
          .replaceAll(/\[[^\]]*\]: https:\/\/evil[^<]*/g, "")
      );
    });
    expect(new Set(seen).size, `${text}\n${seen.join("\n")}`).toBe(1);
  }
  expect(taken).toBeGreaterThan(1000);
});
