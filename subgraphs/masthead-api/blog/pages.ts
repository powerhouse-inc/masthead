/**
 * The built-in blog's addresses: the index, the articles, the feeds and the
 * sitemap, for everybody. Whatever isn't out looks the same as what never was.
 */
import { jsonFeed, rssFeed, sitemap } from "../../../lib/blog/feeds.js";
import {
  publicGate,
  RETRY_AFTER,
  TooBusy,
  type Gate,
} from "../../../lib/blog/gate.js";
import { openCursor } from "../../../lib/blog/links.js";
import {
  articlePage,
  headers,
  indexPage,
  notFoundPage,
  PAGE_SIZE,
} from "../../../lib/blog/pages.js";
import type { Article, Blog } from "../../../lib/blog/types.js";
import { logFailure } from "../errors.js";
import type { BlogArticles } from "./articles.js";

export interface PagesParts {
  articles: BlogArticles;
  /** Where the built-in blogs live, without a slash at the end. */
  base: () => string;
  gate?: Gate;
}

interface Call {
  params: Record<string, string>;
}

/** Below the package's own address. The first that fits is the one. */
export interface Route {
  path: string;
  handler: (request: Request, call: Call) => Promise<Response>;
}

/** How many articles a feed has, unless they are long. */
const IN_FEED = 50;
const FEED_LENGTH = 2_000_000;
/** The most that a sitemap may have, with one for the index. */
const IN_SITEMAP = 49_999;
/** Topics on the first page, the most used ones. */
const TOPICS = 30;

const NO_STORE = { "cache-control": "no-store" };

type Kind = Parameters<typeof headers>[0];

/** The text, or only word that the reader has it already. */
function answer(request: Request, kind: Kind, text: string): Response {
  const all = headers(kind, text);
  const known = request.headers.get("if-none-match")?.split(",") ?? [];
  const isKnown = known.some(
    (one) => one.trim().replace(/^W\//, "") === all.etag,
  );
  return isKnown
    ? new Response(null, { status: 304, headers: all })
    : new Response(text, { headers: all });
}

const FULL =
  "Too many readers are here right now. Try again in a few seconds.\n";
/** It says nothing of the reason, which is in the log. */
const FAILED = "Something went wrong. Try again in a moment.\n";

const later = (text: string, seconds: number) =>
  new Response(text, {
    status: 503,
    headers: {
      ...NO_STORE,
      "content-type": "text/plain; charset=utf-8",
      "retry-after": String(seconds),
      "x-content-type-options": "nosniff",
    },
  });

export function pageRoutes({
  articles,
  base,
  gate = publicGate(),
}: PagesParts): Route[] {
  function nothing(blog: Blog | null): Response {
    const text = notFoundPage(blog, { base: base() });
    return new Response(text, {
      status: 404,
      headers: { ...headers("page", text), ...NO_STORE },
    });
  }

  /** Runs for a blog that is there, at its address of today. */
  const route = (
    path: string,
    show: (blog: Blog, request: Request, call: Call) => Promise<Response>,
  ): Route => {
    async function answerTo(request: Request, call: Call): Promise<Response> {
      const { blog: slug = "", article } = call.params;
      const blog = await articles.blog(slug);
      if (!blog) return nothing(null);
      if (blog.slug === slug) return show(blog, request, call);
      const rest = path
        .split("/")
        .slice(2)
        .map((part) => (part === ":article" ? article : part));
      const to = [base(), ...[blog.slug, ...rest].map(encodeURIComponent)];
      return new Response(null, {
        status: 301,
        // Another publication may have the old address one day.
        headers: {
          location: to.join("/"),
          "cache-control": "public, max-age=300",
        },
      });
    }
    return {
      path,
      async handler(request, call) {
        try {
          return await gate.run(() => answerTo(request, call));
        } catch (error) {
          if (error instanceof TooBusy) return later(FULL, RETRY_AFTER);
          logFailure("The blog can't be shown", error);
          return later(FAILED, 30);
        }
      },
    };
  };

  async function newest(blog: Blog): Promise<Article[]> {
    const found: Article[] = [];
    let after: string | undefined;
    let length = 0;
    while (found.length < IN_FEED && length < FEED_LENGTH) {
      const { items, next } = await articles.list(blog, { first: 5, after });
      for (const one of items) {
        length += one.html.length;
        if (found.length === 0 || length < FEED_LENGTH) found.push(one);
      }
      if (next === null) break;
      after = next;
    }
    return found.slice(0, IN_FEED);
  }

  return [
    route("blog/:blog/feed.xml", async (blog, request) =>
      answer(
        request,
        "rss",
        rssFeed(blog, await newest(blog), { base: base() }),
      ),
    ),
    route("blog/:blog/feed.json", async (blog, request) =>
      answer(
        request,
        "jsonFeed",
        jsonFeed(blog, await newest(blog), { base: base() }),
      ),
    ),
    route("blog/:blog/sitemap.xml", async (blog, request) => {
      const all = (await articles.outline(blog)).slice(0, IN_SITEMAP);
      return answer(request, "sitemap", sitemap(blog, all, { base: base() }));
    }),

    route("blog/:blog/:article", async (blog, request, { params }) => {
      const article = await articles.one(blog, params.article);
      if (!article) return nothing(blog);
      return answer(
        request,
        "page",
        articlePage(blog, article, { base: base() }),
      );
    }),

    route("blog/:blog", async (blog, request) => {
      const { searchParams } = new URL(request.url);
      const tag = searchParams.get("tag") ?? undefined;
      const sealed = searchParams.get("after") ?? undefined;
      const after = sealed === undefined ? undefined : openCursor(blog, sealed);
      if (after === null) return nothing(blog);
      const page = await articles.list(blog, { first: PAGE_SIZE, after, tag });
      const isWhole = tag === undefined && after === undefined;
      // So a made-up link can't put words of its own on the page.
      if (page.items.length === 0 && !isWhole) return nothing(blog);
      const tags = isWhole ? (await articles.tags(blog)).slice(0, TOPICS) : [];
      return answer(
        request,
        "page",
        indexPage(blog, page, { base: base(), tag, after: sealed, tags }),
      );
    }),
  ];
}
