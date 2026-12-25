/** Changing a document, with a plain reason when it refuses the change. */
import type { Context } from "@powerhousedao/reactor-api";
import type {
  Action,
  MaterializedDocumentModelModule,
  PHBaseState,
  PHDocument,
} from "document-model";
import { problem, refusal } from "./errors.js";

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
      throw refusal({
        name: errorName ?? "",
        errorCode: errorCode ?? "",
        message: error,
      });
    }
  }
  return copy;
}

/**
 * Applies the actions, or none of them. Returns once a read sees the change.
 * Read the document and call this within one lock.
 */
export async function write<TState extends PHBaseState>(
  request: Context,
  model: MaterializedDocumentModelModule<TState>,
  document: PHDocument<TState>,
  actions: Action[],
): Promise<void> {
  rehearse(model, document, actions);
  const handle = await request.clients.write.execute(
    document.header.id,
    "main",
    actions,
  );
  const { job } = await handle.readable;
  if (job.result?.actions.some(({ kind }) => kind !== "applied")) {
    // Fine a moment ago: someone wrote to the drive without this API.
    throw problem(
      "CONFLICT",
      "Someone else changed this at the same moment. Reload the page and try again.",
    );
  }
}
