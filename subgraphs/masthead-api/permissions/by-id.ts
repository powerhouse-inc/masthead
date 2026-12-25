/**
 * Reading documents whose ids we already hold. Most of the reactor's methods
 * take an id or a slug, and anybody can give a document of their own one of our
 * ids as its slug: `executeBatch` (6.3.9) doesn't look. The id then names two
 * documents, and those methods refuse it. `getMany`, and `find` with `ids`, know
 * no slugs. For what hangs under what, for a log and for every write there is
 * nothing like them: see `blocked`.
 */
import type { ViewFilter } from "@powerhousedao/reactor";
import type { PHDocument } from "document-model";
import { isAnswer, logFailure, problem } from "../errors.js";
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

// ── an id that names two documents ────────────────────────────────────────

const AMBIGUOUS =
  /^Ambiguous identifier "(.+?)": .*slug for document ID "(.+?)"/;

/** The id that names two documents, and the one that has it as its slug. */
function claimed(error: unknown): { id: string; by: string } | undefined {
  const message = error instanceof Error ? error.message : "";
  const [, id, by] = AMBIGUOUS.exec(message) ?? [];
  return id && by ? { id, by } : undefined;
}

/** Whether the reactor refused an id because it names two documents. */
export const isClaimed = (error: unknown): boolean =>
  claimed(error) !== undefined;

/**
 * What to tell people if the reactor refuses an id of ours because of somebody
 * else's document, and nothing if it is about something else. The log names the
 * document, once. So never ask this about an id that may not be ours: anybody
 * could have an administrator delete whatever they like.
 */
export function blocked(error: unknown) {
  const claim = claimed(error);
  if (!claim) return undefined;
  logOnce(
    `Document ${claim.id}`,
    `another document has its id as a slug, so Masthead can't work with it. An administrator of the Switchboard can delete ${claim.by}`,
  );
  return problem(
    "BLOCKED",
    "Another document on this Switchboard has taken the id of a part of this publication, so nothing in it can be changed or published. Ask whoever runs this Switchboard: its log says which document to delete.",
  );
}

/** Whether this is what `blocked` has said. */
export const isBlocked = (error: unknown): error is Error =>
  isAnswer(error) && error.extensions.code === "BLOCKED";
