import { ownDatabase } from "../accepted.js";
import { blogTables } from "./tables.js";

/**
 * Whether anybody can have a link to the publication's blog: something of it was
 * out. Then the address that it leaves goes on leading to it (`../addresses.ts`).
 */
export async function hadReaders(publicationId: string): Promise<boolean> {
  const db = await blogTables(ownDatabase());
  const found = await db
    .selectFrom("articles")
    .select("post_id")
    .where("publication_id", "=", publicationId)
    .limit(1)
    .executeTakeFirst();
  return found !== undefined;
}
