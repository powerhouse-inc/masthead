/**
 * The Markdown of a post, as HTML for the blog and as plain text for places
 * that take no formatting. Shared by the API and the browser app.
 */
import markdownit, { type Token } from "markdown-it";
import { cleanText } from "./blog/escape.js";

const md = markdownit({ html: false, linkify: true });

// Applies to links and images alike. Anything else stays as written.
const isAllowed = (url: string) => /^(https?|mailto):/i.test(url);
md.validateLink = isAllowed;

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

/** How many texts `recent` keeps. */
const KEPT = 8;

/**
 * Keeps the last results of a pure function of a text. A check before a review
 * reads the same long text once for every channel.
 */
function recent<Result>(make: (text: string) => Result) {
  const kept = new Map<string, Result>();
  return (text: string): Result => {
    let result = kept.get(text);
    if (result === undefined) result = make(text);
    // The one just asked for is now the last to go.
    else kept.delete(text);
    kept.set(text, result);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
    return result;
  };
}

const rendered = recent((markdown) => {
  const env = {};
  const tokens = md.parse(cleanText(markdown), env);
  return {
    html: md.renderer.render(tokens, md.options, env),
    text: plainText(tokens),
  };
});

/**
 * `html` is safe to put in a page: raw HTML in the Markdown is escaped. `text`
 * is plain text and must be escaped like any other.
 */
export function renderMarkdown(markdown: string): {
  html: string;
  text: string;
} {
  return { ...rendered(markdown) };
}

/**
 * An address as it can stand anywhere in Markdown. These signs would end it or
 * mean something else. An underscore between letters means nothing, and
 * `utm_source` stays as it is.
 */
export const inMarkdown = (address: string): string =>
  address.replace(
    /[()*[\]<>\\`~|]|(?<![a-z\d])_|_(?![a-z\d])/gi,
    (sign) => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`,
  );

export interface Image {
  /** The address as the page uses it. */
  src: string;
  /** The same as a person reads it, for messages. */
  shown: string;
}

/** Parsed as the page is, but that an image may have any address. */
const images = recent((markdown) => {
  md.validateLink = () => true;
  try {
    const found = new Map<string, Image>();
    for (const { children } of md.parse(cleanText(markdown), {})) {
      for (const token of children ?? []) {
        if (token.type !== "image") continue;
        const src = String(token.attrGet("src"));
        found.set(src, { src, shown: md.normalizeLinkText(src) });
      }
    }
    return [...found.values()];
  } finally {
    md.validateLink = isAllowed;
  }
});

/**
 * Every image in the text, each address once, also of those that
 * `renderMarkdown` leaves as written because of their address.
 */
export function imagesIn(markdown: string): Image[] {
  return markdown.includes("![") ? [...images(markdown)] : [];
}

// ── giving images another address ─────────────────────────────────────────

const finder = markdownit({ html: false, linkify: false });
finder.validateLink = () => true;
/** How each image of a line is written, by the line's tokens. */
const written = new WeakMap<Token[], string[]>();
finder.inline.ruler.before("image", "note-image", (state, silent) => {
  if (silent || !state.src.startsWith("![", state.pos)) return false;
  const start = state.pos;
  state.md.inline.skipToken(state);
  const raw = state.src.slice(start, state.pos);
  state.pos = start;
  if (raw.length > 1) {
    written.set(state.tokens, [...(written.get(state.tokens) ?? []), raw]);
  }
  return false;
});

interface Found {
  token: Token;
  raw: string;
}

/** Every image of the text in its order, also those that come again. */
const allImages = (markdown: string): Found[] =>
  finder.parse(markdown, {}).flatMap(({ children }) => {
    const raws = written.get(children ?? []) ?? [];
    return (children ?? [])
      .filter(({ type }) => type === "image")
      .map((token, index) => ({ token, raw: raws[index] }));
  });

const srcOf = ({ token }: Found) => String(token.attrGet("src"));

/** The same image at another address, written in the one form that needs no more. */
function rewritten({ token, raw }: Found, address: string): string {
  const { content } = token;
  // As it is written, so that the description keeps its form.
  const from = raw.indexOf(content);
  const label = from === 2 ? content : content.replace(/([\\[\]])/g, "\\$1");
  const title = token.attrGet("title");
  const quoted =
    title === null ? "" : ` "${String(title).replace(/(["\\])/g, "\\$1")}"`;
  return `![${label}](${address}${quoted})`;
}

/**
 * The text with each image at the address that `addressOf` gives for its `src`,
 * and those `left` that couldn't be moved. An address must need no escaping in
 * Markdown.
 */
export function withImages(
  markdown: string,
  addressOf: (src: string) => string,
): { markdown: string; left: string[] } {
  let text = cleanText(markdown);
  const left = new Set<string>();
  const toMove = () =>
    allImages(text).find((image) => {
      const src = srcOf(image);
      return addressOf(src) !== src && !moved.has(src) && !left.has(src);
    });
  // A new address isn't moved once more.
  const moved = new Set<string>();
  for (let image = toMove(); image; image = toMove()) {
    const src = srcOf(image);
    const address = addressOf(src);
    const count = (one: string, where: string) =>
      allImages(where).filter((other) => srcOf(other) === one).length;
    const [before, others] = [count(src, text), count(address, text)];
    const { raw } = image;
    const next = rewritten(image, address);
    let isMoved = false;
    // The same signs can also stand in a code block, where they mean nothing.
    for (let at = text.indexOf(raw); raw && at !== -1;) {
      const changed = text.slice(0, at) + next + text.slice(at + raw.length);
      if (
        count(src, changed) === before - 1 &&
        count(address, changed) === others + 1
      ) {
        text = changed;
        isMoved = true;
        break;
      }
      at = text.indexOf(raw, at + 1);
    }
    if (isMoved) moved.add(address);
    else left.add(src);
  }
  return { markdown: text, left: [...left] };
}
