/**
 * Reading documents whose ids we already hold. Most of the reactor's methods
 * take an id or a slug, and anybody can give a document of their own one of our
 * ids as its slug: see `own-id.ts`. The id then names two documents, and those
 * methods refuse it. `getMany`, and `find` with `ids`, know no slugs.
 */
import type { ViewFilter } from "@powerhousedao/reactor";
import { createAction, type PHDocument } from "document-model";
import { logFailure } from "../errors.js";
import { withOwnId } from "./own-id.js";
import { switchboard } from "./switchboard.js";

/** What is in the log already. */
const logged = new Set<string>();

/** For what is wrong with a document, and comes up again with every look. */
function logOnce(what: string, error: unknown) {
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
 */
export async function isDeleted(id: string): Promise<boolean> {
  if (await byId(id, { scopes: ["document"] })) return false;
  try {
    // With the decisions on, this finds deleted ones, too.
    const { header, state } = await switchboard().client.read.get(id);
    // Somebody else's can have the id as its slug by now.
    return header.id === id && state.document.isDeleted === true;
  } catch {
    return false;
  }
}

/**
 * Deletes a document, unless it is deleted already. The links to it stay, and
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
  const erased = await withOwnId(() =>
    write.execute(documentId, "main", [action]),
  );
  await erased.readable;
}

/** How many documents are in memory at once, at most. */
const PAGE = 20;

/**
 * The documents with these ids, page by page. Those that are gone are left out,
 * and so is one that can't be read: it must not stop the others.
 */
export async function* inPages(
  ids: string[],
  view?: ViewFilter,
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
  }
}
