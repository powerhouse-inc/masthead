/**
 * What the blog remembers beside the ledger of `../publishing/`. The ledger says
 * what is out and what was taken down, and the sealed copies say what it is.
 * These tables only tell where to look, and what they can't say.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";

const NAMESPACE = "masthead_blog";

export interface BlogDB {
  /** One row for each post that has ever gone to the blog. */
  articles: {
    post_id: string;
    publication_id: string;
    drive_id: string;
    /** Which sealed copy it is. */
    round: number;
    copy_id: string;
    /** The article's part of its address, and the publication's back then. */
    slug: string;
    blog_slug: string;
    /** What a reader sees of the publication, from the copy, as JSON. */
    facts: string;
    /** As JSON. */
    tags: string;
    /** The main post's link, for a copy that names it. */
    main_url: string | null;
    /** When it first went out, and when its text was last changed. */
    out_at: string;
    changed_at: string;
    /** What a site of one's own was told last: see `calls.ts`. */
    told: string | null;
  };
  /**
   * The names under which readers get the files of articles. They are others than
   * those that channels get, so that they end with the article.
   */
  files: {
    name: string;
    post_id: string;
    /** The name in the ledger. */
    file: string;
  };
  /** The addresses that blogs had before: see `names.ts`. */
  names: {
    slug: string;
    publication_id: string;
    left_at: string;
  };
  /** The sites of one's own. */
  sites: {
    publication_id: string;
    address: string | null;
    refresh_url: string | null;
    /** Signs the calls to `refresh_url`. */
    secret: string | null;
  };
  /** The calls to those sites, until they are old. */
  calls: {
    id: string;
    publication_id: string;
    post_id: string | null;
    event: string;
    /** What is sent, byte for byte. */
    body: string;
    made_at: string;
    tries: number;
    /** When to try next. Null once it is over. */
    next_at: string | null;
    tried_at: string | null;
    /** Why the last try failed. Null once the site has taken it. */
    problem: string | null;
  };
}

export type BlogTables = IRelationalDb<BlogDB>;

const opened = new WeakMap<object, Promise<BlogTables>>();

/** The tables in the Switchboard's database, which are made the first time. */
export function blogTables(relationalDb: IRelationalDb): Promise<BlogTables> {
  const known = opened.get(relationalDb);
  if (known) return known;
  const opening = open(relationalDb);
  opened.set(relationalDb, opening);
  // The next one may have more luck.
  opening.catch(() => opened.delete(relationalDb));
  return opening;
}

async function open(relationalDb: IRelationalDb): Promise<BlogTables> {
  const db = await relationalDb.createNamespace<BlogDB>(NAMESPACE);
  await db.schema
    .createTable("articles")
    .ifNotExists()
    .addColumn("post_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .addColumn("round", "integer", (col) => col.notNull())
    .addColumn("copy_id", "varchar(64)", (col) => col.notNull())
    .addColumn("slug", "varchar(255)", (col) => col.notNull())
    .addColumn("blog_slug", "varchar(255)", (col) => col.notNull())
    .addColumn("facts", "text", (col) => col.notNull())
    .addColumn("tags", "text", (col) => col.notNull())
    .addColumn("main_url", "text")
    .addColumn("out_at", "varchar(32)", (col) => col.notNull())
    .addColumn("changed_at", "varchar(32)", (col) => col.notNull())
    .addColumn("told", "varchar(64)")
    .execute();
  for (const [name, columns] of [
    ["articles_by_time", ["publication_id", "out_at", "slug"]],
    ["articles_by_slug", ["publication_id", "slug"]],
  ] as const) {
    await db.schema
      .createIndex(name)
      .ifNotExists()
      .on("articles")
      .columns([...columns])
      .execute();
  }
  await db.schema
    .createTable("files")
    .ifNotExists()
    .addColumn("name", "varchar(64)", (col) => col.primaryKey())
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addColumn("file", "varchar(64)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("names")
    .ifNotExists()
    .addColumn("slug", "varchar(255)", (col) => col.notNull())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("left_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("names_key", ["slug", "publication_id"])
    .execute();
  await db.schema
    .createTable("sites")
    .ifNotExists()
    .addColumn("publication_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("address", "text")
    .addColumn("refresh_url", "text")
    .addColumn("secret", "varchar(64)")
    .execute();
  await db.schema
    .createTable("calls")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("post_id", "varchar(255)")
    .addColumn("event", "varchar(32)", (col) => col.notNull())
    .addColumn("body", "text", (col) => col.notNull())
    .addColumn("made_at", "varchar(32)", (col) => col.notNull())
    .addColumn("tries", "integer", (col) => col.notNull())
    .addColumn("next_at", "varchar(32)")
    .addColumn("tried_at", "varchar(32)")
    .addColumn("problem", "text")
    .execute();
  await db.schema
    .createIndex("calls_by_time")
    .ifNotExists()
    .on("calls")
    .columns(["publication_id", "made_at"])
    .execute();
  return db;
}
