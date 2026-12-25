import markdownit from "markdown-it";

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

const PLACEHOLDER = /\{[{%#]/g;

export const hasPlaceholder = (text: string): boolean =>
  text.search(PLACEHOLDER) !== -1;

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

/**
 * The post's Markdown for an email. Masthead shows HTML and template tags as
 * the text they are, while Buttondown would run them, so they are escaped.
 * Pictures from elsewhere become their description, as readers' mail programs
 * would load them from there.
 */
export function markdownForEmail(markdown: string): string {
  const env: Parameters<typeof md.parse>[1] = {};
  const isCode = new Set<number>();
  for (const { type, map } of md.parse(markdown, env)) {
    if ((type !== "fence" && type !== "code_block") || !map) continue;
    for (let line = map[0]; line < map[1]; line++) isCode.add(line);
  }
  const isImage = (label: string) =>
    Object.hasOwn(env.references ?? {}, md.utils.normalizeReference(label));

  const parts: string[] = [];
  let text: string[] = [];
  const endText = () => {
    if (text.length > 0) parts.push(textForEmail(text.join("\n"), isImage));
    text = [];
  };
  markdown.split("\n").forEach((line, index) => {
    if (!isCode.has(index)) {
      text.push(line);
      return;
    }
    endText();
    parts.push(line);
  });
  endText();
  return parts.join("\n").replace(PLACEHOLDER, (open) => TEMPLATE_TAGS[open]);
}

/** An image in Markdown. */
export const imageInMarkdown = (alt: string, url: string): string =>
  `![${alt.replace(/\s+/g, " ").replace(/[\\[\]]/g, "\\$&")}](${url})`;
