/**
 * What is on the blog. The ledger decides: an article is out while its delivery
 * is handed over or done, and nobody has taken it off. So it is gone the moment
 * the ledger says so, whatever else is still to be written.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { sql, type Selectable } from "kysely";
import type { Copy } from "../publishing/copies.js";
import type { Known } from "../publishing/results.js";
import { publishingTables, type PublishingDB } from "../publishing/tables.js";
import { filesIn, nameForReaders } from "./files.js";
import { blogTables, type BlogDB } from "./tables.js";

export const BLOG = "blog";

export type Placed = Selectable<BlogDB["articles"]>;
type Delivery = Selectable<PublishingDB["deliveries"]>;
type Facts = Copy["facts"]["publication"];

/** A place in the order of a list, newest first. */
export interface Spot {
  outAt: string;
  slug: string;
}

const SEEN = [
  ...(["post_id", "round", "copy_number", "state"] as const),
  ...(["unsure", "result", "off_at"] as const),
] as const;
type Seen = Pick<Delivery, (typeof SEEN)[number]>;

/** What a send came to that may be out. "Refused" and "stopped" are not. */
const MAY_BE_OUT: Known["kind"][] = ["sent", "unclear"];

/** Whether a post is out on a channel, or nobody can say that it isn't. */
export function mayBeOut({
  state,
  unsure,
  result,
}: Pick<Seen, "state" | "unsure" | "result">): boolean {
  if (unsure || state === "handed") return true;
  return (
    state === "known" &&
    result !== null &&
    MAY_BE_OUT.includes((JSON.parse(result) as Known).kind)
  );
}

/** Whether readers may see this copy. The only place that decides it. */
export function isOut(
  { round, number }: Pick<Placed, "round" | "number">,
  row: Seen | undefined,
): boolean {
  if (!row || row.off_at !== null || row.round !== round) return false;
  // Until it is out once more, a repeat leaves what readers have.
  return (row.unsure || row.copy_number === number) && mayBeOut(row);
}

/** What a site of one's own is told of an article, in a word. */
export const versionOf = ({ round, number }: Placed) =>
  `out ${round}.${number}`;
export const OFF = "off";

export const tagsOf = ({ tags }: Pick<Placed, "tags">) =>
  JSON.parse(tags) as string[];

/** How many are read at once while looking for those that are out. */
const CHUNK = 100;
/** The same if all of them are wanted. */
const ALL = 1000;

export type Shelf = ReturnType<typeof createShelf>;

