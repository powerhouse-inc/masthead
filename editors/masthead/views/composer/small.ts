/**
 * A small text beside the post, such as a note that somebody is typing. As with
 * the post's own words, each page keeps its own. What a page that is gone has
 * left behind joins the one that is typed next.
 */
import type { Keeper } from "./keeper.js";

export interface SmallText {
  get: () => string;
  set: (next: string | ((now: string) => string)) => void;
  subscribe: (listener: () => void) => () => void;
  /** False if it is only on this page, as the device is full. */
  isKept: () => boolean;
}

/** Puts an older text and the one that is there now together. */
export type JoinTexts = (older: string, now: string) => string;

export const joinLines: JoinTexts = (older, now) =>
  older === now ? now : [older, now].filter((text) => text.trim()).join("\n");

export function createSmallText(
  keeper: Keeper,
  postId: string,
  name: string,
  join: JoinTexts,
): SmallText {
  const kept = keeper.small(postId, name);
  let text = kept.read();
  let isKept = true;
  const listeners = new Set<() => void>();
  const set: SmallText["set"] = (next) => {
    text = typeof next === "function" ? next(text) : next;
    isKept = kept.write(text);
    for (const listener of [...listeners]) listener();
  };
  void kept.left().then((left) => {
    if (left.length === 0) return;
    const all = left.map((older) => older.text).reduce(join);
    set((now) => join(all, now));
    if (isKept) for (const { forget } of left) forget();
  });
  return {
    get: () => text,
    set,
    isKept: () => isKept,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
