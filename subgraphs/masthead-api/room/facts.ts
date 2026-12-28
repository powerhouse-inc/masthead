/**
 * What takes a while to find out, while pages ask every few seconds. It is kept
 * for a moment, and looked up beside the answer.
 */
import { logFailure } from "../errors.js";

/** So long something counts as it was found. */
const FRESH_MS = 15_000;
/** So long an answer waits for what isn't known at all. */
const PATIENCE_MS = 3_000;
/** What nobody has asked for that long is forgotten. */
const KEPT_MS = 10 * 60_000;

interface Fact {
  value?: unknown;
  /** When it was found, and when somebody last asked. */
  at: number;
  usedAt: number;
  looking?: Promise<void>;
}

const facts = new Map<string, Fact>();

/**
 * The fact as it is known, looked up again in the background once it is old.
 * Without any, it waits a little, and then does without.
 */
export async function known<T>(
  key: string,
  look: () => Promise<T>,
  without: () => T,
): Promise<T> {
  const now = Date.now();
  for (const [other, { usedAt }] of facts) {
    if (now - usedAt > KEPT_MS) facts.delete(other);
  }
  const fact: Fact = facts.get(key) ?? { at: -Infinity, usedAt: now };
  fact.usedAt = now;
  facts.set(key, fact);
  if (now - fact.at >= FRESH_MS) {
    fact.looking ??= look()
      .then((value) => {
        fact.value = value;
        fact.at = Date.now();
      })
      .catch((error: unknown) => {
        logFailure("What surrounds a publication couldn't be found", error);
      })
      .finally(() => {
        fact.looking = undefined;
      });
  }
  if (!("value" in fact) && fact.looking) {
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      fact.looking,
      new Promise((go) => {
        timer = setTimeout(go, PATIENCE_MS);
      }),
    ]);
    clearTimeout(timer);
  }
  return "value" in fact ? (fact.value as T) : without();
}

/** Forgets everything, for tests. */
export const forgetFacts = (): void => facts.clear();

/** Waits for all that is being looked up, however long it takes, for tests. */
export const allFound = async (): Promise<void> => {
  await Promise.all([...facts.values()].map(({ looking }) => looking));
};

/** Goes up when somebody changes the key of a publication. */
const keyChanges = new Map<string, number>();

export const aiVersion = (publicationId: string): number =>
  keyChanges.get(publicationId) ?? 0;

/** After a change of the AI's key: the next answer has to know it. */
export function aiHasChanged(publicationId: string): void {
  keyChanges.set(publicationId, aiVersion(publicationId) + 1);
}
