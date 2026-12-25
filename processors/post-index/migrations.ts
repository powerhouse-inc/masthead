import type { IRelationalDb } from "@powerhousedao/shared/processors";

/**
 * Only documents that the API has made have a row, and only while they are in
 * their drive. A row is still a hint: whoever uses one reads the document.
 */
export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("posts")
    .addColumn("id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("publication_id", "varchar(255)", (col) => col.notNull())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .addColumn("status", "varchar(32)", (col) => col.notNull())
    // Times are all written alike, so their text order is their time order.
    .addColumn("schedule_at", "varchar(32)")
    .addColumn("slot_id", "text")
    .addColumn("slug", "text")
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("author_id", "text")
    .addColumn("content_revision", "integer", (col) => col.notNull())
    .addColumn("has_open_deliveries", "boolean", (col) => col.notNull())
    .addColumn("next_look_at", "varchar(32)")
    .addColumn("updated_at", "varchar(32)", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("publications")
    .addColumn("id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .addColumn("slug", "text")
    .addColumn("name", "text")
    .addColumn("updated_at", "varchar(32)", (col) => col.notNull())
    .ifNotExists()
    .execute();

  // Documents that may turn out to be ours: not in their drive yet, or seen
  // before the Switchboard's permission tables were known. Ids only.
  await db.schema
    .createTable("unplaced")
    .addColumn("id", "varchar(255)", (col) => col.primaryKey())
    .ifNotExists()
    .execute();

  for (const [name, table, columns] of [
    ["posts_next_look", "posts", ["next_look_at"]],
    ["posts_schedule", "posts", ["publication_id", "schedule_at"]],
    ["posts_slug", "posts", ["publication_id", "slug"]],
    ["posts_drive", "posts", ["drive_id"]],
    ["publications_drive", "publications", ["drive_id"]],
  ] as const) {
    await db.schema
      .createIndex(name)
      .on(table)
      .columns([...columns])
      .ifNotExists()
      .execute();
  }
}

export async function down(db: IRelationalDb<any>): Promise<void> {
  for (const table of ["posts", "publications", "unplaced"]) {
    await db.schema.dropTable(table).ifExists().execute();
  }
}
