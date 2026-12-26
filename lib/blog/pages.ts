/**
 * The built-in pages, as text. No script on any of them, and no request to
 * another server but for an article's images.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { cleanLine, cleanText, escape, scriptJson } from "./escape.js";
import {
  articleUrl,
  blogUrl,
  feedUrl,
  safeUrl,
  sealCursor,
  tagUrl,
} from "./links.js";
import { localeOf } from "./locale.js";
import { ICON, STYLE } from "./theme.js";
import type { Article, Blog } from "./types.js";

export const PAGE_SIZE = 20;

const GRAPHEMES = new Intl.Segmenter();

type Locale = ReturnType<typeof localeOf>;

const tag = (name: string, attrs: Record<string, string | undefined>) =>
  `<${name}${Object.entries(attrs)
    .map(([key, value]) =>
      value === undefined ? "" : ` ${key}="${escape(value)}"`,
    )
    .join("")}>`;

/** Marks the page's own words where they aren't in its language. */
const english = (locale: Locale) => (locale.ownWords ? "" : ' lang="en"');

/** The same for a line of text, which then also reads from the left. */
const line = (locale: Locale) =>
  locale.ownWords ? "" : ' lang="en" dir="ltr"';

const time = (date: Date, locale: Locale) =>
  `<time datetime="${date.toISOString()}"${locale.ownWords ? "" : ` lang="${escape(locale.dateLanguage)}"`}>${escape(locale.day(date))}</time>`;

const byline = (author: string, locale: Locale) =>
  `<span${line(locale)}>${locale.words.by} <bdi>${escape(author)}</bdi></span>`;

const titleOf = (article: Article, locale: Locale) =>
  article.title.trim() || locale.words.untitled;

/** Titles that would fill the screen in the large size get a smaller one. */
const size = (title: string, name: string) =>
  title.length > 80 ? `${name} long`.trim() : name;

const classed = (name: string) => (name ? ` class="${name}"` : "");

/** The blog with its lines cleaned, as pages and feeds show them. */
export const tidyBlog = (blog: Blog): Blog => ({
  ...blog,
  name: cleanLine(blog.name),
  tagline: cleanLine(blog.tagline),
});

/** The same for an article. Its slug stays: it is part of its address. */
export const tidyArticle = (article: Article): Article => ({
  ...article,
  title: cleanLine(article.title),
  excerpt: cleanLine(article.excerpt),
  author: article.author === null ? null : cleanLine(article.author),
  tags: article.tags.map(cleanLine),
  cover: article.cover && {
    ...article.cover,
    alt: cleanLine(article.cover.alt),
  },
});

/** The excerpt, or else the start of the text. */
export function summaryOf(article: Article): string {
  if (article.excerpt.trim()) return article.excerpt.trim();
  // The start is enough, and a long text would take long to go through.
  const text = article.text.slice(0, 2000).replace(/\s+/g, " ").trim();
  const chars = Array.from(GRAPHEMES.segment(text), (one) => one.segment);
  if (chars.length <= 160) return text;
  const start = chars.slice(0, 161).join("");
  const word = start.lastIndexOf(" ");
  return `${word > 80 ? start.slice(0, word) : chars.slice(0, 160).join("")}…`;
}

/** The cover, if its address is one that a page may show. It can be a video. */
export function coverOf(article: Article) {
  const url = safeUrl(article.cover?.url);
  if (!article.cover || !url) return null;
  const whole = (n: number) =>
    Number.isInteger(n) && n > 0 ? String(n) : undefined;
  const { alt, width, height, mimeType } = article.cover;
  return {
    url,
    alt,
    width: whole(width),
    height: whole(height),
    mimeType,
  };
}

export type Cover = NonNullable<ReturnType<typeof coverOf>>;

export const isVideo = ({ mimeType }: Pick<Cover, "mimeType">) =>
  mimeType.startsWith("video/");

/** The cover where only a picture will do. */
export function pictureOf(article: Article): Cover | null {
  const cover = coverOf(article);
  return cover && !isVideo(cover) ? cover : null;
}

const image = (
  { url, alt, width, height }: Cover,
  more: { class?: string; loading?: "lazy" } = {},
) => tag("img", { ...more, src: url, alt, width, height });

/** The cover as a page or a feed shows it. */
export function shown(cover: Cover): string {
  if (!isVideo(cover)) return image(cover);
  const { url, alt, width, height } = cover;
  // Its size and first picture only, until somebody presses play.
  return `${tag("video", {
    ...{ src: url, controls: "", playsinline: "", preload: "metadata" },
    ...{ width, height, "aria-label": alt || undefined },
  })}</video>`;
}

