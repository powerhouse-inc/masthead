/**
 * The addresses that blogs had before. Links to them are out in the world, so
 * they go on leading there, and nobody else gets one by accident.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { problem } from "../errors.js";
import { blogTables } from "./tables.js";

export type Names = ReturnType<typeof createNames>;

export function createNames(relationalDb: IRelationalDb) {
  const tables = () => blogTables(relationalDb);

  /** Of all blogs, whoever had it last first. */
  async function all(): Promise<{ slug: string; publication_id: string }[]> {
    const db = await tables();
    return db
      .selectFrom("names")
      .select(["slug", "publication_id"])
      .orderBy("left_at", "desc")
      .orderBy("publication_id")
      .execute();
  }

  return {
    all,

    /**
     * For a publication that moves, right before it does. What nobody could ever
     * have a link to isn't kept.
     */
    async leave(
      publicationId: string,
      slug: string | null | undefined,
    ): Promise<void> {
      if (!slug) return;
      const db = await tables();
      const known = await db
        .selectFrom("articles")
        .select("post_id")
        .where("publication_id", "=", publicationId)
        .limit(1)
        .executeTakeFirst();
      if (!known) return;
      const left_at = new Date().toISOString();
      await db
        .insertInto("names")
        .values({ slug, publication_id: publicationId, left_at })
        .onConflict((clash) =>
          clash.columns(["slug", "publication_id"]).doUpdateSet({ left_at }),
        )
        .execute();
    },

    /** Refuses an address that another blog had, unless the person insists. */
    async requireUnused(
      publicationId: string,
      slug: string,
      takeOver: boolean,
    ): Promise<void> {
      if (takeOver) return;
      const others = (await all()).filter(
        (one) => one.slug === slug && one.publication_id !== publicationId,
      );
      if (others.length === 0) return;
      throw problem(
        "SLUG_USED_BEFORE",
        "Another publication on this Switchboard had this address before, and its old links still lead to its blog. Once your first article is out here, they lead to yours. Choose another address, or say that you want this one all the same.",
      );
    },
  };
}
