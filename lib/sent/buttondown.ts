/**
 * The email that Buttondown sends, for the piece and for its preview. So it is
 * pure, and imports nothing of a server.
 */
import markdownit from "markdown-it";
import { PLACEHOLDER } from "../../integrations/buttondown/title.js";
import type { PublishInput } from "../../integrations/types.js";
import { oneLine } from "../text.js";

const md = markdownit();

/**
 * Buttondown fills in what stands in such brackets. It uses Django's templates,
 * where these tags write the brackets themselves:
 * https://docs.buttondown.com/templating and
 * https://docs.djangoproject.com/en/stable/ref/templates/builtins/#templatetag
 */
const TEMPLATE_TAGS: Record<string, string> = {
  "{{": "{% templatetag openvariable %}",
  "{%": "{% templatetag openblock %}",
  "{#": "{% templatetag opencomment %}",
};

/** Not escaped: with no backslash before it, or an even number of them. */
const BARE = String.raw`(?<=(?:^|[^\\])(?:\\\\)*)`;
const IN_BRACKETS = String.raw`(?:\\[^]|[^\\[\]]|\[(?:\\[^]|[^\\[\]])*\])*`;
const TARGET = [
  String.raw`\(\s*(?:<(?:\\.|[^\\<>\n])*>|(?:\\[^]|[^\\\s()<]|\((?:\\[^]|[^\\\s()])*\))*)`,
  String.raw`(?:\s+(?:"(?:\\[^]|[^\\"])*"|'(?:\\[^]|[^\\'])*'|\((?:\\[^]|[^\\()])*\)))?\s*\)`,
].join("");
const ADDRESS = String.raw`(?:https?:\/\/|mailto:)[^\s<>]*>|[^\s<>@]+@[^\s<>@]+>`;

/**
 * What needs a closer look: code in a line, an image, any other start of one,
 * and a `<` that doesn't start an address like `<https://…>`.
 */
const SPECIAL = new RegExp(
  [
    "(?<code>(?<ticks>`+)(?!`)[^]*?(?<!`)\\k<ticks>(?!`))",
    `${BARE}!\\[(?<alt>${IN_BRACKETS})\\](?:(?<target>${TARGET})|\\[(?<label>${IN_BRACKETS})\\])?`,
    `(?<open>${BARE}!\\[)`,
    `<(?!${ADDRESS})`,
  ].join("|"),
  "g",
);

interface Groups {
  code?: string;
  alt?: string;
  target?: string;
  label?: string;
  open?: string;
}

/** An address alone on a line, behind which Buttondown would show something. */
const LONE_ADDRESS = /^([ \t]*)(https?:\/\/[^\s<>]+)[ \t]*$/gm;

/** A part of the Markdown without blocks of code. */
function textForEmail(text: string, isImage: (label: string) => boolean) {
  const clean = (part: string): string =>
    part.replace(SPECIAL, (match: string, ...rest) => {
      const { code, alt, target, label, open } = rest.at(-1) as Groups;
      if (code !== undefined) return match;
      if (alt === undefined) return open === undefined ? "&lt;" : "!\\[";
      if (target === undefined && !isImage(label || alt)) {
        // It is no image, and Masthead shows it as it was typed.
        return `!\\[${clean(match.slice(2))}`;
      }
      const words = clean(alt).replace(/\s+/g, " ").trim();
      return words && `*${words}*`;
    });
  return clean(text.replace(LONE_ADDRESS, "$1<$2>"));
}

/** Reads HTML as such, to find what is left of it. */
const strict = markdownit({ html: true });

/** Whether an image or HTML is still in it, by the rules of Markdown. */
const hasLeftOver = (markdown: string) =>
  strict
    .parse(markdown, {})
    .flatMap((token) => [token, ...(token.children ?? [])])
    .some(({ type }) => /^(?:image|html_inline|html_block)$/.test(type));

/** Escapes every start of an image or of HTML, in code as well. */
const escapeAll = (markdown: string) =>
  markdown
    .replaceAll("![", "!\\[")
    .replace(new RegExp(`<(?!${ADDRESS})`, "g"), "&lt;");

/**
 * The post's Markdown for an email. Masthead shows HTML and template tags as
 * the text they are, while Buttondown would run them, so they are escaped.
 * Pictures from elsewhere become their description, as readers' mail programs
 * would load them from there.
 */
export function markdownForEmail(markdown: string): string {
  const env: Parameters<typeof md.parse>[1] = {};
  // For each line, where its block begins: code in a text ends with the block.
  const blockOf: number[] = [];
  const isCode = new Set<number>();
  for (const { type, map } of md.parse(markdown, env)) {
    if (!map) continue;
    const isBlockOfCode = type === "fence" || type === "code_block";
    if (!isBlockOfCode && type !== "inline") continue;
    for (let line = map[0]; line < map[1]; line++) {
      blockOf[line] = map[0];
      if (isBlockOfCode) isCode.add(line);
    }
  }
  const isImage = (label: string) =>
    Object.hasOwn(env.references ?? {}, md.utils.normalizeReference(label));

  const blocks: { text: string; from: number; code: boolean }[] = [];
  markdown.split("\n").forEach((text, line) => {
    const from = blockOf[line] ?? line;
    const last = blocks.at(-1);
    if (last?.from === from) last.text += `\n${text}`;
    else blocks.push({ text, from, code: isCode.has(line) });
  });
  const written = blocks
    .map(({ text, code }) => (code ? text : textForEmail(text, isImage)))
    .join("\n");
  // Such as code across the cells of a table. Rather a backslash too many than
  // a picture that nobody approved.
  const safe = hasLeftOver(written) ? escapeAll(written) : written;
  return safe.replace(PLACEHOLDER, (open) => TEMPLATE_TAGS[open]);
}

/** An image in Markdown. */
export const imageInMarkdown = (alt: string, url: string): string =>
  `![${alt.replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&")}](${url})`;

/** What stands in people's inboxes, before they open it. */
export const inboxOf = ({
  title,
  excerpt,
}: Pick<PublishInput, "title" | "excerpt">) => ({
  subject: oneLine(title),
  preview: excerpt.trim(),
});

const reader = markdownit({ linkify: true });
// Else a `&lt;` right behind an address is taken as part of it.
reader.inline.ruler.disable("linkify");

/**
 * What readers see of that Markdown, once Buttondown has filled in its
 * templates. Safe to put in a page: HTML in it is escaped, and images are gone.
 */
export const htmlOf = (markdown: string): string =>
  reader.render(
    Object.entries(TEMPLATE_TAGS).reduce(
      (text, [open, tag]) => text.replaceAll(tag, open),
      markdown,
    ),
  );
