/**
 * Where a post may be out already, whatever its document says: a draft that was
 * published before, and left out where nobody knew, looks like any other one. The
 * publisher says so here, from its ledger, and calls `afterChange` of `news.ts`
 * when that changes.
 */
export interface MayBeOut {
  channelId: string;
  /**
   * - `SENT`: it is there, in this version or an earlier one;
   * - `SENDING`: it was handed over, and there is no answer yet;
   * - `UNCLEAR`: nobody knows whether it arrived.
   */
  state: "SENT" | "SENDING" | "UNCLEAR";
  /** When it was sent, as far as that is known. */
  at: string | null;
  url: string | null;
}

/** By the posts' ids. One that is nowhere may be missing. */
export type FindOut = (
  postIds: readonly string[],
) => Promise<ReadonlyMap<string, MayBeOut[]>>;

const KEY = Symbol.for("masthead.room.out");
const holder = globalThis as { [KEY]?: FindOut };

export function setMayBeOut(find: FindOut | undefined): void {
  holder[KEY] = find;
}

export const mayBeOutOf: FindOut = async (postIds) =>
  (await holder[KEY]?.(postIds)) ?? new Map<string, MayBeOut[]>();
