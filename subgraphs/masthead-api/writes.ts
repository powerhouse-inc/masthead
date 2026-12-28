/** Changing a document, with a plain reason when it refuses the change. */
import type { Context } from "@powerhousedao/reactor-api";
import type {
  Action,
  MaterializedDocumentModelModule,
  PHBaseState,
  PHDocument,
} from "document-model";
import { Post } from "../../document-models/post/index.js";
import { lookAgain } from "../../processors/post-index/queries.js";
import { Publication } from "../../document-models/publication/index.js";
import { requireRoom, requireStorable } from "./door-checks.js";
import { problem, refusal, type Words } from "./errors.js";
import { withOwnId } from "./permissions/own-id.js";
import { POST_WORDS } from "./post-errors.js";
import { beforeChange } from "./room/news.js";

/** Both kinds of documents have errors of the same name. */
const wordsOf = (type: string): Words | undefined =>
  type === Post.documentModel.global.id ? POST_WORDS : undefined;

/**
 * The document as it would be after the actions. Throws the refusal if one is
 * rejected.
 *
 * A document on a Switchboard keeps only the message of a rejected action, and
 * keeps the action in its history. A copy tells which declared error it was,
 * and leaves no trace.
 */
export function rehearse<TState extends PHBaseState>(
  model: MaterializedDocumentModelModule<TState>,
  document: PHDocument<TState>,
  actions: Action[],
): PHDocument<TState> {
  let copy = model.utils.createDocument(document.state);
  for (const action of actions) {
    copy = model.reducer(copy, action);
    const { error, errorName, errorCode } =
      copy.operations[action.scope]?.at(-1) ?? {};
    if (error) {
      throw refusal(
        { name: errorName ?? "", errorCode: errorCode ?? "" },
        wordsOf(model.documentModel.global.id),
      );
    }
  }
  return copy;
}

/** Now, or a moment after the last thing that happened to the document. */
export const nextDate = ({ header }: PHDocument): number =>
  Math.max(Date.now(), Date.parse(header.lastModifiedAtUtcIso) + 1);

/**
 * The actions, dated after everything in the document. The reactor goes by the
 * dates and not by the order in which actions come, and somebody whose clock is
 * fast may have signed a moment ahead.
 */
export function datedAfter(
  document: PHDocument,
  actions: Action[],
  /** Not before this either. */
  from = 0,
): Action[] {
  const first = Math.max(nextDate(document), from);
  return actions.map((action, index) => ({
    ...action,
    timestampUtcMs: new Date(first + index).toISOString(),
  }));
}

/**
 * The one way in which a post or a publication changes, whoever has signed the
 * actions. Returns once a read sees the change, so whatever has to look at the
 * document after each change belongs at the end of this. New documents come
 * from `permissions/create.ts`.
 */
export async function apply(
  { write }: Pick<Context["clients"], "write">,
  documentId: string,
  actions: Action[],
) {
  const end = await beforeChange(documentId);
  try {
    const handle = await withOwnId(() =>
      write.execute(documentId, "main", actions),
    );
    const { job } = await handle.readable;
    lookAgain(documentId);
    return job.result;
  } finally {
    // Also if it failed: nobody knows then what has become of it.
    end();
  }
}

/**
 * Applies the actions, or none of them. Returns once a read sees the change.
 * Read the document and call this within one lock.
 */
export async function write<TState extends PHBaseState>(
  { clients }: Pick<Context, "clients">,
  model: MaterializedDocumentModelModule<TState>,
  document: PHDocument<TState>,
  actions: Action[],
): Promise<void> {
  // What a publication holds is typed by people. Posts get their words through
  // the door, and what the Switchboard notes there must not be lost.
  if (model.documentModel.global.id === Publication.documentModel.global.id) {
    requireStorable(actions);
    requireRoom(actions);
  }
  rehearse(model, document, actions);
  const result = await apply(
    clients,
    document.header.id,
    datedAfter(document, actions),
  );
  if (result?.actions.some(({ kind }) => kind !== "applied")) {
    // Fine a moment ago: someone wrote to the drive without this API.
    throw problem(
      "CONFLICT",
      "Someone else changed this at the same moment. Reload the page and try again.",
    );
  }
}
