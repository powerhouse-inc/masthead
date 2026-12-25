/**
 * The Markdown of a post, as HTML for the blog and as plain text for places
 * that take no formatting. Shared by the API and the browser app.
 */
import markdownit, { type Token } from "markdown-it";
import { cleanText } from "./blog/escape.js";

const md = markdownit({ html: false, linkify: true });

// Applies to links and images alike. Anything else stays as written.
md.validateLink = (url) => /^(https?|mailto):/i.test(url);

md.renderer.rules.link_open = (tokens, index, options, _env, self) => {
  tokens[index].attrSet("rel", "noopener noreferrer");
  return self.renderToken(tokens, index, options);
};

const image = md.renderer.rules.image;
md.renderer.rules.image = (tokens, index, options, env, self) => {
  const token = tokens[index];
  return /^https:/i.test(String(token.attrGet("src")))
    ? image(tokens, index, options, env, self)
    : md.utils.escapeHtml(inlineText(token.children ?? []));
};

/** Text of a line, with links written as `label (address)`. */
function inlineText(tokens: readonly Token[]): string {
  let text = "";
  const links: { href: string; from: number }[] = [];
  for (const token of tokens) {
    if (token.type === "link_open") {
      links.push({ href: String(token.attrGet("href")), from: text.length });
    } else if (token.type === "link_close") {
      const { href, from } = links.pop()!;
      const label = text.slice(from);
      const address = md.normalizeLinkText(href);
      // A bare address is its own label.
      const bare = [label, `mailto:${label}`, `http://${label}`];
      if (!bare.includes(address)) text += ` (${address})`;
    } else if (token.type === "image") {
      text += inlineText(token.children ?? []);
    } else if (token.type === "softbreak") {
      text += " ";
    } else if (token.type === "hardbreak") {
      text += "\n";
    } else {
      text += token.content;
    }
  }
  return text;
}

function plainText(tokens: readonly Token[]): string {
  let text = "";
  /** The next number of each open list, or null for a bulleted one. */
  const lists: (number | null)[] = [];
  const newLine = () => {
    if (text && !text.endsWith("\n")) text += "\n";
  };
  for (const token of tokens) {
    switch (token.type) {
      case "inline":
        text += inlineText(token.children ?? []);
        break;
      case "fence":
      case "code_block":
        text += `${token.content}\n`;
        break;
      case "bullet_list_open":
        lists.push(null);
        break;
      case "ordered_list_open":
        lists.push(Number(token.attrGet("start") ?? 1));
        break;
      case "bullet_list_close":
      case "ordered_list_close":
        lists.pop();
        if (lists.length === 0) text += "\n";
        break;
      case "list_item_open": {
        newLine();
        const number = lists.at(-1);
        if (typeof number === "number") lists[lists.length - 1] = number + 1;
        text += "  ".repeat(lists.length - 1);
        text += typeof number === "number" ? `${number}. ` : "- ";
        break;
      }
      case "paragraph_close":
      case "heading_close":
        // Hidden in a list without blank lines.
        text += token.hidden ? "\n" : "\n\n";
        break;
      case "th_close":
      case "td_close":
        text += " | ";
        break;
      case "tr_close":
        text = `${text.replace(/ \| $/, "")}\n`;
        break;
      case "table_close":
        text += "\n";
        break;
    }
  }
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * `html` is safe to put in a page: raw HTML in the Markdown is escaped. `text`
 * is plain text and must be escaped like any other.
 */
export function renderMarkdown(markdown: string): {
  html: string;
  text: string;
} {
  const env = {};
  const tokens = md.parse(cleanText(markdown), env);
  return {
    html: md.renderer.render(tokens, md.options, env),
    text: plainText(tokens),
  };
}
