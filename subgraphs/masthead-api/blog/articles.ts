/**
 * The blog as readers get it, for the pages, the feeds and the public subgraph.
 * Everything comes from sealed copies. The publication's document only says
 * where the blog is now, and whether it is switched on.
 */
import { cleanLine } from "../../../lib/blog/escape.js";
import type { Article, Articles, Blog } from "../../../lib/blog/types.js";
import {
  publicationsAt,
  sharedIndex,
} from "../../../processors/post-index/queries.js";
import {
  findPublication,
  type DriveId,
  type PublicationDocument,
} from "../permissions/find.js";
import { logFailure } from "../errors.js";
import { inputOf } from "../publishing/copies.js";
import { forReaders } from "./files.js";
import { BLOG, tagsOf, type Placed, type Shelf, type Spot } from "./shelf.js";

export interface ArticlesParts {
  shelf: Shelf;
  /** Where articles live on a site of one's own, with `{slug}`. */
  siteAddressOf: (publicationId: string) => Promise<string | null>;
  /** Where files are served, without a slash at the end. */
  mediaBase: () => string;
}

/** Whether readers can open the blog, as an admin has switched it. */
export const isSwitchedOn = ({ state }: PublicationDocument): boolean =>
  state.global.channels.some(({ id, enabled }) => id === BLOG && enabled);

/** Of a post or a publication. Whatever else was asked for isn't there. */
const isSlug = (text: string) => /^[a-z\d]+(?:-[a-z\d]+)*$/.test(text);
/** As long as a tag can be, and without what no database takes. */
const isTag = (text: string) => text.length <= 200 && !text.includes("\0");

const cursorOf = ({ out_at, slug }: Placed) => `${out_at} ${slug}`;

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

export function createArticles({
  shelf,
  siteAddressOf,
  mediaBase,
}: ArticlesParts) {
  /** Whose blog it is. A `Blog` itself tells readers no ids. */
  const owners = new WeakMap<Blog, string>();

  async function publicationAt(
    slug: string,
  ): Promise<PublicationDocument | undefined> {
    const index = sharedIndex();
    if (!index) throw new Error("The index isn't there yet");
    for (const driveId of await publicationsAt(index, slug)) {
      const found = await findPublication(driveId as DriveId);
      if (found?.state.global.slug === slug) return found;
    }
    // Links from before it got another address still lead to it.
    const driveId = await shelf.driveOnceAt(slug);
    return driveId === undefined
      ? undefined
      : findPublication(driveId as DriveId);
  }

  async function blogOf(
    publication: PublicationDocument,
  ): Promise<Blog | null> {
    if (!isSwitchedOn(publication)) return null;
    const { id } = publication.header;
    // Before that, nobody needs to know that there is one.
    const facts = await shelf.factsOf(id);
    const { slug } = publication.state.global;
    if (!facts || !slug) return null;
    const blog: Blog = {
      slug,
      name: cleanLine(facts.name ?? ""),
      tagline: cleanLine(facts.tagline ?? ""),
      language: facts.language ?? "en",
      timezone: facts.timezone ?? "UTC",
      siteAddress: await siteAddressOf(id),
    };
    owners.set(blog, id);
    return blog;
  }

  /** The article, if its sealed copy is there and whole. */
  async function articleOf(placed: Placed): Promise<Article | null> {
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

  const wholes = async (all: Placed[]) =>
    (await Promise.all(all.map(articleOf))).filter((one) => one !== null);

  async function all(blog: Blog): Promise<Placed[]> {
    const publicationId = owners.get(blog);
    if (!publicationId) return [];
    const { items } = await shelf.page(publicationId, { first: Infinity });
    return items;
  }

  const NOTHING = { items: [], next: null };

  const articles = {
    async blog(slug) {
      if (!isSlug(slug)) return null;
      const publication = await publicationAt(slug);
      return publication ? blogOf(publication) : null;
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
    blogOf,

    /** Every article, without its text: for the sitemap. */
    outline: async (blog: Blog) =>
      (await all(blog)).map(({ slug, changed_at, main_url }) => ({
        slug,
        updatedAt: new Date(changed_at),
        canonicalUrl: main_url,
      })),
  };
}
