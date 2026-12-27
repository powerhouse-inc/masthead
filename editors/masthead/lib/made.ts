/**
 * Which drafts and ideas of a person became posts. A browser can restore a tab
 * that was closed long ago, with all that it held. What has become a post since
 * must not come back with it, or it would be made a second time. So the device
 * remembers it for as long as it keeps anything: see `sign-out.ts`.
 *
 * It keeps no words, only what they are told by.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { keepIn, readKept } from "./device.js";
import { DAYS_KEPT } from "./sign-out.js";

/** The same for the same words. */
export const digestOf = (words: readonly unknown[]): string =>
  bytesToHex(sha256(utf8ToBytes(JSON.stringify(words)))).slice(0, 24);

export interface Made {
  has: (name: string) => boolean;
  add: (names: readonly string[]) => void;
}

/** When each of them was made. */
type Times = Record<string, number>;
const isTimes = (value: unknown): value is Times =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every((at) => typeof at === "number");

const KEPT = DAYS_KEPT * 24 * 3_600_000;

export function createMade(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  key: string,
  now = () => Date.now(),
): Made {
  // Another tab may have made one, so it is read anew each time.
  const all = (): Times => {
    const kept = Object.entries(readKept(storage, key, isTimes) ?? {});
    return Object.fromEntries(kept.filter(([, at]) => now() - at <= KEPT));
  };
  return {
    has: (name) => name in all(),
    add(names) {
      const more = names.map((name) => [name, now()] as const);
      keepIn(storage, key, { ...all(), ...Object.fromEntries(more) });
    },
  };
}
