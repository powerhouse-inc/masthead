/**
 * What the name of a connection says. Our pieces make it, and the engine keeps
 * it: `@ada`, or for a newsletter `Tide letter (list1) · 1,284 readers`.
 */

/** As `withReaders` in `pieces/shared/readers.ts` ends a name. */
const READERS = / · (?:([\d,]+) readers?|number of readers unknown)$/;
/** All of a name if not even the newsletter's could be read. */
const NOBODY = "Number of readers unknown";

/** How many people get the newsletter, or null if it isn't one or not known. */
export function readersIn(label: string): number | null {
  const count = READERS.exec(label)?.[1];
  return count ? Number(count.replaceAll(",", "")) : null;
}

/**
 * Whose account it is, without the number of readers, which changes. Undefined
 * if the name doesn't tell: then it can't be compared with another.
 */
export const accountIn = (label: string): string | undefined =>
  label === NOBODY ? undefined : label.replace(READERS, "") || undefined;
