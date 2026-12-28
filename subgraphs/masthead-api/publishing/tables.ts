/**
 * What Masthead remembers of what goes out, in tables of its own. A replay of a
 * document can't clear them. `docs/publishing.md` says what each state means.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";

const NAMESPACE = "masthead_publishing";

export interface PublishingDB {
  /**
   * What goes to each place. Each try to seal has a row of its own, and nothing
   * ever changes one: a try that was given up on can still come through. Which
   * one counts is in `deliveries`.
   */
  sealed: {
    id: string;
    post_id: string;
    channel_id: string;
    /** The post's `publishRound`. */
    round: number;
    /** Counts up for each place and round. Two tries can have the same. */
    number: number;
    /** `destinationFingerprint` of the place that it was made from. */
    content_hash: string;
    sealed_at: string;
    /** A `Copy`, as JSON. */
    copy: string;
  };
  /** One row for each post and channel: what happened to the send. */
  deliveries: {
    post_id: string;
    channel_id: string;
    publication_id: string;
    round: number;
    delivery_id: string;
    state: "ready" | "claimed" | "handed" | "known";
    /** An earlier try under this id may have gone out. */
    unsure: boolean;
    /** When the first such try was handed over. */
    unsure_since: string | null;
    /** How often it was handed over in this round. */
    sends: number;
    /** How often it was tried again by itself since a person last decided. */
    failures: number;
    not_before: string | null;
    /**
     * When it was to go: by its post's time or its main post, by a person's word,
     * or as the channel has said. Nothing goes by itself two hours after that, so
     * no result, start or try of Masthead's own may change it.
     */
    due_at: string | null;
    /**
     * What a person has said of an earlier try is as old as this: the time of the
     * place that was on their screen. Each hand-over uses it up, and without it
     * nothing goes that may be out.
     */
    word_at: string | null;
    /** Whoever claimed it, so that nobody else hands it over. */
    token: string | null;
    claimed_at: string | null;
    handed_at: string | null;
    /** The sealed copy that counts, and the hash that it has to have. */
    copy_id: string | null;
    content_hash: string | null;
    /** The number of the sealed copy that was claimed. */
    copy_number: number | null;
    /** Whose account the last try went to, and by which connection. */
    account: string | null;
    connection: string | null;
    /** A `Known`, as JSON, once it is known. */
    result: string | null;
    known_at: string | null;
    /** Whether the post has the result, or nobody has to write it down. */
    noted: boolean;
    /** For the blog: when somebody took the article off it, and who. */
    off_at: string | null;
    off_by: string | null;
  };
  /** The files of sealed copies, and why one couldn't be had. */
  media: {
    /** Part of its public address. Nobody can guess it. */
    name: string;
    post_id: string;
    /** What it is a copy of: `ref:` or `src:`, and then the address. */
    source: string;
    mime_type: string;
    bytes: number;
    width: number | null;
    height: number | null;
    /** The bytes in base64, for images from other servers. */
    data: string | null;
    /** Why it can't be used. Then there is nothing to serve. */
    problem: string | null;
    at: string;
  };
  /**
   * The images from other servers that a post shows, each copied once. A copy is
   * never replaced: it is what people have approved.
   */
  images: {
    post_id: string;
    /** A hash of the address, which can be longer than a key may be. */
    key: string;
    address: string;
    /** The address as a person reads it. */
    shown: string;
    state: "wanted" | "copied" | "failed";
    /** The name of its copy in `media`. */
    name: string | null;
    /** Why it isn't copied, or not yet. */
    problem: string | null;
    /** How often it was tried in vain, since a person last wanted it. */
    tries: number;
    /** When it is tried the next time. */
    next_at: string;
    /** When the state last changed. */
    at: string;
    /** Since when it is known to be in no text of the post any more. */
    unused_since: string | null;
  };
  /** Posts that aren't sent, and why. */
  held: {
    post_id: string;
    publication_id: string;
    reason: string;
    /** The time that the post had. With another one, it is looked at again. */
    slot_at: string | null;
    /** Whether it is looked at again without that. */
    passes: boolean;
    since: string;
  };
}

export type PublishingTables = IRelationalDb<PublishingDB>;

const opened = new WeakMap<object, Promise<PublishingTables>>();