export function createShelf(relationalDb: IRelationalDb) {
  const own = () => blogTables(relationalDb);
  const ledger = () => publishingTables(relationalDb);

  /** Those of the articles that are out, in the same order. */
  async function outOf(articles: Placed[]): Promise<Placed[]> {
    if (articles.length === 0) return [];
    const db = await ledger();
    const rows = await db
      .selectFrom("deliveries")
      .select(SEEN)
      .where("channel_id", "=", BLOG)
      .where(
        "post_id",
        "in",
        articles.map((one) => one.post_id),
      )
      .execute();
    const byPost = new Map(rows.map((row) => [row.post_id, row]));
    return articles.filter((one) => isOut(one, byPost.get(one.post_id)));
  }

  async function ofPost(postId: string): Promise<Placed | undefined> {
    const db = await own();
    return db
      .selectFrom("articles")
      .selectAll()
      .where("post_id", "=", postId)
      .executeTakeFirst();
  }

  /** So many articles after a spot, from the newest on, out or not. */
  async function after(
    publicationId: string,
    limit: number,
    spot?: Spot,
  ): Promise<Placed[]> {
    const db = await own();
    let query = db
      .selectFrom("articles")
      .selectAll()
      .where("publication_id", "=", publicationId);
    if (spot) {
      const { outAt, slug } = spot;
      query = query.where((eb) =>
        eb.or([
          eb("out_at", "<", outAt),
          eb.and([eb("out_at", "=", outAt), eb("slug", "<", slug)]),
        ]),
      );
    }
    return query
      .orderBy("out_at", "desc")
      .orderBy("slug", "desc")
      .limit(limit)
      .execute();
  }

  /** Everything of a publication that was ever out, and whether it still is. */
  async function everOut(
    publicationId: string,
  ): Promise<{ placed: Placed; isOut: boolean }[]> {
    const found: { placed: Placed; isOut: boolean }[] = [];
    let spot: Spot | undefined;
    for (;;) {
      const chunk = await after(publicationId, ALL, spot);
      const out = new Set(await outOf(chunk));
      found.push(
        ...chunk.map((placed) => ({ placed, isOut: out.has(placed) })),
      );
      const last = chunk.at(-1);
      if (!last || chunk.length < ALL) return found;
      spot = { outAt: last.out_at, slug: last.slug };
    }
  }

  return {
    ofPost,

    everOut,

    /**
     * Notes that a site knows of everything as it is now. Gives the newest that
     * was ever out.
     */
    async allTold(publicationId: string): Promise<Placed | undefined> {
      const all = await everOut(publicationId);
      const db = await own();
      await db
        .updateTable("articles")
        .set({ told: OFF })
        .where("publication_id", "=", publicationId)
        .execute();
      const out = all.flatMap(({ placed, isOut }) =>
        isOut ? [placed.post_id] : [],
      );
      if (out.length > 0) {
        await db
          .updateTable("articles")
          // As `versionOf` has it.
          .set({ told: sql<string>`'out ' || "round" || '.' || "number"` })
          .where("post_id", "in", out)
          .execute();
      }
      return all.at(0)?.placed;
    },

    /** The post's article, if readers see it. */
    async outOfPost(postId: string): Promise<Placed | undefined> {
      const placed = await ofPost(postId);
      return placed && (await outOf([placed])).at(0);
    },

    /**
     * Puts a sealed copy where readers can find it. Its files get their names
     * first, so an article never shows without them. Asked twice, it changes
     * nothing. Readers see it only while the ledger says so.
     */
    async put(
      article: Omit<Placed, "facts" | "tags" | "changed_at" | "told"> & {
        copy: Copy;
      },
    ): Promise<void> {
      const { copy, ...given } = article;
      const { post_id, round, number } = given;
      const before = await ofPost(post_id);
      const isSameRound = before?.round === round;
      if (isSameRound && before.number === number) return;
      const db = await own();
      const files = filesIn(copy);
      if (files.length > 0) {
        await db
          .insertInto("files")
          .values(
            files.map((file) => ({
              name: nameForReaders(file),
              post_id,
              file,
            })),
          )
          .onConflict((clash) => clash.column("name").doNothing())
          .execute();
      }
      const row = {
        ...given,
        facts: JSON.stringify(copy.facts.publication),
        tags: JSON.stringify([...new Set(copy.tags.filter(Boolean))]),
        // It went out before, and only its text has changed since.
        out_at: isSameRound ? before.out_at : given.out_at,
        changed_at: given.out_at,
      };
      await db
        .insertInto("articles")
        .values({ ...row, told: null })
        .onConflict((clash) => clash.column("post_id").doUpdateSet(row))
        .execute();
    },

    /** So many that are out, newest first, and whether there are more. */
    async page(
      publicationId: string,
      { first, spot, tag }: { first: number; spot?: Spot; tag?: string },
    ): Promise<{ items: Placed[]; hasMore: boolean }> {
      const items: Placed[] = [];
      const size = first === Infinity ? ALL : CHUNK;
      // One more than asked for. Only articles that are out are told of.
      while (items.length <= first) {
        const chunk = await after(publicationId, size, spot);
        const fitting = chunk.filter(
          (one) => tag === undefined || tagsOf(one).includes(tag),
        );
        items.push(...(await outOf(fitting)));
        const last = chunk.at(-1);
        if (!last || chunk.length < size) break;
        spot = { outAt: last.out_at, slug: last.slug };
      }
      return { items: items.slice(0, first), hasMore: items.length > first };
    },

    async bySlug(
      publicationId: string,
      slug: string,
    ): Promise<Placed | undefined> {
      const db = await own();
      const found = await db
        .selectFrom("articles")
        .selectAll()
        .where("publication_id", "=", publicationId)
        .where("slug", "=", slug)
        // The door lets no two posts have one address. If they do, the first.
        .orderBy("out_at")
        .orderBy("post_id")
        .execute();
      return (await outOf(found)).at(0);
    },

    /** The sealed copy of an article, word by word. */
    async copyOf({
      post_id,
      round,
      number,
    }: Pick<Placed, "post_id" | "round" | "number">): Promise<
      Copy | undefined
    > {
      const db = await ledger();
      const found = await db
        .selectFrom("sealed")
        .select("copy")
        .where("post_id", "=", post_id)
        .where("channel_id", "=", BLOG)
        .where("round", "=", round)
        .where("number", "=", number)
        .executeTakeFirst();
      return found && (JSON.parse(found.copy) as Copy);
    },

    /**
     * What readers were last told of the publication, or nothing if nothing of it
     * was ever out. It stays when its last article is taken down.
     */
    async factsOf(publicationId: string): Promise<Facts | undefined> {
      const newest = (await after(publicationId, 1)).at(0);
      return newest && (JSON.parse(newest.facts) as Facts);
    },

    /** The drive whose publication had this address when something went out. */
    async driveOnceAt(blogSlug: string): Promise<string | undefined> {
      const db = await own();
      const found = await db
        .selectFrom("articles")
        .select("drive_id")
        .where("blog_slug", "=", blogSlug)
        .orderBy("out_at", "desc")
        .limit(1)
        .executeTakeFirst();
      return found?.drive_id;
    },

    /** Which file of the ledger a reader's name stands for, and whose it is. */
    async fileFor(
      name: string,
    ): Promise<{ post_id: string; file: string } | undefined> {
      const db = await own();
      return db
        .selectFrom("files")
        .select(["post_id", "file"])
        .where("name", "=", name)
        .executeTakeFirst();
    },

    /** The post that a file in the ledger belongs to. */
    async postOfFile(name: string): Promise<string | undefined> {
      const db = await ledger();
      const found = await db
        .selectFrom("media")
        .select("post_id")
        .where("name", "=", name)
        .executeTakeFirst();
      return found?.post_id;
    },
  };
}
