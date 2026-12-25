/**
 * What the blog's pages, feeds and API show. They get it through `Articles`,
 * from the sealed copies of what went out.
 */
export interface Blog {
  slug: string;
  name: string;
  tagline: string;
  language: string;
  timezone: string;
  /** Where articles live on a site of one's own, with `{slug}`. */
  siteAddress: string | null;
}

export interface Article {
  slug: string;
  title: string;
  excerpt: string;
  /** From `renderMarkdown`: the only markup that is taken as it is. */
  html: string;
  markdown: string;
  text: string;
  tags: string[];
  cover: {
    url: string;
    alt: string;
    width: number;
    height: number;
    mimeType: string;
  } | null;
  author: string | null;
  publishedAt: Date;
  updatedAt: Date;
  /** Set when the main place is elsewhere, such as for a copy. */
  canonicalUrl: string | null;
}

export interface Articles {
  /** Null also when the Blog module is off. */
  blog(slug: string): Promise<Blog | null>;
  /**
   * Newest first. `next` is the `after` of the following page. A cursor is not
   * secret, and `after` is whatever a reader made of one: parse it strictly as a
   * date and a slug, and only compare with them, never look them up. A slug or
   * a tag with a NUL is "not found", before any query; the same goes for `one`.
   */
  list(
    blog: Blog,
    options: { first: number; after?: string; tag?: string },
  ): Promise<{ items: Article[]; next: string | null }>;
  one(blog: Blog, slug: string): Promise<Article | null>;
  tags(blog: Blog): Promise<{ tag: string; count: number }[]>;
}