/** The tables in the Switchboard's database, which are made the first time. */
export function publishingTables(
  relationalDb: IRelationalDb,
): Promise<PublishingTables> {
  const known = opened.get(relationalDb);
  if (known) return known;
  const opening = open(relationalDb);
  opened.set(relationalDb, opening);
  // The next one may have more luck.
  opening.catch(() => opened.delete(relationalDb));
  return opening;
}

async function open(relationalDb: IRelationalDb): Promise<PublishingTables> {
  const db = await relationalDb.createNamespace<PublishingDB>(NAMESPACE);
  await db.schema
    .createTable("sealed")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("round", "integer", (col) => col.notNull())
    .addColumn("number", "integer", (col) => col.notNull())
    .addColumn("content_hash", "varchar(64)", (col) => col.notNull())
    .addColumn("sealed_at", "varchar(32)", (col) => col.notNull())
    .addColumn("copy", "text", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("sealed_of_post")
    .ifNotExists()
    .on("sealed")
    .columns(["post_id", "round"])
    .execute();
  await db.schema
    .createTable("deliveries")
    .ifNotExists()
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addColumn("channel_id", "varchar(255)", (col) => col.notNull())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("round", "integer", (col) => col.notNull())
    .addColumn("delivery_id", "varchar(64)", (col) => col.notNull().unique())
    .addColumn("state", "varchar(8)", (col) => col.notNull())
    .addColumn("unsure", "boolean", (col) => col.notNull())
    .addColumn("unsure_since", "varchar(32)")
    .addColumn("sends", "integer", (col) => col.notNull())
    .addColumn("failures", "integer", (col) => col.notNull())
    .addColumn("not_before", "varchar(32)")
    .addColumn("due_at", "varchar(32)")
    .addColumn("word_at", "varchar(32)")
    .addColumn("token", "varchar(64)")
    .addColumn("claimed_at", "varchar(32)")
    .addColumn("handed_at", "varchar(32)")
    .addColumn("copy_id", "varchar(64)")
    .addColumn("content_hash", "varchar(64)")
    .addColumn("copy_number", "integer")
    .addColumn("account", "text")
    .addColumn("connection", "varchar(64)")
    .addColumn("result", "text")
    .addColumn("known_at", "varchar(32)")
    .addColumn("noted", "boolean", (col) => col.notNull())
    .addColumn("off_at", "varchar(32)")
    .addColumn("off_by", "varchar(255)")
    .addPrimaryKeyConstraint("deliveries_key", ["post_id", "channel_id"])
    .execute();
  await db.schema
    .createIndex("deliveries_unfinished")
    .ifNotExists()
    .on("deliveries")
    .columns(["noted", "state"])
    .execute();
  await db.schema
    .createTable("media")
    .ifNotExists()
    .addColumn("name", "varchar(64)", (col) => col.primaryKey())
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addColumn("source", "text", (col) => col.notNull())
    .addColumn("mime_type", "varchar(255)", (col) => col.notNull())
    .addColumn("bytes", "integer", (col) => col.notNull())
    .addColumn("width", "integer")
    .addColumn("height", "integer")
    .addColumn("data", "text")
    .addColumn("problem", "text")
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("media_of_post")
    .ifNotExists()
    .on("media")
    .column("post_id")
    .execute();
  await db.schema
    .createTable("images")
    .ifNotExists()
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addColumn("key", "varchar(64)", (col) => col.notNull())
    .addColumn("address", "text", (col) => col.notNull())
    .addColumn("shown", "text", (col) => col.notNull())
    .addColumn("state", "varchar(8)", (col) => col.notNull())
    .addColumn("name", "varchar(64)")
    .addColumn("problem", "text")
    .addColumn("tries", "integer", (col) => col.notNull())
    .addColumn("next_at", "varchar(32)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .addColumn("unused_since", "varchar(32)")
    .addPrimaryKeyConstraint("images_key", ["post_id", "key"])
    .execute();
  await db.schema
    .createIndex("images_wanted")
    .ifNotExists()
    .on("images")
    .column("state")
    .execute();
  await db.schema
    .createTable("held")
    .ifNotExists()
    .addColumn("post_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("reason", "text", (col) => col.notNull())
    .addColumn("slot_at", "varchar(32)")
    .addColumn("passes", "boolean", (col) => col.notNull())
    .addColumn("since", "varchar(32)", (col) => col.notNull())
    .execute();
  return db;
}
