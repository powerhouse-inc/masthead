/**
 * The names under which a reader gets an article's files. Taking an article down
 * ends them, while the same image on another channel stays: that has a name of
 * its own, and neither leads to the other.
 */
import { createHash } from "node:crypto";
import type { Copy } from "../publishing/copies.js";

/** Always the same for a file, so a site can keep it for good. */
export function nameForReaders(name: string): string {
  const digest = createHash("sha256").update(`masthead-blog:${name}`);
  const extension = name.slice(name.lastIndexOf("."));
  return `${digest.digest("base64url").slice(0, 24)}${extension}`;
}

/** The files of a copy, under the ledger's names. */
export const filesIn = ({ media, images }: Copy): string[] => [
  ...new Set(
    [...media, ...images].flatMap(({ name }) => (name === null ? [] : [name])),
  ),
];

/** The copy with the names that readers get, in its text too. */
export function forReaders(copy: Copy): Copy {
  const named = <T extends { name: string | null }>(one: T): T => ({
    ...one,
    name: one.name && nameForReaders(one.name),
  });
  // Each name is random and stands only where a file is meant.
  const inText = (text: string) =>
    filesIn(copy).reduce(
      (all, name) => all.replaceAll(name, nameForReaders(name)),
      text,
    );
  return {
    ...copy,
    html: inText(copy.html),
    markdown: inText(copy.markdown),
    media: copy.media.map(named),
    images: copy.images.map(named),
  };
}
