/**
 * Where Masthead keeps each channel's seal key: in a small table of the API's
 * own relational database, so it survives a restart and Masthead can read it to
 * sign a post. The same key is also a secret of the connection, which the piece
 * reads to check the seal; the one here is the one that wins, and connecting
 * writes both from it.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { tablesIn } from "./table.js";

export interface SealKeys {
  /** The channel's key, or nothing if it has none. */
  get(channelId: string): Promise<string | undefined>;
  /** Sets the channel's key, in place of any before. */
  set(channelId: string, key: string): Promise<void>;
  /** Forgets the channel's key. */
  remove(channelId: string): Promise<void>;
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
    async set(channelId, key) {
      await (
        await tables()
      )
        .insertInto("masthead_seal_keys")
        .values({ channel_id: channelId, seal_key: key })
        .onConflict((clash) =>
          clash.column("channel_id").doUpdateSet({ seal_key: key }),
        )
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
  };
}

/** A store in memory, for a Switchboard that offers no database. */
export function sealKeysInMemory(): SealKeys {
  const keys = new Map<string, string>();
  return {
    get: (channelId) => Promise.resolve(keys.get(channelId)),
    set: (channelId, key) => {
      keys.set(channelId, key);
      return Promise.resolve();
    },
    remove: (channelId) => {
      keys.delete(channelId);
      return Promise.resolve();
    },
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