/**
 * The article's HTML, fit for a page: headings start below the title and skip no
 * level, and wide tables and code can be scrolled by keyboard. Only tags that
 * `renderMarkdown` wrote are touched: it escapes every `<` of the text.
 */
function prose(html: string, locale: Locale): string {
  const open: number[] = [];
  return html
    .replace(/<(\/?)h([1-6])>/g, (_match, end: string, level: string) => {
      if (end) return `</h${Math.min(open.length + 1, 6)}>`;
      while (open.length > 0 && open[open.length - 1] >= Number(level)) {
        open.pop();
      }
      open.push(Number(level));
      return `<h${Math.min(open.length + 1, 6)}>`;
    })
    .replaceAll(
      "<table>",
      `<div class="scroll" role="region" aria-label="${locale.words.table}" tabindex="0"><table>`,
    )
    .replaceAll("</table>", "</table></div>")
    .replaceAll("<pre>", '<pre tabindex="0">');
}

interface Head {
  title: string;
  description: string;
  canonical?: string;
  /** Open Graph and Twitter, and more for an article. */
  article?: Article;
  noindex?: boolean;
}

function head(blog: Blog | null, locale: Locale, base: string, page: Head) {
  const meta = (name: string, content: string | undefined) =>
    content
      ? tag("meta", {
          [/^(og|article):/.test(name) ? "property" : "name"]: name,
          content,
        })
      : "";
  const { article, canonical } = page;
  const cover = article ? pictureOf(article) : null;
  const media = article ? coverOf(article) : null;
  const film = media && isVideo(media) ? media : null;
  const shared = article ? titleOf(article, locale) : page.title;
  const lines = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escape(page.title)}</title>`,
    meta("description", page.description),
    page.noindex ? meta("robots", "noindex") : "",
    meta("color-scheme", "light dark"),
    tag("link", { rel: "icon", href: ICON }),
    canonical ? tag("link", { rel: "canonical", href: canonical }) : "",
    blog
      ? tag("link", {
          rel: "alternate",
          type: "application/rss+xml",
          title: blog.name,
          href: feedUrl(blog, "feed.xml", base),
        }) +
        tag("link", {
          rel: "alternate",
          type: "application/feed+json",
          title: blog.name,
          href: feedUrl(blog, "feed.json", base),
        })
      : "",
    blog && canonical
      ? [
          meta("og:type", article ? "article" : "website"),
          meta("og:site_name", blog.name),
          meta("og:title", shared),
          meta("og:description", page.description),
          meta("og:url", canonical),
          meta("og:locale", locale.language.replaceAll("-", "_")),
          meta("og:image", cover?.url),
          meta("og:image:alt", cover?.alt),
          meta("og:image:type", cover?.mimeType),
          meta("og:image:width", cover?.width),
          meta("og:image:height", cover?.height),
          meta("og:video", film?.url),
          meta("og:video:type", film?.mimeType),
          meta("og:video:width", film?.width),
          meta("og:video:height", film?.height),
          meta("twitter:card", cover ? "summary_large_image" : "summary"),
          meta("twitter:title", shared),
          meta("twitter:description", page.description),
          meta("twitter:image", cover?.url),
          meta("twitter:image:alt", cover?.alt),
        ].join("")
      : "",
  ];
  if (article && blog) {
    lines.push(
      meta("article:published_time", article.publishedAt.toISOString()),
      meta("article:modified_time", article.updatedAt.toISOString()),
      ...article.tags.map((one) => meta("article:tag", one)),
      `<script type="application/ld+json">${scriptJson({
        "@context": "https://schema.org",
        "@type": "Article",
        headline: shared,
        description: page.description || undefined,
        image: cover ? [cover.url] : undefined,
        datePublished: article.publishedAt.toISOString(),
        dateModified: article.updatedAt.toISOString(),
        author: article.author
          ? { "@type": "Person", name: article.author }
          : undefined,
        publisher: { "@type": "Organization", name: blog.name },
        inLanguage: locale.language,
        keywords: article.tags.length > 0 ? article.tags : undefined,
        mainEntityOfPage: canonical,
      })}</script>`,
    );
  }
  lines.push(`<style>${STYLE}</style>`);
  return lines.filter(Boolean).join("\n");
}

/** The whole page around what is in its `<main>`. */
function shell(
  blog: Blog | null,
  locale: Locale,
  base: string,
  options: Head & { main: string; column?: boolean; front?: boolean },
): string {
  const { words } = locale;
  const own = english(locale);
  const home = blog ? escape(blogUrl(blog, base)) : "";
  const name = blog ? `<bdi>${escape(blog.name)}</bdi>` : "";
  const column = options.column ? " column" : "";

  // Expanded is wide: a long word needs a smaller size to stay whole.
  const long = blog?.name.split(/\s+/).some((word) => word.length > 11);
  const header = options.front
    ? `<div class="wrap front"><h1 class="${long ? "name long" : "name"}">${name}</h1>${
        blog?.tagline.trim()
          ? `<p class="tagline" dir="auto">${escape(blog.tagline)}</p>`
          : ""
      }</div>`
    : `<div class="wrap slim${column}">${blog ? `<a class="name" href="${home}">${name}</a>` : '<span class="name">&#8203;</span>'}</div>`;

  const footer = blog
    ? `<footer${own}><nav class="wrap${column}"><span class="name">${name}</span><a href="${home}">${words.allArticles}</a><a href="${escape(feedUrl(blog, "feed.xml", base))}">${words.rss}</a><a href="${escape(feedUrl(blog, "feed.json", base))}">${words.jsonFeed}</a></nav></footer>`
    : "";

  return `<!DOCTYPE html>
