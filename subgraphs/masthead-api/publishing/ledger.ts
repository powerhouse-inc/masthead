/**
 * What the publisher writes down. Each method is one statement, so a crash can
 * only come between two of them, and a row is only changed by somebody who has
 * seen it as it is. `docs/publishing.md` has the states.
 */
import type { Insertable, Selectable } from "kysely";
import type { PublishingDB, PublishingTables } from "./tables.js";

export type Row = Selectable<PublishingDB["deliveries"]>;
export type NewRow = Pick<
  Row,
  "post_id" | "channel_id" | "publication_id" | "round" | "delivery_id"
> &
  Partial<Row>;
export type SealedRow = Selectable<PublishingDB["sealed"]>;
export type FileRow = Selectable<PublishingDB["media"]>;
export type Held = Selectable<PublishingDB["held"]>;

export interface Ledger {
  rowsOf(postId: string): Promise<Row[]>;
  /** Adds rows for a round. One that this round has already stays as it is. */
  begin(rows: readonly NewRow[]): Promise<void>;
  /**
   * Changes the row if nobody else has since it was read, and gives it as it is
   * then. Undefined if somebody has: then nothing has changed.
   */
  change(row: Row, to: Partial<Row>): Promise<Row | undefined>;
  /** The posts with a send whose result isn't in the post yet. */
  unfinished(): Promise<string[]>;

  /** Notes copies, all or none. One with the same number is replaced. */
  seal(copies: readonly SealedRow[]): Promise<void>;
  /** The copies of a round, the newest of each place first. */
  copiesOf(postId: string, round: number): Promise<SealedRow[]>;

  addFile(file: FileRow): Promise<void>;
  /** The files of a post without their bytes, the newest first. */
  filesOf(postId: string): Promise<Omit<FileRow, "data">[]>;
  file(name: string): Promise<FileRow | undefined>;

  hold(held: Held): Promise<void>;
  letGo(postId: string): Promise<void>;
  held(postId: string): Promise<Held | undefined>;
  heldIn(publicationId: string): Promise<Held[]>;
}

const FRESH = {
  state: "ready",
  unsure: false,
  sends: 0,
  failures: 0,
  not_before: null,
  token: null,
  claimed_at: null,
  handed_at: null,
  copy_number: null,
  account: null,
  connection: null,
  result: null,
  known_at: null,
  noted: true,
  off_at: null,
  off_by: null,
} as const satisfies Partial<Insertable<PublishingDB["deliveries"]>>;

/** The parts of a row that say whether it is the one that was read. */
const SEEN = ["post_id", "channel_id", "delivery_id", "state"] as const;

const FILE = [
  ...["name", "post_id", "source", "mime_type", "bytes"],
  ...["width", "height", "problem", "at"],
] as (keyof Omit<FileRow, "data">)[];

export function relationalLedger(
  open: () => Promise<PublishingTables>,
): Ledger {
  return {
    async rowsOf(postId) {
      const db = await open();
      return db
        .selectFrom("deliveries")
        .selectAll()
        .where("post_id", "=", postId)
        .execute();
    },

    async begin(rows) {
      if (rows.length === 0) return;
      const db = await open();
      await db
        .insertInto("deliveries")
        .values(rows.map((row) => ({ ...FRESH, ...row })))
        .onConflict((clash) =>
          clash
            .columns(["post_id", "channel_id"])
            .doUpdateSet((eb) => {
              const columns = [
                ...["publication_id", "round", "delivery_id"],
                ...Object.keys(FRESH),
              ] as (keyof Row)[];
              return Object.fromEntries(
                columns.map((name) => [name, eb.ref(`excluded.${name}`)]),
              );
            })
            .whereRef("deliveries.round", "<", "excluded.round"),
        )
        .execute();
    },

    async change(row, to) {
      const db = await open();
      let query = db.updateTable("deliveries").set(to);
      for (const name of SEEN) query = query.where(name, "=", row[name]);
      const { token } = row;
      query =
        token === null
          ? query.where("token", "is", null)
          : query.where("token", "=", token);
      return query.returningAll().executeTakeFirst();
    },

    async unfinished() {
      const db = await open();
      const rows = await db
        .selectFrom("deliveries")
        .select("post_id")
        .distinct()
        .where((eb) =>
          eb.or([
            eb("noted", "=", false),
            eb("state", "in", ["claimed", "handed"]),
          ]),
        )
        .execute();
      return rows.map(({ post_id }) => post_id);
    },

    async seal(copies) {
      if (copies.length === 0) return;
      const db = await open();
      await db
        .insertInto("sealed")
        .values([...copies])
        .onConflict((clash) =>
          clash
            .columns(["post_id", "channel_id", "round", "number"])
            .doUpdateSet((eb) => ({
              content_hash: eb.ref("excluded.content_hash"),
              sealed_at: eb.ref("excluded.sealed_at"),
              copy: eb.ref("excluded.copy"),
            })),
        )
        .execute();
    },

    async copiesOf(postId, round) {
      const db = await open();
      return db
        .selectFrom("sealed")
        .selectAll()
        .where("post_id", "=", postId)
        .where("round", "=", round)
        .orderBy("number", "desc")
        .execute();
    },

    async addFile(file) {
      const db = await open();
      await db.insertInto("media").values(file).execute();
    },

    async filesOf(postId) {
      const db = await open();
      return db
        .selectFrom("media")
        .select(FILE)
        .where("post_id", "=", postId)
        .orderBy("at", "desc")
        .execute();
    },

    async file(name) {
      const db = await open();
      return db
        .selectFrom("media")
        .selectAll()
        .where("name", "=", name)
        .executeTakeFirst();
    },

    async hold(held) {
      const db = await open();
      const { post_id: _, ...rest } = held;
      await db
        .insertInto("held")
        .values(held)
        .onConflict((clash) => clash.column("post_id").doUpdateSet(rest))
        .execute();
    },

    async letGo(postId) {
      const db = await open();
      await db.deleteFrom("held").where("post_id", "=", postId).execute();
    },

    async held(postId) {
      const db = await open();
      return db
        .selectFrom("held")
        .selectAll()
        .where("post_id", "=", postId)
        .executeTakeFirst();
    },

    async heldIn(publicationId) {
      const db = await open();
      return db
        .selectFrom("held")
        .selectAll()
        .where("publication_id", "=", publicationId)
        .orderBy("since")
        .execute();
    },
  };
}
