/**
 * The masthead-blog subgraph: the published articles, for anyone, to read.
 * One request can ask for only so much: see `budget.ts`.
 *
 * It is apart from masthead-api so that nothing private is in reach: it reads no
 * documents, only what `articlesSource()` gives.
 */
import {
  Subgraph,
  type SchemaBuilder,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { GraphQLError } from "graphql";
import { publicGate, RETRY_AFTER, TooBusy } from "../../lib/blog/gate.js";
import {
  LONGEST_CURSOR,
  articleUrl,
  openCursor,
  safeUrl,
  sealCursor,
} from "../../lib/blog/links.js";
import { articlesSource } from "../../lib/blog/source.js";
import type { Article, Blog } from "../../lib/blog/types.js";
import { short, spend, tooMuch } from "./budget.js";
import {
  MastheadArticle,
  MastheadArticlePage,
  MastheadBlog,
  MastheadBlogTag,
} from "./schema.js";

const FIRST = 20;
const MOST = 50;
/** As long as a slug and a tag can be. */
const SLUG = 80;
const TAG = 200;

const slug = ph.String({ required: true });

/**
 * Answers when it is the caller's turn among all readers. Passes on what is meant
 * for them, and hides the rest.
 */
async function plainly<T>(name: string, answer: () => Promise<T>): Promise<T> {
  try {
    return await publicGate().run(answer);
  } catch (error) {
    const sent =
      error instanceof TooBusy
        ? tooManyReaders()
        : isAnswer(error)
          ? error
          : hidden(name, error);
    // Apollo sends the stack to the caller in development.
    sent.stack = sent.message;
    throw sent;
  }
}

/** Meant for the caller. By name: there may be two copies of `graphql`. */
const isAnswer = (error: unknown): error is Error =>
  error instanceof Error && error.name === "GraphQLError";

/** With the status and header that a cache or a client understands. */
const tooManyReaders = () =>
  new GraphQLError(
    "Too many readers are asking right now. Try again in a few seconds.",
    {
      extensions: {
        code: "TOO_BUSY",
        http: {
          status: 503,
          headers: new Map([["retry-after", String(RETRY_AFTER)]]),
        },
      },
    },
  );

/** Logs a failure, and gives the caller what says nothing about it. */
function hidden(name: string, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`[masthead] ${name} failed: ${reason}`);
  return new GraphQLError("Something went wrong. Try again in a moment.", {
    extensions: { code: "INTERNAL_SERVER_ERROR" },
  });
}

/** An article as the API gives it. `base` is where the built-in blogs live. */
function shown(blog: Blog, article: Article, base: string) {
  const { cover } = article;
  const url = safeUrl(cover?.url);
  const whole = (n: number) => (Number.isInteger(n) && n > 0 ? n : 0);
  return {
    slug: article.slug,
    title: article.title,
    excerpt: article.excerpt,
    html: article.html,
    markdown: article.markdown,
    text: article.text,
    tags: article.tags,
    cover:
      cover && url
        ? {
            url,
            alt: cover.alt,
            width: whole(cover.width),
            height: whole(cover.height),
            mimeType: cover.mimeType,
          }
        : null,
    author: article.author,
    publishedAt: article.publishedAt.toISOString(),
    updatedAt: article.updatedAt.toISOString(),
    canonicalUrl:
      safeUrl(article.canonicalUrl) ?? articleUrl(blog, article.slug, base),
  };
}

export class MastheadBlogSubgraph extends Subgraph {
  static override readonly subgraphName = "masthead-blog";

  /** Where the built-in blog's pages are served. */
  get blogBase(): string {
    return `${this.http.baseUrl.replace(/\/$/, "")}/blog`;
  }

  static override getSchema(
    schema: SchemaBuilder<MastheadBlogSubgraph>,
  ): readonly SubgraphSchemaEntry<MastheadBlogSubgraph>[] {
    return [
      schema.query("mastheadBlog", {
        description: "A publication's blog, or null if there is none.",
        args: { slug },
        type: ph.ref(MastheadBlog),
        resolve: ({ args, request, info }) =>
          plainly("mastheadBlog", async () => {
            short("slug", args.slug, SLUG);
            spend(request, info);
            const blog = await articlesSource().blog(args.slug);
            return (
              blog && {
                slug: blog.slug,
                name: blog.name,
                tagline: blog.tagline,
                language: blog.language,
                timezone: blog.timezone,
                siteAddress: safeUrl(blog.siteAddress) && blog.siteAddress,
              }
            );
          }),
      }),

      schema.query("mastheadArticles", {
        description:
          "A blog's articles, newest first. Null if there is no such blog.",
        args: {
          blog: slug,
          first: ph.Int({
            description: `How many: ${FIRST} if left out, at most ${MOST}.`,
          }),
          after: ph.String({ description: "The `next` of the page before." }),
          tag: ph.String(),
        },
        type: ph.ref(MastheadArticlePage),
        resolve: ({ args, request, info, subgraph }) =>
          plainly("mastheadArticles", async () => {
            short("blog", args.blog, SLUG);
            short("after", args.after, LONGEST_CURSOR);
            short("tag", args.tag, TAG);
            const first = Math.min(Math.max(args.first ?? FIRST, 1), MOST);
            const budget = spend(request, info, first);
            const blog = await articlesSource().blog(args.blog);
            if (!blog) return null;

            let after: string | undefined;
            if (typeof args.after === "string") {
              const opened = openCursor(blog, args.after);
              if (opened === null) {
                throw tooMuch(
                  "This isn't a cursor of this blog. Use the `next` of the page before, or leave `after` out.",
                );
              }
              after = opened;
            }
            const { items, next } = await articlesSource().list(blog, {
              first,
              after,
              tag: args.tag ?? undefined,
            });
            const found = items
              .slice(0, first)
              .map((one) => shown(blog, one, subgraph.blogBase));
            budget.send(found, "items.");
            return { items: found, next: sealCursor(blog, next) };
          }),
      }),

      schema.query("mastheadArticle", {
        description: "One article, or null if there is none at this slug.",
        args: { blog: slug, slug },
        type: ph.ref(MastheadArticle),
        resolve: ({ args, request, info, subgraph }) =>
          plainly("mastheadArticle", async () => {
            short("blog", args.blog, SLUG);
            short("slug", args.slug, SLUG);
            const budget = spend(request, info, 1);
            const blog = await articlesSource().blog(args.blog);
            const one = blog && (await articlesSource().one(blog, args.slug));
            if (!blog || !one) return null;
            const found = shown(blog, one, subgraph.blogBase);
            budget.send([found]);
            return found;
          }),
      }),

      schema.query("mastheadTags", {
        description:
          "A blog's tags and how many articles each has. Null if there is no such blog.",
        args: { blog: slug },
        type: ph.list(ph.ref(MastheadBlogTag, { required: true })),
        resolve: ({ args, request, info }) =>
          plainly("mastheadTags", async () => {
            short("blog", args.blog, SLUG);
            spend(request, info);
            const blog = await articlesSource().blog(args.blog);
            return blog && articlesSource().tags(blog);
          }),
      }),
    ];
  }
}
