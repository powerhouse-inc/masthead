/** Reading documents whose ids we already hold. */
import type { PHDocument } from "document-model";
import { logFailure } from "../errors.js";
import { switchboard } from "./switchboard.js";

/** How many documents are in memory at once, at most. */
const PAGE = 20;

/**
 * The documents with these ids, page by page. Those that are gone are left out,
 * and so is one that can't be read: it must not stop the others.
 */
export async function* inPages(ids: string[]): AsyncGenerator<PHDocument> {
  const { read } = switchboard().client;
  for (let from = 0; from < ids.length; from += PAGE) {
    const page = ids.slice(from, from + PAGE);
    let documents: PHDocument[] = [];
    try {
      documents = await read.getMany(page);
    } catch {
      for (const id of page) {
        try {
          documents.push(...(await read.getMany([id])));
        } catch (error) {
          logFailure(`Document ${id} can't be read`, error);
        }
      }
    }
    yield* documents;
  }
}
