/**
 * What the AI functions have to remember: what was spent, the videos in the
 * making, and the models that cost more than they can. No text of a post, no prompt and no key is ever in here.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";

export const AI_NAMESPACE = "masthead_ai";

export type Kind = "text" | "image" | "video";

/** What is paid for. */
export interface PaidCall {
  kind: Kind;
  /** OpenRouter's id of the model. */
  model: string;
}

export interface AiDB {
  /** One row for each time that something was paid for, or may have been. */
  spends: {
    id: string;
    publication_id: string;
    actor_id: string;
    kind: Kind;
    /** OpenRouter's id of the model. */
    model: string;
    /** Whether it went on the publication's own key. */
    own: boolean;
    /** The month in UTC that it counts for, such as 2026-12. */
    month: string;
    /** In whole micro-dollars. Postgres gives a bigint back as text. */
    max_micros: number | string;
    /** Null while it is open; until then the maximum counts. */
    actual_micros: number | string | null;
    /** Whether it was settled at its maximum only because of its age. */
    assumed: boolean;
    /** Whether it worked and its cost is known, so that it tells what is usual. */
    typical: boolean;
    created_at: string;
  };
  jobs: {
    id: string;
    publication_id: string;
    post_id: string;
    actor_id: string;
    spend_id: string;
    /** The job at OpenRouter. Null until it has answered. */
    remote_id: string | null;
    state: "STARTING" | "RUNNING" | "READY" | "FAILED" | "UNCLEAR";
    /** What to tell people when something didn't work. */
    message: string | null;
    file_ref: string | null;
    mime_type: string | null;
    bytes: number | null;
    seconds: number;
    /** How often its file couldn't be saved. */
    tries: number;
    /** Not to be asked about before this. */
    poll_after: string;
    created_at: string;
  };
  /** One row for each model that cost far more than its highest price. */
  too_dear: {
    model: string;
    kind: Kind;
    /** Of the last such call. */
    actual_micros: number | string;
    max_micros: number | string;
    noted_at: string;
  };
}

/** Makes the tables, if they aren't there yet. */
export async function setUpAi(db: IRelationalDb<AiDB>): Promise<void> {
  await db.schema
    .createTable("spends")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("actor_id", "varchar(255)", (col) => col.notNull())
    .addColumn("kind", "varchar(16)", (col) => col.notNull())
    .addColumn("model", "varchar(255)", (col) => col.notNull())
    .addColumn("own", "boolean", (col) => col.notNull())
    .addColumn("month", "varchar(7)", (col) => col.notNull())
    .addColumn("max_micros", "bigint", (col) => col.notNull())
    .addColumn("actual_micros", "bigint")
    .addColumn("assumed", "boolean", (col) => col.notNull())
    .addColumn("typical", "boolean", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("spends_month")
    .ifNotExists()
    .on("spends")
    .columns(["month", "publication_id"])
    .execute();
  await db.schema
    .createIndex("spends_actor")
    .ifNotExists()
    .on("spends")
    .columns(["actor_id", "created_at"])
    .execute();
  await db.schema
    .createIndex("spends_model")
    .ifNotExists()
    .on("spends")
    .columns(["publication_id", "model", "created_at"])
    .execute();
  await db.schema
    .createTable("jobs")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("post_id", "varchar(255)", (col) => col.notNull())
    .addColumn("actor_id", "varchar(255)", (col) => col.notNull())
    .addColumn("spend_id", "varchar(64)", (col) => col.notNull())
    .addColumn("remote_id", "varchar(255)")
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("message", "varchar(500)")
    .addColumn("file_ref", "varchar(1024)")
    .addColumn("mime_type", "varchar(64)")
    .addColumn("bytes", "integer")
    .addColumn("seconds", "integer", (col) => col.notNull())
    .addColumn("tries", "integer", (col) => col.notNull())
    .addColumn("poll_after", "varchar(32)", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createIndex("jobs_post")
    .ifNotExists()
    .on("jobs")
    .columns(["publication_id", "post_id"])
    .execute();
  await db.schema
    .createIndex("jobs_state")
    .ifNotExists()
    .on("jobs")
    .columns(["state", "poll_after"])
    .execute();
  await db.schema
    .createTable("too_dear")
    .ifNotExists()
    .addColumn("model", "varchar(255)", (col) => col.primaryKey())
    .addColumn("kind", "varchar(16)", (col) => col.notNull())
    .addColumn("actual_micros", "bigint", (col) => col.notNull())
    .addColumn("max_micros", "bigint", (col) => col.notNull())
    .addColumn("noted_at", "varchar(32)", (col) => col.notNull())
    .execute();
}
