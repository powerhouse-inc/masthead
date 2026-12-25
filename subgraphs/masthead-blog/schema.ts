/**
 * The types of the masthead-blog subgraph, as `ph` descriptors. Other sites
 * build on them: fields are added, never changed or removed. Their names start
 * with Masthead, because all subgraphs share one GraphQL schema.
 */
import { ph } from "document-model";

export const MastheadBlog = ph.object("MastheadBlog", {
  description: "A publication's blog.",
  fields: {
    slug: ph.String({ required: true }),
    name: ph.String({ required: true }),
    tagline: ph.String({ required: true }),
    language: ph.String({ required: true }),
    timezone: ph.String({
      required: true,
      description: "IANA name, for showing dates.",
    }),
    siteAddress: ph.String({
      description:
        "Where articles live on a site of one's own, with `{slug}`, if set.",
    }),
  },
});

export const MastheadBlogCover = ph.object("MastheadBlogCover", {
  fields: {
    url: ph.String({ required: true }),
    alt: ph.String({ required: true }),
    width: ph.Int({ required: true }),
    height: ph.Int({ required: true }),
    mimeType: ph.String({ required: true }),
  },
});

export const MastheadArticle = ph.object("MastheadArticle", {
  fields: {
    slug: ph.String({ required: true }),
    title: ph.String({ required: true }),
    excerpt: ph.String({ required: true }),
    html: ph.String({
      required: true,
      description: "The text as HTML that is safe to put in a page.",
    }),
    markdown: ph.String({ required: true }),
    text: ph.String({
      required: true,
      description: "Plain text. Escape it like any other.",
    }),
    tags: ph.list(ph.String({ required: true }), { required: true }),
    cover: ph.ref(MastheadBlogCover),
    author: ph.String({ description: "The author's name." }),
    publishedAt: ph.DateTime({ required: true }),
    updatedAt: ph.DateTime({ required: true }),
    canonicalUrl: ph.String({
      required: true,
      description:
        "The address to name as canonical: the main place's, or else the article's own.",
    }),
  },
});

export const MastheadArticlePage = ph.object("MastheadArticlePage", {
  fields: {
    items: ph.list(ph.ref(MastheadArticle, { required: true }), {
      required: true,
      description: "Newest first.",
    }),
    next: ph.String({
      description: "Pass as `after` for the following page. Null on the last.",
    }),
  },
});

export const MastheadBlogTag = ph.object("MastheadBlogTag", {
  fields: {
    tag: ph.String({ required: true }),
    count: ph.Int({ required: true }),
  },
});
