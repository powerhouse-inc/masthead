/** Blogs and articles for the tests of the blog, plain and hostile. */
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import { SaxesParser } from "saxes";
import { renderMarkdown } from "../markdown.js";
import type { Article, Articles, Blog } from "./types.js";

export const BASE = "https://switchboard.example/api/@froid1911/masthead/blog";

/** Tries to get out of an element, an attribute, a script, CDATA and XML. */
export const HOSTILE = `"'><script>alert(1)</script></title></style></a><!-- ]]> &amp; & <img src=x onerror=alert(2)> \u0000\u0008\u000b\u2028\uFFFE\uD800`;

export const blog = (over: Partial<Blog> = {}): Blog => ({
  slug: "the-daily",
  name: "The Daily",
  tagline: "News from the workshop",
  language: "en",
  timezone: "Europe/Berlin",
  siteAddress: null,
  ...over,
});

export const article = (over: Partial<Article> = {}): Article => {
  const markdown = over.markdown ?? "Hello **there**.\n\n## More\n\nText.";
  return {
    slug: "hello",
    title: "Hello",
    excerpt: "A greeting.",
    ...renderMarkdown(markdown),
    markdown,
    tags: ["news"],
    cover: null,
    author: "Ada Lovelace",
    publishedAt: new Date("2027-01-12T23:30:00Z"),
    updatedAt: new Date("2027-01-12T23:30:00Z"),
    canonicalUrl: null,
    ...over,
  };
};

export const COVER = {
  url: "https://media.example/m/abc.jpg",
  alt: "A press",
  width: 1600,
  height: 900,
  mimeType: "image/jpeg",
};

/** Hostile in every place that takes text or an address. */
export const hostileBlog = () =>
  blog({
    name: HOSTILE,
    tagline: HOSTILE,
    language: HOSTILE,
    timezone: HOSTILE,
    siteAddress: `javascript:alert(1)//{slug}`,
  });

export const hostileArticle = () =>
  article({
    slug: HOSTILE,
    title: HOSTILE,
    excerpt: HOSTILE,
    author: HOSTILE,
    tags: [HOSTILE, "..", "a/b?c#d"],
    markdown: `# ${HOSTILE}\n\n[x](javascript:alert(3)) ![y"onload="a](https://e.example/i.png"onerror="b "t\\"><script>")\n\n\`\`\`"><script>\n</pre><script>\n\`\`\`\n\n<script>alert(4)</script>`,
    cover: {
      url: `javascript:alert(5)`,
      alt: HOSTILE,
      width: Number.NaN,
      height: -1,
      mimeType: HOSTILE,
    },
    canonicalUrl: `data:text/html,<script>alert(6)</script>`,
  });

/** The articles of one blog, newest first, as the later wiring would give. */
export function memoryArticles(of: Blog, all: Article[]) {
  const calls: unknown[] = [];
  const source: Articles = {
    blog: (slug) => Promise.resolve(slug === of.slug ? of : null),
    list: (_blog, options) => {
      calls.push(options);
      const found = all.filter(
        ({ tags }) => options.tag === undefined || tags.includes(options.tag),
      );
      const from = options.after
        ? found.findIndex(({ slug }) => slug === options.after) + 1
        : 0;
      const items = found.slice(from, from + options.first);
      const more = from + options.first < found.length;
      return Promise.resolve({
        items,
        next: more ? items.at(-1)!.slug : null,
      });
    },
    one: (_blog, slug) =>
      Promise.resolve(all.find((one) => one.slug === slug) ?? null),
    tags: () => {
      const counts = new Map<string, number>();
      for (const tag of all.flatMap(({ tags }) => tags)) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
      return Promise.resolve(
        [...counts].map(([tag, count]) => ({ tag, count })),
      );
    },
  };
  return { source, calls };
}

export interface Element {
  tag: string;
  attrs: Record<string, string>;
  /** The text in it and below. */
  text: string;
}

/** Every element of a page, in order, as a browser would read it. */
export function elements(html: string): Element[] {
  const found: Element[] = [];
  const walk = (node: DefaultTreeAdapterTypes.Node): string => {
    if (node.nodeName === "#text") {
      return (node as DefaultTreeAdapterTypes.TextNode).value;
    }
    const element =
      "tagName" in node
        ? {
            tag: node.tagName,
            attrs: Object.fromEntries(
              node.attrs.map(({ name, value }) => [name, value]),
            ),
            text: "",
          }
        : undefined;
    if (element) found.push(element);
    const text = "childNodes" in node ? node.childNodes.map(walk).join("") : "";
    if (element) element.text = text;
    return text;
  };
  walk(parse(html));
  return found;
}

/** The elements of an XML document with their text. Throws if it isn't one. */
export function xml(source: string): Element[] {
  const parser = new SaxesParser({ xmlns: true });
  const found: Element[] = [];
  const open: Element[] = [];
  parser.on("error", (error) => {
    throw error;
  });
  parser.on("opentag", (tag) => {
    const element = {
      tag: tag.name,
      attrs: Object.fromEntries(
        Object.values(tag.attributes).map(({ name, value }) => [name, value]),
      ),
      text: "",
    };
    found.push(element);
    open.push(element);
  });
  parser.on("text", (text) => {
    const last = open.at(-1);
    if (last) last.text += text;
  });
  parser.on("closetag", () => open.pop());
  parser.write(source).close();
  return found;
}
