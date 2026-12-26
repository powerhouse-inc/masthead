/**
 * What the API itself has to remember for AI: a publication's own key,
 * encrypted; the calls that were paid for, by their `request` id, with their
 * answers for a day; and who asked for which file.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";

export const API_NAMESPACE = "masthead_ai_api";

export interface ApiDB {
  keys: {
    publication_id: string;
    iv: string;
    tag: string;
    data: string;
    set_by: string;
    set_at: string;
  };
  requests: {
    publication_id: string;
    actor_id: string;
    /** A hash of the id. The id itself opens the answer. */
    request_id: string;
    action: string;
    /** Of what was asked, so that the id isn't used for something else. */
    input_hash: string;
    state: "RUNNING" | "DONE" | "FAILED" | "GONE";
    /** Encrypted. Null unless DONE. */
    answer: string | null;
    error_code: string | null;
    error: string | null;
    /** What else the error says, as JSON, such as a `postId`. */
    error_more: string | null;
    created_at: string;
  };
  /** Images that were made. A video's maker is in its job. */
  files: {
    publication_id: string;
    actor_id: string;
    ref: string;
    created_at: string;
  };
}

/** Makes the tables, if they aren't there yet. */
export async function setUpApi(db: IRelationalDb<ApiDB>): Promise<void> {
  await db.schema
    .createTable("keys")
    .ifNotExists()
    .addColumn("publication_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("iv", "varchar(32)", (col) => col.notNull())
    .addColumn("tag", "varchar(32)", (col) => col.notNull())
    .addColumn("data", "text", (col) => col.notNull())
    .addColumn("set_by", "varchar(255)", (col) => col.notNull())
    .addColumn("set_at", "varchar(32)", (col) => col.notNull())
    .execute();
  await db.schema
    .createTable("requests")
    .ifNotExists()
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("actor_id", "varchar(255)", (col) => col.notNull())
    .addColumn("request_id", "varchar(64)", (col) => col.notNull())
    .addColumn("action", "varchar(16)", (col) => col.notNull())
    .addColumn("input_hash", "varchar(64)", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("answer", "text")
    .addColumn("error_code", "varchar(64)")
    .addColumn("error", "text")
    .addColumn("error_more", "text")
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("requests_pkey", [
      "publication_id",
      "actor_id",
      "request_id",
    ])
    .execute();
  await db.schema
    .createIndex("requests_age")
    .ifNotExists()
    .on("requests")
    .columns(["state", "created_at"])
    .execute();
  await db.schema
    .createTable("files")
    .ifNotExists()
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("actor_id", "varchar(255)", (col) => col.notNull())
    .addColumn("ref", "varchar(1024)", (col) => col.notNull())
    .addColumn("created_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("files_pkey", [
      "publication_id",
      "actor_id",
      "ref",
    ])
    .execute();
}
