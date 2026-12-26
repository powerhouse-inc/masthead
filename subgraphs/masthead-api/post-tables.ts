/**
 * What the API remembers, in tables of its own. The documents have the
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
    /** The `contentRevision` that the post begins with. */
    content_revision: number;
  };
  /** Which post may have which time or address: see `claims.ts`. */
  claims: {
    publication_id: string;
    kind: "slot" | "slug";
    value: string;
    post_id: string;
  };
  /** Which publication has which address: see `addresses.ts`. */
  addresses: {
    /** One publication for each, whatever happens. */
    slug: string;
    publication_id: string;
    drive_id: string;
    /** It has moved away since, and old links still lead to it. */
    is_former: boolean;
  };
  /** What the door was about to pass on, for whoever sends it again. */
  sent: {
    post_id: string;
    /** A hash of the signatures, which nobody else can have. */
    key: string;
    made_on: number;
    content_revision: number;
    sent_at: string;
  };
  /** The latest date that the door has let in: see `accepted.ts`. */
  accepted: {
    /** The group of the publication's admins. */
    group_id: string;
    latest: string;
  };
  /** The swaps that have begun and aren't over: see `schedule.ts`. */
  swaps: {
    post_a: string;
    post_b: string;
    /** The time that the first post had, as JSON. */
    first: string;
    second: string;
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
    .addColumn("content_revision", "integer", (col) => col.notNull())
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
    .createTable("addresses")
    .ifNotExists()
    .addColumn("slug", "varchar(255)", (col) => col.primaryKey())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .addColumn("is_former", "boolean", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("sent")
    .ifNotExists()
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addColumn("key", "varchar(64)", (col) => col.notNull())
    .addColumn("made_on", "integer", (col) => col.notNull())
    .addColumn("content_revision", "integer", (col) => col.notNull())
    .addColumn("sent_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("sent_key", ["post_id", "key"])
    .execute();
  await db.schema
    .createTable("accepted")
    .ifNotExists()
    .addColumn("group_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("latest", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("swaps")
    .ifNotExists()
    .addColumn("post_a", "varchar(255)", (col) => col.notNull())
    .addColumn("post_b", "varchar(255)", (col) => col.notNull())
    .addColumn("first", "text", (col) => col.notNull())
    .addColumn("second", "text", (col) => col.notNull())
    .addPrimaryKeyConstraint("swaps_key", ["post_a", "post_b"])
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
