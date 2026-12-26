/** Creating something exactly once, however often it is tried. */
import { forTheTab, keepIn } from "./device.js";
import type { Answer } from "./newsroom.js";

/**
 * What the id of a new document is made from. Sent a second time, the server
 * finishes what the first try has begun instead of beginning again.
 */
export interface Origin {
  nonce: string;
  createdAtUtcIso: string;
}

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** 32 random characters. */
export const newNonce = (): string =>
  [...crypto.getRandomValues(new Uint8Array(16))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

const newOrigin = (): Origin => ({
  nonce: newNonce(),
  createdAtUtcIso: new Date().toISOString(),
});

function stored(store: Store, key: string): Origin | null {
  try {
    const origin = JSON.parse(store.getItem(key) ?? "null") as Origin | null;
    return typeof origin?.nonce === "string" ? origin : null;
  } catch {
    return null;
  }
}

/**
 * Gives `send` the same random origin until one try has worked. It is kept in
 * the tab, so a reload in between doesn't make a second one either.
 */
export function withOneOrigin<TInput, TValue>(
  key: string,
  send: (input: TInput, origin: Origin) => Promise<Answer<TValue>>,
  store: Store = forTheTab,
) {
  return async (input: TInput): Promise<Answer<TValue>> => {
    const origin = stored(store, key) ?? newOrigin();
    keepIn(store, key, origin);
    const answer = await send(input, origin);
    if (answer.ok) store.removeItem(key);
    return answer;
  };
}
