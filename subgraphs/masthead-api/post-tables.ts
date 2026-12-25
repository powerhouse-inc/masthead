/**
 * What the API remembers of posts, in tables of its own. The documents have the
 * last word: nothing here decides alone whether something may be published.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";

const NAMESPACE = "masthead_posts";

export interface PostsDB {
  /** What each request to create a post has begun, so that it makes one only. */
  creations: {
    /** A hash of who asked, for which drive, and what the app made up. */
    key: string;
    nonce: string;
    created_at: string;
  };
  /** Which post may have which time or address: see `claims.ts`. */
  claims: {
    publication_id: string;
    kind: "slot" | "slug";
    value: string;
    post_id: string;
  };
  /** Each version of a post that was approved: see `approved.ts`. */
  approved: {
    post_id: string;
    /** Counts up for each post. */
    number: number;
    content_hash: string;
    approved_at: string;
    /** All of it, as JSON. */
    version: string;
  };
}

export type PostTables = IRelationalDb<PostsDB>;

const opened = new WeakMap<object, Promise<PostTables>>();

/** The tables in the Switchboard's database, which are made the first time. */
export function postTables({
  relationalDb,
}: {
  relationalDb: IRelationalDb;
}): Promise<PostTables> {
  const known = opened.get(relationalDb);
  if (known) return known;
  const opening = open(relationalDb);
  opened.set(relationalDb, opening);
  // Whoever asks next may have more luck.
  opening.catch(() => opened.delete(relationalDb));
  return opening;
}

async function open(relationalDb: IRelationalDb): Promise<PostTables> {
  const db = await relationalDb.createNamespace<PostsDB>(NAMESPACE);
  await db.schema
    .createTable("creations")
    .ifNotExists()
    .addColumn("key", "varchar(64)", (col) => col.primaryKey())
    .addColumn("nonce", "varchar(64)", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("claims")
    .ifNotExists()
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("kind", "varchar(8)", (col) => col.notNull())
    .addColumn("value", "varchar(255)", (col) => col.notNull())
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addPrimaryKeyConstraint("claims_key", [
      "publication_id",
      "kind",
      "value",
      "post_id",
    ])
    .execute();
  await db.schema
    .createTable("approved")
    .ifNotExists()
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addColumn("number", "integer", (col) => col.notNull())
    .addColumn("content_hash", "varchar(64)", (col) => col.notNull())
    .addColumn("approved_at", "varchar(32)", (col) => col.notNull())
    .addColumn("version", "text", (col) => col.notNull())
    .addPrimaryKeyConstraint("approved_key", ["post_id", "number"])
    .execute();
  return db;
}
