/**
 * The tables of the engine bridge, in the API's own database. They lie beside
 * the engine's journal and secrets, so a backup has all of them or none.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";

interface Tables {
  /** `seal-store.ts` */
  masthead_seal_keys: { channel_id: string; seal_key: string };
}

async function make(db: IRelationalDb) {
  const tables = await db.createNamespace<Tables>("masthead");
  await tables.schema
    .createTable("masthead_seal_keys")
    .addColumn("channel_id", "varchar(255)", (column) => column.primaryKey())
    .addColumn("seal_key", "varchar(255)", (column) => column.notNull())
    .ifNotExists()
    .execute();
  return tables;
}

/**
 * Gives the tables, once those are made that aren't there yet. If that fails,
 * the next call tries it again: the database may only be starting.
 */
export function tablesIn(db: IRelationalDb): () => ReturnType<typeof make> {
  let ready: ReturnType<typeof make> | undefined;
  return () =>
    (ready ??= make(db).catch((error: unknown) => {
      ready = undefined;
      throw error;
    }));
}
