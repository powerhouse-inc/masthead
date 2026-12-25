/** Where the pages and the API get their articles. */
import type { Articles } from "./types.js";

/** Until a source is set, there is no blog. */
const NONE: Articles = {
  blog: () => Promise.resolve(null),
  list: () => Promise.resolve({ items: [], next: null }),
  one: () => Promise.resolve(null),
  tags: () => Promise.resolve([]),
};

let current: Articles | null = null;

export const articlesSource = (): Articles => current ?? NONE;

export function setArticlesSource(source: Articles | null): void {
  current = source;
}
