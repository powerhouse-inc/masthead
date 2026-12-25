/**
 * The masthead-blog subgraph: the published articles, for anyone, to read.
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
import {
  articleUrl,
  openCursor,
  safeUrl,
  sealCursor,
} from "../../lib/blog/links.js";
import { articlesSource } from "../../lib/blog/source.js";
import type { Article, Blog } from "../../lib/blog/types.js";
import {
  MastheadArticle,
  MastheadArticlePage,
  MastheadBlog,
  MastheadBlogTag,
} from "./schema.js";

const FIRST = 20;
const MOST = 50;

const slug = ph.String({ required: true });

/** Passes on what is meant for the caller, and hides the rest. */
async function plainly<T>(name: string, answer: () => Promise<T>): Promise<T> {
  try {
    return await answer();
  } catch (error) {
    const sent = isAnswer(error) ? error : hidden(name, error);
    // Apollo sends the stack to the caller in development.
    sent.stack = sent.message;
    throw sent;
  }
}

/** Meant for the caller. By name: there may be two copies of `graphql`. */
const isAnswer = (error: unknown): error is Error =>
  error instanceof Error && error.name === "GraphQLError";

/** Logs a failure, and gives the caller what says nothing about it. */
function hidden(name: string, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  console.error(`[masthead] ${name} failed: ${reason}`);
  return new GraphQLError("Something went wrong. Try again in a moment.", {
    extensions: { code: "INTERNAL_SERVER_ERROR" },
  });
}

/** What `answer` says about a blog, or null if there is no such blog. */
const ofBlog = <T>(
  name: string,
  slug: string,
  answer: (blog: Blog) => Promise<T>,
): Promise<T | null> =>
  plainly(name, async () => {
    const blog = await articlesSource().blog(slug);
    return blog ? answer(blog) : null;
  });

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
        resolve: ({ args }) =>
          ofBlog("mastheadBlog", args.slug, (blog) =>
            Promise.resolve({
              slug: blog.slug,
              name: blog.name,
              tagline: blog.tagline,
              language: blog.language,
              timezone: blog.timezone,
              siteAddress: safeUrl(blog.siteAddress) && blog.siteAddress,
            }),
          ),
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
        resolve: ({ args, subgraph }) =>
          ofBlog("mastheadArticles", args.blog, async (blog) => {
            let after: string | undefined;
            if (typeof args.after === "string") {
              const opened = openCursor(blog, args.after);
              if (opened === null) {
                throw new GraphQLError(
                  "This isn't a cursor of this blog. Use the `next` of the page before, or leave `after` out.",
                  { extensions: { code: "BAD_USER_INPUT" } },
                );
              }
              after = opened;
            }
            const first = Math.min(Math.max(args.first ?? FIRST, 1), MOST);
            const { items, next } = await articlesSource().list(blog, {
              first,
              after,
              tag: args.tag ?? undefined,
            });
            return {
              items: items.map((one) => shown(blog, one, subgraph.blogBase)),
              next: sealCursor(blog, next),
            };
          }),
      }),

      schema.query("mastheadArticle", {
        description: "One article, or null if there is none at this slug.",
        args: { blog: slug, slug },
        type: ph.ref(MastheadArticle),
        resolve: ({ args, subgraph }) =>
          ofBlog("mastheadArticle", args.blog, async (blog) => {
            const one = await articlesSource().one(blog, args.slug);
            return one ? shown(blog, one, subgraph.blogBase) : null;
          }),
      }),

      schema.query("mastheadTags", {
        description:
          "A blog's tags and how many articles each has. Null if there is no such blog.",
        args: { blog: slug },
        type: ph.list(ph.ref(MastheadBlogTag, { required: true })),
        resolve: ({ args }) =>
          ofBlog("mastheadTags", args.blog, (blog) =>
            articlesSource().tags(blog),
          ),
      }),
    ];
  }
}
