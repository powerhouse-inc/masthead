/**
 * Tells the rooms that a document changes. The API is the only one that changes
 * posts and publications, and all of it goes through here, so a room knows what
 * to read again before its next answer, and reads nothing if nothing has
 * happened.
 *
 * It knows nobody, so everybody can import it.
 */

/** What the rooms offer. */
export interface Listener {
  before(id: string): Promise<() => void>;
  after(id: string): void;
  heard(id: string, revision: number | null): void;
  begun(driveId: string, publicationId: string, postId: string): Promise<void>;
  made(driveId: string, postId: string): void;
  together<T>(
    driveId: string,
    ids: readonly string[],
    task: () => Promise<T>,
  ): Promise<T>;
}

/** Kept on `globalThis`: processors and subgraphs may be separate bundles. */
const KEY = Symbol.for("masthead.room.news");
const holder = globalThis as { [KEY]?: Listener };

export function listen(listener: Listener): void {
  holder[KEY] = listener;
}

/**
 * Call it before a document changes. If it fails, nothing may be changed. Call
 * the result once the change can be read, and also if nobody knows what came of
 * it: the next answer of a room holds it then. That never waits, and never
 * fails.
 */
export async function beforeChange(id: string): Promise<() => void> {
  const end = await holder[KEY]?.before(id);
  return () => {
    end?.();
    afterChange(id);
  };
}

/** The same end for what changes beside a document, and belongs to its answer. */
export const afterChange = (id: string): void => holder[KEY]?.after(id);

/**
 * For the index, which hears of every operation, also of those past the API.
 * `revision` is the one that the document has with it, or null if it may be
 * gone.
 */
export const heardOf = (id: string, revision: number | null): void =>
  holder[KEY]?.heard(id, revision);

/** Call it before a post is made, so that none is forgotten after a crash. */
export const beginsPost = async (
  driveId: string,
  publicationId: string,
  postId: string,
): Promise<void> => holder[KEY]?.begun(driveId, publicationId, postId);

/** Call it once the post is there, and has its place. */
export const hasPost = (driveId: string, postId: string): void =>
  holder[KEY]?.made(driveId, postId);

/**
 * Changes several documents of a drive, and no answer holds only some of it.
 * Hold the publication's lock alone.
 */
export const together = <T>(
  driveId: string,
  ids: readonly string[],
  task: () => Promise<T>,
): Promise<T> => holder[KEY]?.together(driveId, ids, task) ?? task();
