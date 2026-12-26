/**
 * The blog as readers get it, for the pages, the feeds and the public subgraph.
 * Everything comes from sealed copies. The publication's document only says
 * where the blog is now, and whether it is switched on.
 */
import { cleanLine } from "../../../lib/blog/escape.js";
import type { Article, Articles, Blog } from "../../../lib/blog/types.js";
import { logFailure } from "../errors.js";
import { inputOf } from "../publishing/copies.js";
import type { Directory } from "./directory.js";
import { forReaders } from "./files.js";
import { tagsOf, type Listed, type Shelf, type Spot } from "./shelf.js";

export interface ArticlesParts {
  shelf: Shelf;
  directory: Pick<Directory, "at">;
  /** Where files are served, without a slash at the end. */
  mediaBase: () => string;
}

/** Of a post or a publication. Whatever else was asked for isn't there. */
const isSlug = (text: string) => /^[a-z\d]+(?:-[a-z\d]+)*$/.test(text);
/** As long as a tag can be, and without what no database takes. */
const isTag = (text: string) => text.length <= 200 && !text.includes("\0");

const cursorOf = ({ out_at, slug }: Listed) => `${out_at} ${slug}`;

/** A reader can make up any. It is only ever compared with. */
function spotIn(cursor: string): Spot | undefined {
  const [outAt, slug = "", ...more] = cursor.split(" ");
  const time = new Date(outAt);
  const isOne =
    more.length === 0 &&
    isSlug(slug) &&
    !Number.isNaN(time.getTime()) &&
    time.toISOString() === outAt;
  return isOne ? { outAt, slug } : undefined;
}

export type BlogArticles = ReturnType<typeof createArticles>;

export function createArticles({ shelf, directory, mediaBase }: ArticlesParts) {
  /** Whose blog it is. A `Blog` itself tells readers no ids. */
  const owners = new WeakMap<Blog, string>();

  /** The article, if its sealed copy is there and whole. */
  async function articleOf(placed: Listed): Promise<Article | null> {
    const copy = await shelf.copyOf(placed);
    if (!copy) {
      logFailure(`Article ${placed.post_id}`, "its sealed copy is gone");
      return null;
    }
    const { main_url } = placed;
    let input: ReturnType<typeof inputOf>;
    try {
      input = inputOf(forReaders(copy), main_url ?? undefined, mediaBase());
    } catch (error) {
      logFailure(`Article ${placed.post_id} can't be shown`, error);
      return null;
    }
    const { title, excerpt, html, markdown, text } = input;
    const file = input.media.at(0);
    return {
      ...{ slug: placed.slug, title, excerpt, html, markdown, text },
      tags: tagsOf(placed),
      cover: file
        ? {
            url: file.url,
            alt: file.alt,
            width: file.width ?? 0,
            height: file.height ?? 0,
            mimeType: file.mimeType,
          }
        : null,
      author: copy.facts.author,
      publishedAt: new Date(placed.out_at),
      updatedAt: new Date(placed.changed_at),
      canonicalUrl: copy.isCanonical ? main_url : null,
    };
  }

  const wholes = async (all: Listed[]) =>
    (await Promise.all(all.map(articleOf))).filter((one) => one !== null);

  async function all(blog: Blog): Promise<Listed[]> {
    const publicationId = owners.get(blog);
    if (!publicationId) return [];
    const { items } = await shelf.page(publicationId, { first: Infinity });
    return items;
  }

  const NOTHING = { items: [], next: null };

  const articles = {
    async blog(slug) {
      const where = isSlug(slug) ? await directory.at(slug) : undefined;
      if (!where?.isOn) return null;
      const facts = await shelf.factsOf(where.publicationId);
      if (!facts) return null;
      const blog: Blog = {
        slug: where.slug,
        name: cleanLine(facts.name ?? ""),
        tagline: cleanLine(facts.tagline ?? ""),
        language: facts.language ?? "en",
        timezone: facts.timezone ?? "UTC",
        siteAddress: where.siteAddress,
      };
      owners.set(blog, where.publicationId);
      return blog;
    },

    async list(blog, { first, after, tag }) {
      const publicationId = owners.get(blog);
      const spot = after === undefined ? undefined : spotIn(after);
      const isWrong =
        (after !== undefined && !spot) || (tag !== undefined && !isTag(tag));
      if (!publicationId || isWrong) return NOTHING;
      const { items, hasMore } = await shelf.page(publicationId, {
        ...{ first, spot, tag },
      });
      const last = items.at(-1);
      return {
        items: await wholes(items),
        next: hasMore && last ? cursorOf(last) : null,
      };
    },

    async one(blog, slug) {
      const publicationId = owners.get(blog);
      if (!publicationId || !isSlug(slug)) return null;
      const placed = await shelf.bySlug(publicationId, slug);
      return placed ? articleOf(placed) : null;
    },

    async tags(blog) {
      const counts = new Map<string, number>();
      for (const one of await all(blog)) {
        for (const tag of tagsOf(one)) {
          counts.set(tag, (counts.get(tag) ?? 0) + 1);
        }
      }
      return [...counts]
        .map(([tag, count]) => ({ tag, count }))
        .toSorted((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : 1));
    },
  } satisfies Articles;

  return {
    ...articles,
    /** Every article, without its text: for the sitemap. */
    outline: async (blog: Blog) =>
      (await all(blog)).map(({ slug, changed_at, main_url }) => ({
        slug,
        updatedAt: new Date(changed_at),
        canonicalUrl: main_url,
      })),
  };
}
