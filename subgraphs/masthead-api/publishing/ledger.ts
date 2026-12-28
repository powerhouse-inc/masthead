/**
 * What the publisher writes down. Each method makes one change, so a crash can
 * only come between two of them, and a row is only changed by somebody who has
 * seen it as it is. `docs/publishing.md` has the states.
 */
import { sql, type Insertable, type Selectable } from "kysely";
import { createHash } from "node:crypto";
import { within } from "../../../processors/post-index/patience.js";
import { afterChange } from "../room/news.js";
import type { Known } from "./results.js";
import { noted, proofOf, type Noted, type Ready } from "./proof.js";
import type { PublishingDB, PublishingTables } from "./tables.js";
import {
  BLOG_EARLIER_OUT,
  BLOG_EARLIER_UNSURE,
  EARLIER_OUT,
  EARLIER_UNSURE,
} from "./words.js";

export type Row = Selectable<PublishingDB["deliveries"]>;
/** Without a proof, a row neither becomes `ready` nor has a result. */
type Proved = { state: Ready } | Noted;
export type NewRow = Pick<
  Row,
  "post_id" | "channel_id" | "publication_id" | "round" | "delivery_id"
> &
  Omit<Partial<Row>, "state" | "result"> &
  Proved;
/**
 * What may change in a row. Whether it may be out is only ever added to here:
 * `earlierOut` is the one that takes it away.
 */
export type Change = Omit<Partial<Row>, "state" | "result" | "unsure"> & {
  unsure?: true;
} & (Proved | { state?: "claimed" | "handed"; result?: undefined });
export type SealedRow = Selectable<PublishingDB["sealed"]>;
export type FileRow = Selectable<PublishingDB["media"]>;
export type ImageRow = Selectable<PublishingDB["images"]>;
export type Held = Selectable<PublishingDB["held"]>;

export interface Ledger {
  rowsOf(postId: string): Promise<Row[]>;
  /**
   * Adds rows for a round. One that this round has already stays as it is. What
   * may be out of an earlier round goes on in the new row: see `carriedOver`.
   */
  begin(rows: readonly NewRow[]): Promise<void>;
  /**
   * Changes the row if nobody else has since it was read, and gives it as it is
   * then. Undefined if somebody has: then nothing has changed.
   */
  change(row: Row, to: Change): Promise<Row | undefined>;
  /** The posts with a send whose result isn't in the post yet. */
  unfinished(): Promise<Pick<Row, "post_id" | "publication_id">[]>;
  /** The posts with a place of which nobody could be sure. */
  doubtful(): Promise<string[]>;

  /** Notes copies, all or none. None that is there is ever replaced. */
  seal(copies: readonly SealedRow[]): Promise<void>;
  /** The copies of a round, the newest of each place first. */
  copiesOf(postId: string, round: number): Promise<SealedRow[]>;

  addFile(file: FileRow): Promise<void>;
  /** The files of a post without their bytes, the newest first. */
  filesOf(postId: string): Promise<Omit<FileRow, "data">[]>;
  file(name: string): Promise<FileRow | undefined>;

  /** The images of a post that were ever wanted, the first ones first. */
  imagesOf(postId: string): Promise<ImageRow[]>;
  /** Notes images to copy. One that is noted already stays as it is. */
  wantImages(
    postId: string,
    images: readonly Pick<ImageRow, "address" | "shown">[],
  ): Promise<void>;
  /** The posts with an image that is still to be copied. */
  postsWantingImages(): Promise<string[]>;
  /**
   * Changes an image that is to be copied, or has failed, and gives it as it is
   * then. Undefined if there is a copy already, which nothing can change.
   */
  changeImage(
    row: Pick<ImageRow, "post_id" | "key">,
    to: Partial<Omit<ImageRow, "post_id" | "key" | "address" | "shown">>,
  ): Promise<ImageRow | undefined>;
  /**
   * Notes which images are in the post's texts, by their keys, and since when the
   * others aren't.
   */
  noteUse(postId: string, used: readonly string[]): Promise<void>;
  /** The posts with a copy of an image, in their order, from after this one. */
  postsWithImages(after: string, most: number): Promise<string[]>;
  /** All copies that were ever sealed of a post. */
  everSealed(postId: string): Promise<string[]>;
  /**
   * Forgets a copy with its file, if it has been in no text since then. Whether
   * it was there.
   */
  dropImage(
    row: Pick<ImageRow, "post_id" | "key">,
    unusedBefore: string,
  ): Promise<boolean>;
  /** Forgets a file that nothing names. */
  dropFile(name: string): Promise<void>;

  hold(held: Held): Promise<void>;
  letGo(postId: string): Promise<void>;
  held(postId: string): Promise<Held | undefined>;
  heldIn(publicationId: string): Promise<Held[]>;
}

