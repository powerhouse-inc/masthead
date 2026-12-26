/**
 * The database of a test of the index: PGlite in memory, or a new database on
 * the Postgres server that `MASTHEAD_TEST_POSTGRES` names, such as
 * `postgres://postgres:secret@127.0.0.1:5432/postgres`. PGlite runs one query
 * at a time, so what goes wrong between two shows on a server only.
 */
import {
  createRelationalDb,
  type IRelationalDb,
} from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { Kysely, PostgresDialect, sql } from "kysely";
import pg from "pg";

export function createDatabase(): IRelationalDb {
  const server = process.env.MASTHEAD_TEST_POSTGRES;
  if (!server) return createTestRelationalDb();

  const name = `masthead_${crypto.randomUUID().replaceAll("-", "")}`;
  const admin = () =>
    new Kysely({
      dialect: new PostgresDialect({
        pool: new pg.Pool({ connectionString: server, max: 1 }),
      }),
    });
  const create = async () => {
    const db = admin();
    await sql`create database ${sql.id(name)}`.execute(db);
    await db.destroy();
  };
  const url = new URL(server);
  url.pathname = `/${name}`;
  let made: Promise<void> | undefined;
  let pool: pg.Pool | undefined;
  const kysely = new Kysely<unknown>({
    dialect: new PostgresDialect({
      // Made when the first query asks for it.
      pool: async () => {
        await (made ??= create());
        pool = new pg.Pool({ connectionString: url.href, max: 8 });
        return pool;
      },
    }),
  });
  const close = kysely.destroy.bind(kysely);
  kysely.destroy = async () => {
    await close();
    if (!made) return;
    const db = admin();
    await sql`drop database if exists ${sql.id(name)} with (force)`.execute(db);
    await db.destroy();
  };
  return createRelationalDb(kysely);
}
