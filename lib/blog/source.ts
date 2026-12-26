/** Where the pages and the API get their articles. */
import type { Articles } from "./types.js";

/** Until a source is set, there is no blog. */
const NONE: Articles = {
  blog: () => Promise.resolve(null),
  list: () => Promise.resolve({ items: [], next: null }),
  one: () => Promise.resolve(null),
  tags: () => Promise.resolve([]),
};

const KEY = Symbol.for("masthead.blog-articles");
/** Kept on `globalThis`: the two subgraphs may be separate bundles. */
const holder = globalThis as { [KEY]?: Articles | null };

export const articlesSource = (): Articles => holder[KEY] ?? NONE;

export function setArticlesSource(source: Articles | null): void {
  holder[KEY] = source;
}
