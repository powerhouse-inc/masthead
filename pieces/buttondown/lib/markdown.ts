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

/** Code in a line, or a `<` that doesn't start an address like `<https://…>`. */
const CODE_OR_TAG =
  /(`+)(?!`)[^]*?(?<!`)\1(?!`)|<(?!(?:https?:\/\/|mailto:)[^\s<>]*>|[^\s<>@]+@[^\s<>@]+>)/g;

/**
 * The post's Markdown for an email. Masthead shows HTML and template tags as
 * the text they are, while Buttondown would run them, so they are escaped.
 */
export function markdownForEmail(markdown: string): string {
  const lines = markdown.split("\n");
  const isCode = new Set<number>();
  for (const { type, map } of md.parse(markdown, {})) {
    if ((type !== "fence" && type !== "code_block") || !map) continue;
    for (let line = map[0]; line < map[1]; line++) isCode.add(line);
  }
  const parts: string[] = [];
  let text: string[] = [];
  const endText = () => {
    if (text.length === 0) return;
    parts.push(
      text
        .join("\n")
        .replace(CODE_OR_TAG, (match, ticks?: string) =>
          ticks ? match : "&lt;",
        ),
    );
    text = [];
  };
  lines.forEach((line, index) => {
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