<html lang="${escape(locale.language)}" dir="${locale.direction}">
<head>
${head(blog, locale, base, options)}
</head>
<body>
<a class="skip" href="#main"${own}>${words.skip}</a>
<header class="band">${header}</header>
<main id="main" class="wrap${column}">
${options.main}
</main>
${footer}
</body>
</html>
`;
}

const chips = (blog: Blog, tags: string[], base: string, name: string) =>
  tags.length === 0
    ? ""
    : `<ul class="chips ${name}">${tags
        .map(
          (one) =>
            `<li><a href="${escape(tagUrl(blog, one, base))}"><bdi>${escape(one)}</bdi></a></li>`,
        )
        .join("")}</ul>`;

export function articlePage(
  given: Blog,
  raw: Article,
  { base }: { base: string },
): string {
  const blog = tidyBlog(given);
  const article = tidyArticle(raw);
  const locale = localeOf(blog);
  const title = titleOf(article, locale);
  const cover = coverOf(article);
  const published = locale.day(article.publishedAt);
  const changed =
    article.updatedAt > article.publishedAt &&
    locale.day(article.updatedAt) !== published;

  const main = `<article>
<h1 class="${size(title, "title")}" dir="auto">${escape(title)}</h1>
${article.excerpt.trim() ? `<p class="standfirst" dir="auto">${escape(article.excerpt)}</p>` : ""}
<p class="byline">${article.author ? byline(article.author, locale) : ""}${time(article.publishedAt, locale)}${
    changed
      ? `<span${line(locale)}>${locale.words.updated} ${time(article.updatedAt, locale)}</span>`
      : ""
  }</p>
