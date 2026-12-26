/**
 * What Masthead itself notes of each delivery: how many runs it has begun for
 * it. The engine's journal has what came of them, but it can lose runs: it keeps
 * them for a while only, and those of a channel that was disconnected go with
 * its workflow. Without this note, a delivery whose run is gone would look like
 * one that never ran.
 *
 * A note stays when its channel goes, and it is one small row.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { tablesIn } from "./table.js";

export interface Tries {
  /**
   * Notes a delivery before its first try here, with the number of runs that
   * somebody has begun before. An older note stays as it is.
   */
  expect(channelId: string, deliveryId: string, runs: number): Promise<void>;
  /** How many runs were begun. Undefined if nobody has noted the delivery. */
  runsOf(channelId: string, deliveryId: string): Promise<number | undefined>;
  /** Sets how many, before the next one begins. Makes no note by itself. */
  began(channelId: string, deliveryId: string, runs: number): Promise<void>;
}

/** The notes in the subgraph's own database. */
export function relationalTries(db: IRelationalDb): Tries {
  const tables = tablesIn(db);
  return {
    async expect(channelId, deliveryId, runs) {
      const row = { channel_id: channelId, delivery_id: deliveryId, runs };
      await (
        await tables()
      )
        .insertInto("masthead_tries")
        .values(row)
        .onConflict((clash) => clash.doNothing())
        .execute();
    },
    async runsOf(channelId, deliveryId) {
      const row = await (
        await tables()
      )
        .selectFrom("masthead_tries")
        .select("runs")
        .where("channel_id", "=", channelId)
        .where("delivery_id", "=", deliveryId)
        .executeTakeFirst();
      return row?.runs;
    },
    async began(channelId, deliveryId, runs) {
      await (
        await tables()
      )
        .updateTable("masthead_tries")
        .set({ runs })
        .where("channel_id", "=", channelId)
        .where("delivery_id", "=", deliveryId)
        .execute();
    },
  };
}

/** Notes in memory. After a restart, nothing is certain any more. */
export function triesInMemory(): Tries {
  const notes = new Map<string, number>();
  const keyOf = (...ids: string[]) => JSON.stringify(ids);
  return {
    expect: (channelId, deliveryId, runs) => {
      const key = keyOf(channelId, deliveryId);
      if (!notes.has(key)) notes.set(key, runs);
      return Promise.resolve();
    },
    runsOf: (...ids) => Promise.resolve(notes.get(keyOf(...ids))),
    began: (channelId, deliveryId, runs) => {
      const key = keyOf(channelId, deliveryId);
      if (notes.has(key)) notes.set(key, runs);
      return Promise.resolve();
    },
  };
}

/** Kept on `globalThis`, as the store of the seal keys. */
const KEY = Symbol.for("masthead.tries");
const holder = globalThis as { [KEY]?: Tries };

/** Hands the notes to the engine, as `setSealKeys` does with the keys. */
export function setTries(store: Tries): void {
  holder[KEY] = store;
}

/** The notes, or some in memory until the start sets the real ones. */
export function tries(): Tries {
  return (holder[KEY] ??= triesInMemory());
}