/** Of an image's address. */
export const keyOf = (address: string): string =>
  createHash("sha256").update(address).digest("hex");

const FRESH = {
  unsure: false,
  unsure_since: null,
  sends: 0,
  failures: 0,
  not_before: null,
  due_at: null,
  word_at: null,
  token: null,
  claimed_at: null,
  handed_at: null,
  copy_id: null,
  content_hash: null,
  copy_number: null,
  account: null,
  connection: null,
  result: null,
  known_at: null,
  noted: true,
  off_at: null,
  off_by: null,
} as const satisfies Partial<Insertable<PublishingDB["deliveries"]>>;

const isOnBlog = (row: Row) => row.channel_id === "blog";

/**
 * What a new round takes over from the row of an earlier one. This is the one
 * place where a delivery is forgotten, so it is here that nothing is which may
 * be out: a person has to say what became of it, however the post has got here.
 *
 * As long as nobody knows, the delivery id stays, so that the engine knows it
 * again, and so does the token, for a call that comes back late. Once it is
 * certain that it has arrived, the engine would send nothing more under that id,
 * so there is a new one.
 */
export function carriedOver(old: Row): Partial<Row> {
  const result = old.result === null ? null : (JSON.parse(old.result) as Known);
  const known = old.state === "known" ? result : null;
  if (known?.kind === "sent" || known?.kind === "earlier") {
    return earlierOut(old, known.at);
  }
  if (proofOf(old)) return {};
  // Taken down before it counted as out. Readers' pages go by the row, and the
  // new article replaces it there, so nobody has to look for a second one.
  if (isOnBlog(old) && old.off_at !== null) return {};
  const reason = isOnBlog(old) ? BLOG_EARLIER_UNSURE : EARLIER_UNSURE;
  const unclear = { kind: "unclear", reason } as const;
  return {
    ...{ delivery_id: old.delivery_id, token: old.token, unsure: true },
    unsure_since: old.unsure_since ?? old.handed_at,
    ...toTell(old, unclear),
  };
}

/** Of a row whose round has sent nothing: what an earlier one sent is out. */
export function earlierOut(row: Row, at?: string): Change {
  const reason = isOnBlog(row) ? BLOG_EARLIER_OUT : EARLIER_OUT;
  const certain: Partial<Row> = { unsure: false, unsure_since: null };
  return {
    delivery_id: crypto.randomUUID(),
    ...(certain as Change),
    ...toTell(row, { kind: "earlier", reason, ...(at && { at }) }),
  };
}

/** For people, who look for it by its time and its account. */
const toTell = (
  old: Row,
  result: Extract<Known, { kind: "unclear" | "earlier" }>,
) => ({
  ...noted(result),
  ...{ claimed_at: old.claimed_at, handed_at: old.handed_at },
  ...{ account: old.account, connection: old.connection },
});

/**
 * The parts of a row that say whether it is the one that was read. With its
 * result, so that nobody writes over one that has just come in.
 */
const SEEN = [
  ...(["post_id", "channel_id", "round", "delivery_id"] as const),
  ...(["state", "token", "result"] as const),
];

const FILE = [
  ...["name", "post_id", "source", "mime_type", "bytes"],
  ...["width", "height", "problem", "at"],
] as (keyof Omit<FileRow, "data">)[];

/** A query that takes longer has failed. It may still come through. */
const LIMIT = 30_000;

/** What pages show of it: see `rooms.ts`. */
const SHOWN = ["begin", "change", "wantImages", "changeImage", "noteUse"];

/** The post that a call is about. */
function postIn([first]: unknown[]): string | undefined {
  if (typeof first === "string") return first;
  const [row] = [first].flat() as (Pick<Row, "post_id"> | undefined)[];
  return row?.post_id;
}

/**
 * Whatever waits for a query holds locks, so none may take for ever. For the
 * states of a delivery, one that is given up is like a crash right after it.
 */
export function relationalLedger(
  open: () => Promise<PublishingTables>,
  limit = LIMIT,
): Ledger {
  const ledger = unlimited(open);
  const limited = Object.entries(ledger).map(([name, query]) => [
    name,
    (...args: unknown[]) => {
      const run = query as (...all: unknown[]) => Promise<unknown>;
      const task = run(...args);
      const id = SHOWN.includes(name) ? postIn(args) : undefined;
      if (id !== undefined) {
        // Also of one that was given up on, once it comes through.
        const tell = () => afterChange(id);
        void task.then(tell, tell);
      }
      return within(task, limit);
    },
  ]);
  return Object.fromEntries(limited) as Ledger;
}

