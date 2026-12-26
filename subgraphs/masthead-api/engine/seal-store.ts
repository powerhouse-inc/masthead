/**
 * Where Masthead keeps each channel's seal key: in a small table of the API's
 * own relational database, so it survives a restart and Masthead can read it to
 * sign a post. The same key is also a secret of the connection, which the piece
 * reads to check the seal; the one here is the one that wins, and connecting
 * writes both from it.
 *
 * So there is a row for each channel that has a connection, from before it is
 * made until it is gone. It also says which publication the channel is in, to
 * tell later whether the channel is still there.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { tablesIn } from "./table.js";

/** A channel that has a connection, and the publication it is in. */
export interface Connected {
  channelId: string;
  publicationId: string;
}

export interface SealKeys {
  /** The channel's key, or nothing if it has none. */
  get(channelId: string): Promise<string | undefined>;
  /** Sets the channel's key, in place of any before. */
  set(channel: Connected, key: string): Promise<void>;
  /** Forgets the channel and its key. */
  remove(channelId: string): Promise<void>;
  /** Every channel that has a key. */
  channels(): Promise<Connected[]>;
}

/** A store backed by the subgraph's own database. */
export function relationalSealKeys(db: IRelationalDb): SealKeys {
  const tables = tablesIn(db);
  return {
    async get(channelId) {
      const row = await (
        await tables()
      )
        .selectFrom("masthead_seal_keys")
        .select("seal_key")
        .where("channel_id", "=", channelId)
        .executeTakeFirst();
      return row?.seal_key;
    },
    async set({ channelId, publicationId }, key) {
      const row = { seal_key: key, publication_id: publicationId };
      await (
        await tables()
      )
        .insertInto("masthead_seal_keys")
        .values({ channel_id: channelId, ...row })
        .onConflict((clash) => clash.column("channel_id").doUpdateSet(row))
        .execute();
    },
    async remove(channelId) {
      await (
        await tables()
      )
        .deleteFrom("masthead_seal_keys")
        .where("channel_id", "=", channelId)
        .execute();
    },
    async channels() {
      const rows = await (
        await tables()
      )
        .selectFrom("masthead_seal_keys")
        .select(["channel_id", "publication_id"])
        .execute();
      return rows.map((row) => ({
        channelId: row.channel_id,
        publicationId: row.publication_id,
      }));
    },
  };
}

/** A store in memory, for a Switchboard that offers no database. */
export function sealKeysInMemory(): SealKeys {
  const rows = new Map<string, Connected & { key: string }>();
  return {
    get: (channelId) => Promise.resolve(rows.get(channelId)?.key),
    set: (channel, key) => {
      rows.set(channel.channelId, { ...channel, key });
      return Promise.resolve();
    },
    remove: (channelId) => {
      rows.delete(channelId);
      return Promise.resolve();
    },
    channels: () =>
      Promise.resolve(
        [...rows.values()].map(({ channelId, publicationId }) => ({
          channelId,
          publicationId,
        })),
      ),
  };
}

/** Kept on `globalThis`, like the locks: the engine finds its store here. */
const KEY = Symbol.for("masthead.seal-keys");
const holder = globalThis as { [KEY]?: SealKeys };

/** Hands the store to the engine. The start does it; a test does it with a fake. */
export function setSealKeys(store: SealKeys): void {
  holder[KEY] = store;
}

/** The store, or one in memory until the start sets a real one. */
export function sealKeys(): SealKeys {
  return (holder[KEY] ??= sealKeysInMemory());
}
