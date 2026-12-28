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
/** What never changes of an article, unless `put` changes it. */
export type Listed = Omit<Placed, "told">;
type Delivery = Selectable<PublishingDB["deliveries"]>;
type Facts = Copy["facts"]["publication"];

/** A place in the order of a list, newest first. */
export interface Spot {
  outAt: string;
  slug: string;
}

const SEEN = [
  ...(["post_id", "round", "copy_id", "state"] as const),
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
  { round, copy_id }: Pick<Placed, "round" | "copy_id">,
  row: Seen | undefined,
): boolean {
  if (!row || row.off_at !== null || row.round !== round) return false;
  // Until it is out once more, a repeat leaves what readers have.
  return (row.unsure || row.copy_id === copy_id) && mayBeOut(row);
}

/** What a site of one's own is told of an article, in a word. */
export const versionOf = ({ copy_id }: Pick<Listed, "copy_id">) =>
  `out ${copy_id}`;
export const OFF = "off";

export const tagsOf = ({ tags }: Pick<Placed, "tags">) =>
  JSON.parse(tags) as string[];

/** For so many at once, the ledger is asked by name. */
const CHUNK = 100;

/** Newest first. Of those from the same moment, the last by name. */
const inOrder = (a: Spot, b: Spot) =>
  a.outAt === b.outAt
    ? Number(a.slug < b.slug) - Number(a.slug > b.slug)
    : Number(a.outAt < b.outAt) - Number(a.outAt > b.outAt);
const spotOf = ({ out_at, slug }: Listed): Spot => ({ outAt: out_at, slug });

export type Shelf = ReturnType<typeof createShelf>;

export function createShelf(relationalDb: IRelationalDb) {
  const own = () => blogTables(relationalDb);
  const ledger = () => publishingTables(relationalDb);

  /** Those of the articles that are out, in the same order. */
  async function outOf<T extends Listed>(
    articles: T[],
    /** If they are all of a publication's. */
    publicationId?: string,
  ): Promise<T[]> {
    if (articles.length === 0) return [];
    const db = await ledger();
    const query = db
      .selectFrom("deliveries")
      .select(SEEN)
      .where("channel_id", "=", BLOG);
    const rows = await (
      publicationId === undefined
        ? query.where(
            "post_id",
            "in",
            articles.map((one) => one.post_id),
          )
        : query.where("publication_id", "=", publicationId)
    ).execute();
    const byPost = new Map(rows.map((row) => [row.post_id, row]));
    return articles.filter((one) => isOut(one, byPost.get(one.post_id)));
  }

  /** Everything that was ever out, by publication. Only `put` changes it. */
  const lists = new Map<string, Promise<Listed[]>>();

  /** Out or not, newest first. */
  function listOf(publicationId: string): Promise<Listed[]> {
    const known = lists.get(publicationId);
    if (known) return known;
    const reading = all(publicationId);
    lists.set(publicationId, reading);
    // The next one may have more luck.
    reading.catch(() => {
      if (lists.get(publicationId) === reading) lists.delete(publicationId);
    });
    return reading;
  }

  async function all(publicationId: string): Promise<Placed[]> {
    const db = await own();
    const found = await db
      .selectFrom("articles")
      .selectAll()
      .where("publication_id", "=", publicationId)
      .execute();
    return found.toSorted((a, b) => inOrder(spotOf(a), spotOf(b)));
  }

  async function ofPost(postId: string): Promise<Placed | undefined> {
    const db = await own();
    return db
      .selectFrom("articles")
      .selectAll()
      .where("post_id", "=", postId)
      .executeTakeFirst();
  }

  /** Everything of a publication that was ever out, and whether it still is. */
  async function everOut(
    publicationId: string,
  ): Promise<{ placed: Placed; isOut: boolean }[]> {
    const found = await all(publicationId);
    const out = new Set(await outOf(found, publicationId));
    return found.map((placed) => ({ placed, isOut: out.has(placed) }));
  }

  return {
    ofPost,

    everOut,

    /** Notes that a site knows of everything as it is now. */
    async allTold(publicationId: string): Promise<void> {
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
          .set({ told: sql<string>`'out ' || "copy_id"` })
          .where("post_id", "in", out)
          .execute();
      }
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
      const { post_id, round, copy_id } = given;
      const before = await ofPost(post_id);
      // An old hand-over that comes through late: a later round is there.
      if (before && before.round > round) return;
      const isSameRound = before?.round === round;
      if (isSameRound && before.copy_id === copy_id) return;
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
        .onConflict((clash) =>
          clash
            .column("post_id")
            .doUpdateSet(row)
            .where("articles.round", "<=", round),
        )
        .execute();
      lists.delete(given.publication_id);
    },

    /** So many that are out, newest first, and whether there are more. */
    async page(
      publicationId: string,
      { first, spot, tag }: { first: number; spot?: Spot; tag?: string },
    ): Promise<{ items: Listed[]; hasMore: boolean }> {
      const fitting = (await listOf(publicationId)).filter(
        (one) =>
          (spot === undefined || inOrder(spot, spotOf(one)) < 0) &&
          (tag === undefined || tagsOf(one).includes(tag)),
      );
      if (first === Infinity) {
        return { items: await outOf(fitting, publicationId), hasMore: false };
      }
      const items: Listed[] = [];
      // One more than asked for. Only articles that are out are told of.
      for (let at = 0; at < fitting.length && items.length <= first;) {
        items.push(...(await outOf(fitting.slice(at, (at += CHUNK)))));
      }
      return { items: items.slice(0, first), hasMore: items.length > first };
    },

    async bySlug(
      publicationId: string,
      slug: string,
    ): Promise<Listed | undefined> {
      const found = (await listOf(publicationId)).filter(
        (one) => one.slug === slug,
      );
      // The door lets no two posts have one address. If they do, the first.
      return (await outOf(found)).at(-1);
    },

    /** The sealed copy of an article, word by word. */
    async copyOf({
      copy_id,
    }: Pick<Listed, "copy_id">): Promise<Copy | undefined> {
      const db = await ledger();
      const found = await db
        .selectFrom("sealed")
        .select("copy")
        .where("id", "=", copy_id)
        .executeTakeFirst();
      return found && (JSON.parse(found.copy) as Copy);
    },

    /**
     * What readers were last told of the publication, or nothing if nothing of it
     * was ever out. It stays when its last article is taken down.
     */
    async factsOf(publicationId: string): Promise<Facts | undefined> {
      const newest = (await listOf(publicationId)).at(0);
      return newest && (JSON.parse(newest.facts) as Facts);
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

    /** Every copy of a post that was ever sealed for a channel, by its round. */
    async copiesOn(
      postId: string,
      channelId: string,
    ): Promise<{ round: number; copy: Copy }[]> {
      const db = await ledger();
      const found = await db
        .selectFrom("sealed")
        .select(["round", "copy"])
        .where("post_id", "=", postId)
        .where("channel_id", "=", channelId)
        .execute();
      return found.map(({ round, copy }) => ({
        ...{ round, copy: JSON.parse(copy) as Copy },
      }));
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
