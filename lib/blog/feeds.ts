/** `feed.xml`, `feed.json` and `sitemap.xml`, as text. */
import { escape, json } from "./escape.js";
import { articleUrl, blogUrl, feedUrl, safeUrl } from "./links.js";
import { localeOf } from "./locale.js";
import {
  coverOf,
  isVideo,
  pictureOf,
  shown,
  summaryOf,
  tidyArticle,
  tidyBlog,
} from "./pages.js";
import type { Article, Blog } from "./types.js";

const element = (name: string, text: string) =>
  `<${name}>${escape(text)}</${name}>`;

/** Stays when the site moves, so readers don't see old articles as new. */
const idOf = (blog: Blog, article: Article) =>
  `urn:masthead:${encodeURIComponent(blog.slug.toWellFormed())}:${encodeURIComponent(article.slug.toWellFormed())}`;

const latest = (articles: Pick<Article, "updatedAt">[]) =>
  articles.length === 0
    ? null
    : new Date(
        articles.reduce((last, a) => Math.max(last, a.updatedAt.getTime()), 0),
      );

/** RSS 2.0, with the full text of each article. */
export function rssFeed(
  given: Blog,
  all: Article[],
  { base }: { base: string },
): string {
  const blog = tidyBlog(given);
  const articles = all.map(tidyArticle);
  const changed = latest(articles);
  const items = articles.map((article) => {
    const cover = coverOf(article);
    // The cover is part of the article, and RSS has no good place of its own.
    const full = cover
      ? `<p>${shown(cover)}</p>\n${article.html}`
      : article.html;
    return [
      "<item>",
      element("title", article.title),
      element("link", articleUrl(blog, article.slug, base)),
      `<guid isPermaLink="false">${escape(idOf(blog, article))}</guid>`,
      element("pubDate", article.publishedAt.toUTCString()),
      article.author ? element("dc:creator", article.author) : "",
      ...article.tags.map((tag) => element("category", tag)),
      element("description", summaryOf(article)),
      element("content:encoded", full),
      "</item>",
    ].join("");
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    "<channel>",
    element("title", blog.name),
    element("link", blogUrl(blog, base)),
    element("description", blog.tagline.trim() || blog.name),
    element("language", localeOf(blog).language),
    changed ? element("lastBuildDate", changed.toUTCString()) : "",
    `<atom:link rel="self" type="application/rss+xml" href="${escape(feedUrl(blog, "feed.xml", base))}"/>`,
    ...items,
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
}

/** What a player finds beside the text. */
function filmsOf(article: Article) {
  const cover = coverOf(article);
  return cover && isVideo(cover)
    ? [{ url: cover.url, mime_type: cover.mimeType }]
    : undefined;
}

/** JSON Feed 1.1. */
export function jsonFeed(
  given: Blog,
  all: Article[],
  { base }: { base: string },
): string {
  const blog = tidyBlog(given);
  const articles = all.map(tidyArticle);
  return json({
    version: "https://jsonfeed.org/version/1.1",
    title: blog.name,
    home_page_url: blogUrl(blog, base),
    feed_url: feedUrl(blog, "feed.json", base),
    description: blog.tagline.trim() || undefined,
    language: localeOf(blog).language,
    items: articles.map((article) => ({
      id: idOf(blog, article),
      url: articleUrl(blog, article.slug, base),
      title: article.title,
      summary: summaryOf(article) || undefined,
      content_html: article.html,
      image: pictureOf(article)?.url,
      attachments: filmsOf(article),
      date_published: article.publishedAt.toISOString(),
      date_modified: article.updatedAt.toISOString(),
      authors: article.author ? [{ name: article.author }] : undefined,
      tags: article.tags.length > 0 ? article.tags : undefined,
    })),
  });
}

/**
 * The index and the articles. Those whose main place is elsewhere are left out,
 * as their page here isn't the canonical one.
 */
export function sitemap(
  blog: Blog,
  articles: Pick<Article, "slug" | "updatedAt" | "canonicalUrl">[],
  { base }: { base: string },
): string {
  const url = (address: string, changed: Date | null) =>
    `<url>${element("loc", safeUrl(address) ?? address)}${changed ? element("lastmod", changed.toISOString()) : ""}</url>`;
  const own = articles.flatMap((article) => {
    const address = articleUrl(blog, article.slug, base);
    const main = safeUrl(article.canonicalUrl);
    return main && main !== safeUrl(address)
      ? []
      : [url(address, article.updatedAt)];
  });
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    url(blogUrl(blog, base), latest(articles)),
    ...own,
    "</urlset>",
    "",
  ].join("\n");
}
