/**
 * What to do when somebody else's document claims one of our ids. Anybody can
 * give a document of theirs any slug: `executeBatch` (6.3.9) doesn't look. The
 * id then names two documents, and whatever takes an id or a slug refuses it.
 * What `by-id.ts` reads goes by ids only. For what hangs under what, for a log
 * and for every write there is nothing like that.
 */
import { creationActions, groupDocumentType } from "document-model";
import { isAnswer, problem } from "../errors.js";
import { withLock } from "../locks.js";
import { byId, erase, isDeleted, logOnce } from "./by-id.js";
import { switchboard } from "./switchboard.js";

const AMBIGUOUS =
  /^Ambiguous identifier "(.+?)": .*slug for document ID "(.+?)"/;

/** The id that names two documents, and the one that has it as its slug. */
function claimIn(error: unknown): { id: string; by: string } | undefined {
  const message = error instanceof Error ? error.message : "";
  const [, id, by] = AMBIGUOUS.exec(message) ?? [];
  return id && by ? { id, by } : undefined;
}

/** Whether the reactor refused an id because it names two documents. */
export const isClaimed = (error: unknown): boolean =>
  claimIn(error) !== undefined;

/**
 * Runs a read that takes an id or a slug, with an id of ours. If somebody's
 * document has claimed it, this says so, and the log names that document, once.
 * So never use this with an id that may not be ours: anybody could have an
 * administrator delete whatever they like.
 */
export async function withOwnId<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const claim = claimIn(error);
    if (!claim) throw error;
    // One after another: what frees an id claims it, too, for a moment.
    return withLock(`own-id:${claim.id}`, () => settled(read));
  }
}

/** The read, once nobody claims the id any more, or why that can't be. */
async function settled<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const claim = claimIn(error);
    if (!claim) throw error;
    if (await isLeftOver(claim.by)) {
      await free(claim.id);
      return read();
    }
    logOnce(
      `Document ${claim.id}`,
      `another document has its id as a slug, so Masthead can't work with it. An administrator of the Switchboard can delete ${claim.by}`,
    );
    throw problem(
      "BLOCKED",
      "Another document on this Switchboard has taken the id of a part of this publication, so nothing in it can be changed or published. Try again in a moment. If that doesn't help, ask whoever runs this Switchboard: its log says which document to delete.",
    );
  }
}

/** Whether this is what `withOwnId` has said. */
export const isBlocked = (error: unknown): error is Error =>
  isAnswer(error) && error.extensions.code === "BLOCKED";

const NAME = "Masthead frees an id";

/**
 * Whether nobody needs the document that claims an id. A deleted one can keep
 * its slug, and no administrator can delete it again. Or it is one of `free`'s
 * that a crash has left behind. Anybody can give theirs that name, and only
 * loses the slug by it.
 */
async function isLeftOver(id: string): Promise<boolean> {
  const document = await byId(id, { scopes: ["document"] });
  return document ? document.header.name === NAME : isDeleted(id);
}

/**
 * Takes the slug from whatever has it. The last document to claim one gets it,
 * so a new one does that, and gives it back when it is deleted.
 */
async function free(slug: string): Promise<void> {
  const { read, write } = switchboard().client;
  const document = await read.newDocument(groupDocumentType, { name: NAME });
  const { header } = document;
  header.slug = slug;
  const batch = await write.executeBatch({
    jobs: [
      {
        key: "0",
        documentId: header.id,
        scope: "document",
        branch: "main",
        actions: creationActions(document, header.protocolVersions ?? {}),
        dependsOn: [],
      },
    ],
  });
  await batch.readable;
  await erase(header.id);
}
