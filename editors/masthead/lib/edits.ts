/**
 * What somebody has typed into settings and not saved yet. Only the fields that
 * they touched are theirs; the others go on showing what is there.
 */

export interface Edits<T extends object> {
  typed: Partial<T>;
  /** What was in each of these fields when they started to type. */
  from: Partial<T>;
}

const keysIn = <T extends object>(part: Partial<T>) =>
  Object.keys(part) as (keyof T)[];

const pick = <T extends object>(from: Partial<T>, keys: (keyof T)[]) =>
  Object.fromEntries(keys.map((key) => [key, from[key]])) as Partial<T>;

export const typedInto = <T extends object>(
  { typed, from }: Edits<T>,
  now: T,
  change: Partial<T>,
): Edits<T> => ({
  typed: { ...typed, ...change },
  from: { ...pick(now, keysIn(change)), ...from },
});

/** So much of somebody else's words fits into a hint. */
const QUOTED = 60;

/** Says that somebody else has changed a field, or null if nobody has. */
export function meanwhileSays(theirs: string | undefined): string | null {
  if (theirs === undefined) return null;
  const end = "Saving replaces it.";
  if (theirs === "") return `Somebody has emptied this meanwhile. ${end}`;
  if (theirs.length <= QUOTED) {
    return `Somebody has changed this meanwhile to “${theirs}”. ${end}`;
  }
  const length = theirs.length.toLocaleString("en");
  return `Somebody has changed this meanwhile: it has ${length} characters now. ${end}`;
}

/** What saving would change. */
export const changedIn = <T extends object>(
  { typed }: Edits<T>,
  now: T,
): Partial<T> =>
  pick(
    typed,
    keysIn(typed).filter((key) => typed[key] !== now[key]),
  );

/** What somebody else has put there meanwhile, where saving would replace it. */
export const theirsIn = <T extends object>(
  edits: Edits<T>,
  now: T,
): Partial<T> =>
  pick(
    now,
    keysIn(changedIn(edits, now)).filter((key) => edits.from[key] !== now[key]),
  );
