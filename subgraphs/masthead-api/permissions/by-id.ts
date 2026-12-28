/**
 * Reading documents whose ids we already hold. Most of the reactor's methods
 * take an id or a slug, and anybody can give a document of their own one of our
 * ids as its slug: see `own-id.ts`. The id then names two documents, and those
 * methods refuse it. `getMany`, and `find` with `ids`, know no slugs.
 */
import type { ViewFilter } from "@powerhousedao/reactor";
import { createAction, type PHDocument } from "document-model";
import { logFailure, problem } from "../errors.js";
import { withOwnId } from "./own-id.js";
import { isEnforcing, switchboard } from "./switchboard.js";

/** What is in the log already. */
const logged = new Set<string>();

/** For what is wrong with a document, and comes up again with every look. */
export function logOnce(what: string, error: unknown) {
  const about = `${what} ${String(error)}`;
  if (logged.has(about)) return;
  logged.add(about);
  logFailure(what, error);
}

/** The document with this id, or nothing if there is none, or not any more. */
export async function byId<TDocument extends PHDocument = PHDocument>(
  id: string,
  view?: ViewFilter,
): Promise<TDocument | undefined> {
  const { read } = switchboard().client;
  // Without it the list is empty in 6.3.9, though the docs say that this throws.
  return (await read.getMany<TDocument>([id], view)).at(0);
}

/** The same, for one that has to be there. */
export async function existing<TDocument extends PHDocument = PHDocument>(
  id: string,
): Promise<TDocument> {
  const document = await byId<TDocument>(id);
  if (document) return document;
  throw new Error(`Document ${id} is gone`);
}

/**
 * Whether the document was deleted, for certain. It can also be missing for a
 * moment, while the reactor reads its documents in again, and what this says
 * decides whether others go, too.
 *
 * The reactor's client would do with a slug as well, and once a document is
 * deleted, its id leads to whoever has it as theirs.
 */
export async function isDeleted(id: string): Promise<boolean> {
  try {
    // With the decisions on, this finds deleted ones, too.
    const { state } = await switchboard().view.get(id, {
      scopes: ["document"],
    });
    return state.document.isDeleted === true;
  } catch {
    // Where it decides nothing, the view never shows one that is deleted.
    return !isEnforcing() && isDeletedForWrites(id);
  }
}

/** The same by what the reactor's writes go by, which it never reads in again. */
async function isDeletedForWrites(id: string): Promise<boolean> {
  const { write } = switchboard().client;
  try {
    // A deleted one's id leads to whoever has it as a slug.
    if ((await write.describe(id)).documentId === id) return false;
  } catch (error) {
    const { name } = error as Error;
    if (name !== "DocumentNotFoundError") return false;
  }
  return write.isDocumentIdTaken(id);
}

/**
 * How many operations the document has in each scope. By the reactor's own look:
 * with some of its flags off, its client hides our documents from everyone.
 */
export const operationsIn = async (
  id: string,
): Promise<Record<string, number>> =>
  (await switchboard().view.get(id, { scopes: ["document"] })).header.revision;

/**
 * The document, or nothing if there certainly is none: it was deleted, or never
 * made. For whatever deletes or replaces something because a document is gone:
 * one that only can't be found at the moment is refused here.
 */
export async function ifNotGone<TDocument extends PHDocument = PHDocument>(
  id: string,
): Promise<TDocument | undefined> {
  const document = await byId<TDocument>(id);
  if (document || (await isDeleted(id))) return document;
  // The reactor asks its log for this, where everything stays.
  if (!(await switchboard().client.write.isDocumentIdTaken(id))) {
    return undefined;
  }
  logOnce(
    `Document ${id}`,
    "the reactor can't find it, and doesn't say that it was deleted. Until it does either, Masthead leaves alone whatever belongs to it",
  );
  throw problem(
    "NOT_NOW",
    "The Switchboard can't find a part of this at the moment, so nothing was changed. Try again in a minute. If that doesn't help, ask whoever runs the Switchboard: its log says which document it is.",
  );
}

/**
 * Whether the document is there, for certain either way: refuses if that can't
 * be told. For whatever is a yes or a no for good.
 */
export async function isThere(id: string): Promise<boolean> {
  try {
    const { state } = await switchboard().view.get(id, {
      scopes: ["document"],
    });
    return state.document.isDeleted !== true;
  } catch {
    return (await ifNotGone(id)) !== undefined;
  }
}

/**
 * Refuses if the log has more of the document than what was read of it. While
 * the reactor reads its documents in again, it can show one as it was a while
 * ago. So whatever a document doesn't have says nothing before this has run,
 * with the very document that was looked at.
 */
export async function requireCurrent(
  { header: { id, revision } }: PHDocument,
  scopes: string[] = ["global"],
): Promise<void> {
  const { read } = switchboard().client;
  for (const scope of scopes) {
    const { results } = await withOwnId(
      () =>
        read.getOperations(
          id,
          { scopes: [scope] },
          { sinceRevision: revision[scope] ?? 0 },
          { cursor: "", limit: 1 },
        ),
      "readable",
    );
    if (results.length === 0) continue;
    logOnce(
      `Document ${id}`,
      "the reactor has shown an earlier state of it than its log has. Masthead concludes nothing from that, and looks again later",
    );
    throw problem(
      "NOT_NOW",
      "The Switchboard hasn't read all of this in yet, so nothing was changed. Try again in a minute. If that doesn't help, ask whoever runs the Switchboard: its log says which document it is.",
    );
  }
}

/**
 * Deletes a document, unless it is deleted already. Call it only with something
 * that proves that the document may go: what it belongs to `isDeleted`, or it is
 * `NOT_IN_USE`. That something can't be found proves nothing. The links to it stay, and
 * lead nowhere: `deleteDocument` takes them back as well, and fails with that
 * when the drive went first.
 */
export async function erase(documentId: string): Promise<void> {
  if (await isDeleted(documentId)) return;
  const { write } = switchboard().client;
  const type = "DELETE_DOCUMENT";
  const action = createAction(
    type,
    { documentId },
    undefined,
    undefined,
    "document",
  );
  const send = () => write.execute(documentId, "main", [action]);
  // It may have lost its mark already.
  const erased = await withOwnId(send, "written", documentId);
  await erased.readable;
}

/** How many documents are in memory at once, at most. */
const PAGE = 20;

/**
 * The documents with these ids, page by page. Those that are gone are left out,
 * and so is one that can't be read: it must not stop the others. Whoever must
 * not miss one gets the ids of all that were left out, with `whenAbsent`.
 */
export async function* inPages(
  ids: string[],
  view?: ViewFilter,
  whenAbsent?: (id: string) => Promise<unknown>,
): AsyncGenerator<PHDocument> {
  const { read } = switchboard().client;
  for (let from = 0; from < ids.length; from += PAGE) {
    const page = ids.slice(from, from + PAGE);
    let documents: PHDocument[] = [];
    try {
      documents = await read.getMany(page, view);
    } catch {
      for (const id of page) {
        try {
          documents.push(...(await read.getMany([id], view)));
        } catch (error) {
          logOnce(`Document ${id} can't be read`, error);
        }
      }
    }
    yield* documents;
    if (!whenAbsent) continue;
    const found = new Set(documents.map(({ header }) => header.id));
    for (const id of page) if (!found.has(id)) await whenAbsent(id);
  }
}