function unlimited(open: () => Promise<PublishingTables>): Ledger {
  const change = async (
    row: Row,
    to: Partial<Row>,
  ): Promise<Row | undefined> => {
    const db = await open();
    let query = db.updateTable("deliveries").set(to);
    for (const name of SEEN) {
      const value = row[name];
      query =
        value === null
          ? query.where(name, "is", null)
          : query.where(name, "=", value);
    }
    return query.returningAll().executeTakeFirst();
  };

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
      const db = await open();
      for (const row of rows) {
        const old = await db
          .selectFrom("deliveries")
          .selectAll()
          .where("post_id", "=", row.post_id)
          .where("channel_id", "=", row.channel_id)
          .executeTakeFirst();
        if (!old) {
          await db
            .insertInto("deliveries")
            .values({ ...FRESH, ...row })
            .onConflict((clash) =>
              clash.columns(["post_id", "channel_id"]).doNothing(),
            )
            .execute();
        } else if (old.round < row.round) {
          // Whatever has changed it meanwhile, the next look begins with that.
          await change(old, { ...FRESH, ...row, ...carriedOver(old) });
        }
      }
    },

    change,

    async unfinished() {
      const db = await open();
      return db
        .selectFrom("deliveries")
        .select(["post_id", "publication_id"])
        .distinct()
        .where("noted", "=", false)
        .execute();
    },

    async doubtful() {
      const db = await open();
      const rows = await db
        .selectFrom("deliveries")
        .select("post_id")
        .distinct()
        .where("state", "=", "known")
        .where("unsure", "=", true)
        .where("noted", "=", true)
        .execute();
      return rows.map(({ post_id }) => post_id);
    },

    async seal(copies) {
      if (copies.length === 0) return;
      const db = await open();
      await db
        .insertInto("sealed")
        .values([...copies])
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
        .orderBy("sealed_at", "desc")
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

    async dropFile(name) {
      const db = await open();
      await db.deleteFrom("media").where("name", "=", name).execute();
    },

    async imagesOf(postId) {
      const db = await open();
      return db
        .selectFrom("images")
        .selectAll()
        .where("post_id", "=", postId)
        .orderBy("at")
        .orderBy("key")
        .execute();
    },

    async wantImages(post_id, images) {
      if (images.length === 0) return;
      const db = await open();
      const at = new Date().toISOString();
      const rows = images.map(({ address, shown }) => ({
        ...{ post_id, key: keyOf(address), address, shown },
        ...{ state: "wanted" as const, name: null, problem: null },
        ...{ tries: 0, next_at: at, at, unused_since: null },
      }));
      await db
        .insertInto("images")
        .values(rows)
        .onConflict((clash) => clash.columns(["post_id", "key"]).doNothing())
        .execute();
    },

    async postsWantingImages() {
      const db = await open();
      const rows = await db
        .selectFrom("images")
        .select("post_id")
        .distinct()
        .where("state", "=", "wanted")
        .execute();
      return rows.map(({ post_id }) => post_id);
    },

    async changeImage({ post_id, key }, to) {
      const db = await open();
      return db
        .updateTable("images")
        .set(to)
        .where("post_id", "=", post_id)
        .where("key", "=", key)
        .where("state", "!=", "copied")
        .returningAll()
        .executeTakeFirst();
    },

    async noteUse(postId, used) {
      const db = await open();
      const now = new Date().toISOString();
      const isUsed = sql<boolean>`${sql.ref("key")} = any(${[...used]})`;
      await db
        .updateTable("images")
        .set({
          unused_since: sql<
            string | null
          >`case when ${isUsed} then null else coalesce(unused_since, ${now}) end`,
        })
        .where("post_id", "=", postId)
        .execute();
    },

    async postsWithImages(after, most) {
      const db = await open();
      const rows = await db
        .selectFrom("images")
        .select("post_id")
        .distinct()
        .where("state", "=", "copied")
        .where("post_id", ">", after)
        .orderBy("post_id")
        .limit(most)
        .execute();
      return rows.map(({ post_id }) => post_id);
    },

    async everSealed(postId) {
      const db = await open();
      const rows = await db
        .selectFrom("sealed")
        .select("copy")
        .where("post_id", "=", postId)
        .execute();
      return rows.map(({ copy }) => copy);
    },

    async dropImage({ post_id, key }, unusedBefore) {
      const db = await open();
      const gone = await db
        .with("gone", (all) =>
          all
            .deleteFrom("images")
            .where("post_id", "=", post_id)
            .where("key", "=", key)
            .where("unused_since", "<", unusedBefore)
            .returning("name"),
        )
        .deleteFrom("media")
        .where("post_id", "=", post_id)
        .where("name", "in", (all) => all.selectFrom("gone").select("name"))
        .returning("name")
        .execute();
      return gone.length > 0;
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
