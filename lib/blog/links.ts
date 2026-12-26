/**
 * The addresses of the blog. `base` is where the built-in blogs live, without a
 * slash at the end, such as
 * `https://switchboard.example/api/@froid1911/masthead/blog`.
 */
import { cleanText } from "./escape.js";
import type { Blog } from "./types.js";

const part = (text: string) => encodeURIComponent(cleanText(text));

/** An address from outside, if it is a web address. */
export function safeUrl(url: string | null | undefined): string | null {
  if (!url || !URL.canParse(url)) return null;
  const { protocol, href } = new URL(url);
  return protocol === "https:" || protocol === "http:" ? href : null;
}

/** The one place that makes an article's link. */
export function articleUrl(
  blog: Pick<Blog, "slug" | "siteAddress">,
  slug: string,
  base: string,
): string {
  const own = blog.siteAddress?.includes("{slug}")
    ? safeUrl(blog.siteAddress.replaceAll("{slug}", () => part(slug)))
    : null;
  return own ?? `${base}/${part(blog.slug)}/${part(slug)}`;
}

function withQuery(address: string, query: Record<string, string | undefined>) {
  const given = Object.entries(query).filter(
    (entry): entry is [string, string] => entry[1] !== undefined,
  );
  if (given.length === 0) return address;
  const params = new URLSearchParams(
    given.map(([key, value]) => [key, cleanText(value)]),
  );
  return `${address}?${params}`;
}

/** The built-in index, from the newest article or after a cursor. */
export const blogUrl = (
  blog: Pick<Blog, "slug">,
  base: string,
  after?: string,
): string =>
  withQuery(`${base}/${part(blog.slug)}`, { after });

/** The built-in page of a tag. A query, as a tag may have any character. */
export const tagUrl = (
  blog: Blog,
  tag: string,
  base: string,
  after?: string,
): string => withQuery(`${base}/${part(blog.slug)}`, { tag, after });

export const feedUrl = (
  blog: Pick<Blog, "slug">,
  file: "feed.xml" | "feed.json" | "sitemap.xml",
  base: string,
): string => `${base}/${part(blog.slug)}/${file}`;

/**
 * The cursor that readers get: the source's own, with the blog it belongs to.
 */
export function sealCursor(blog: Blog, next: string | null): string | null {
  if (next === null) return null;
  const bytes = new TextEncoder().encode(JSON.stringify([blog.slug, next]));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** No sealed cursor is as long as this. */
export const LONGEST_CURSOR = 1000;

/** The source's cursor again, or null if this isn't one of this blog's. */
export function openCursor(blog: Blog, cursor: string): string | null {
  if (cursor.length > LONGEST_CURSOR) return null;
  try {
    const binary = atob(cursor.replaceAll("-", "+").replaceAll("_", "/"));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!Array.isArray(value)) return null;
    const [slug, next] = value as unknown[];
    return slug === blog.slug && typeof next === "string" ? next : null;
  } catch {
    return null;
  }
}