${cover ? `<figure class="cover">${shown(cover)}</figure>` : ""}
<div class="prose" dir="auto">
${prose(cleanText(article.html), locale)}</div>
${chips(blog, article.tags, base, "")}
</article>`;

  return shell(blog, locale, base, {
    title: `${title} – ${blog.name}`,
    description: summaryOf(article),
    canonical:
      safeUrl(article.canonicalUrl) ?? articleUrl(blog, article.slug, base),
    article,
    column: true,
    main,
  });
}

/** One article in a list. The first of the index is the lead. */
function entry(
  blog: Blog,
  article: Article,
  locale: Locale,
  base: string,
  { isFirst, isLead }: { isFirst: boolean; isLead: boolean },
) {
  const title = titleOf(article, locale);
  const cover = pictureOf(article);
  const heading = `<h2${classed(size(title, ""))} dir="auto"><a href="${escape(articleUrl(blog, article.slug, base))}">${escape(title)}</a></h2>`;
  const summary = summaryOf(article);
  const text = summary
    ? `<p class="summary" dir="auto">${escape(summary)}</p>`
    : "";
  const author = article.author ? byline(article.author, locale) : "";
  const date = time(article.publishedAt, locale);

  if (isLead) {
    return `<article class="${cover ? "lead covered" : "lead"}">${cover ? image(cover) : ""}${heading}${text}<p class="by">${author}${date}</p></article>`;
  }
  // On a phone, most of them are far below what is seen first.
  const small = {
    class: "thumb",
    ...(!isFirst && { loading: "lazy" as const }),
  };
  return `<article class="entry"><p class="when">${date}</p><div>${heading}${text}${author ? `<p class="by">${author}</p>` : ""}</div>${cover ? image(cover, small) : ""}</article>`;
}

/**
 * The index, or the page of a tag. `after` is the cursor this page was asked
 * with, and `next` the source's own, as `Articles.list` returns it.
 */
export function indexPage(
  given: Blog,
  { items, next }: { items: Article[]; next: string | null },
  {
    base,
    tag: asked,
    after,
    tags = [],
  }: {
    base: string;
    tag?: string;
    after?: string;
    tags?: { tag: string; count: number }[];
  },
): string {
  const blog = tidyBlog(given);
  const topic = asked === undefined ? undefined : cleanLine(asked);
  const locale = localeOf(blog);
  const { words } = locale;
  const own = english(locale);
  const sealed = sealCursor(blog, next);
  const address = (cursor?: string) =>
    topic === undefined
      ? blogUrl(blog, base, cursor)
      : tagUrl(blog, topic, base, cursor);

  const heading =
    topic === undefined
      ? ""
      : `<h1 class="heading"${line(locale)}>${words.tagged} <bdi>${escape(topic)}</bdi></h1>`;
  const topics =
    topic === undefined && after === undefined && tags.length > 0
      ? `<nav aria-label="${words.topics}"${own}>${chips(
          blog,
          tags.map((one) => cleanLine(one.tag)),
          base,
          "topics",
        )}</nav>`
      : "";
  const list =
    items.length === 0
      ? `<p class="empty"${line(locale)}>${topic === undefined ? words.nothing : words.noneTagged}</p>`
      : items
          .map((article, i) =>
            entry(blog, tidyArticle(article), locale, base, {
              isFirst: i === 0,
              isLead: i === 0 && topic === undefined && after === undefined,
            }),
          )
          .join("\n");
  const newest =
    after === undefined
      ? ""
      : `<a rel="first" href="${escape(address())}">${words.newest}</a>`;
  const older = sealed
    ? `<a rel="next" href="${escape(address(sealed))}">${words.older}</a>`
    : "";

  return shell(blog, locale, base, {
    title:
      topic === undefined
        ? blog.name
        : `${words.tagged} ${topic} – ${blog.name}`,
    description: blog.tagline,
    canonical: address(after),
    front: topic === undefined,
    main: [
      heading,
      topics,
      list,
      newest || older ? `<nav class="pages"${own}>${newest}${older}</nav>` : "",
    ]
      .filter(Boolean)
      .join("\n"),
  });
}

/** For an address with nothing behind it. `blog` is null if there is none. */
export function notFoundPage(
  given: Blog | null,
  { base }: { base: string },
): string {
  const blog = given && tidyBlog(given);
  const locale = localeOf(blog);
  const { words } = locale;
  return shell(blog, locale, base, {
    title: blog ? `${words.notFound} – ${blog.name}` : words.notFound,
    description: "",
    noindex: true,
    column: true,
    main: `<h1 class="heading"${line(locale)}>${words.notFound}</h1>
<p${line(locale)}>${words.notFoundText}</p>${
      blog
        ? `\n<p${line(locale)}><a href="${escape(blogUrl(blog, base))}">${words.allArticles}</a></p>`
        : ""
    }`,
  });
}

const hash = (text: string) =>
  btoa(String.fromCharCode(...sha256(new TextEncoder().encode(text))));

/** The only `style` attributes `renderMarkdown` writes: table columns. */
const ALIGNED = ["left", "center", "right"]
  .map((side) => `'sha256-${hash(`text-align:${side}`)}'`)
  .join(" ");

const PAGE_POLICY = [
  "default-src 'none'",
  `style-src 'sha256-${hash(STYLE)}'`,
  `style-src-attr 'unsafe-hashes' ${ALIGNED}`,
  "img-src https: 'self' data:",
  "media-src https: 'self'",
  "font-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const TYPES = {
  page: "text/html",
  rss: "application/rss+xml",
  jsonFeed: "application/feed+json",
  sitemap: "application/xml",
};

/** The headers that go with a page or a feed. */
export function headers(
  kind: keyof typeof TYPES,
  content: string,
): Record<string, string> {
  return {
    "content-type": `${TYPES[kind]}; charset=utf-8`,
    "content-security-policy":
      kind === "page"
        ? PAGE_POLICY
        : "default-src 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "cache-control": "public, max-age=60",
    etag: `"${hash(content).slice(0, 27)}"`,
  };
}
