/**
 * Our ids are ours, also as slugs. Anybody can give a document of theirs any
 * slug: `executeBatch` (6.3.9) doesn't look. If that is the id of one of our
 * documents, the id names two, and whatever takes an id or a slug refuses it.
 *
 * What we read goes by ids only, and doesn't notice: `by-id.ts`, `parents.ts`.
 * It gets in the way of writes, of reading a log, and of others: Connect finds
 * documents by id or slug. So Masthead takes the slug away from the document.
 * An id is random, and nobody has an honest use for ours.
 */
import {
  createAction,
  creationActions,
  groupDocumentType,
} from "document-model";
import { isAnswer, logFailure, problem } from "../errors.js";
import { withLock } from "../locks.js";
import { isMarked } from "./marks.js";
import { switchboard } from "./switchboard.js";

/** An id that names two documents, and the one that has it as its slug. */
interface Claim {
  id: string;
  by: string;
}

/**
 * How the reactor refuses it. The id is ours, and what has no quotation mark in
 * it. The other document's can be anything: once, whoever made a document chose
 * its id.
 */
const AMBIGUOUS =
  /^Ambiguous identifier "([^"]+)": matches both .* and slug for document ID "([^]*)$/;

/** Enough of a document's id to find it, on one line. */
const legible = (id: string) => JSON.stringify(id.slice(0, 80)).slice(1, -1);

/**
 * The claim that made the reactor refuse an id, if the id is that of a document
 * of ours, or of the one that is being made. Any other slug is its owner's, also
 * one that is the id of somebody else's document.
 */
async function claimIn(
  error: unknown,
  unfinished?: string,
): Promise<Claim | undefined> {
  const message = error instanceof Error ? error.message : "";
  const [, id, rest] = AMBIGUOUS.exec(message) ?? [];
  if (!id || !rest) return undefined;
  if (id !== unfinished && !(await isMarked(id))) return undefined;
  return { id, by: legible(rest.replace(/"\. Please use [^"]*$/, "")) };
}

/** Somebody has to be very quick to claim an id again that often in between. */
const TRIES = 5;

/**
 * What a task needs of the job that frees an id. A write goes on once that is
 * stored. A read has to wait until it can be read, which takes longer, and gives
 * others more time to claim the id again.
 */
type Stage = "written" | "readable";

/**
 * Does something that takes an id or a slug, with an id of ours: a write up to
 * the point where the reactor has accepted it, or a read, for which `needs` is
 * "readable". If somebody claims the id, it is freed, and this is done again.
 * `unfinished` is the id of a document that Masthead is just making, which has no
 * mark yet.
 */
export async function withOwnId<T>(
  task: () => Promise<T>,
  needs: Stage = "written",
  unfinished?: string,
): Promise<T> {
  try {
    return await task();
  } catch (error) {
    const claim = await claimIn(error, unfinished);
    if (!claim) throw error;
    // The others that wait for the same find it done.
    return withLock(`own-id:${claim.id}`, () =>
      insist(task, needs, unfinished),
    );
  }
}

async function insist<T>(
  task: () => Promise<T>,
  needs: Stage,
  unfinished?: string,
): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await task();
    } catch (error) {
      const claim = await claimIn(error, unfinished);
      if (!claim) throw error;
      if (tries === TRIES) {
        throw problem(
          "BLOCKED",
          "Somebody on this Switchboard keeps taking the id of a part of this publication, so this couldn't be done. Try again in a moment. If that doesn't help, ask whoever runs this Switchboard: its log says which document does it.",
        );
      }
      await free(claim, needs);
    }
  }
}

/** Whether this is what `withOwnId` has said. */
export const isBlocked = (error: unknown): error is Error =>
  isAnswer(error) && error.extensions.code === "BLOCKED";

/**
 * Takes a slug away from the document that has it, and changes nothing else
 * there. The last document to claim a slug has it, so a new one does that, and
 * gives it back when it is deleted. Both are one job: nobody sees it in between,
 * a crash leaves nothing behind, and two of them at once do no harm.
 */
async function free({ id, by }: Claim, needs: Stage): Promise<void> {
  const { read, write } = switchboard().client;
  const document = await read.newDocument(groupDocumentType);
  const { header } = document;
  header.slug = id;
  const [creation] = creationActions(document, header.protocolVersions ?? {});
  const deletion = createAction(
    "DELETE_DOCUMENT",
    { documentId: header.id },
    undefined,
    undefined,
    "document",
  );
  const actions = [creation, deletion];
  const freed = await write.execute(header.id, "main", actions);
  await freed[needs];
  tell({ id, by });
  lookAgainLater(id);
}

/**
 * Makes sure that others who look for a document of ours by id or slug find it
 * right now, such as the workflow engine. For Connect, see `keepFree`.
 */
export const freeNow = (id: string): Promise<string> =>
  withOwnId(() => switchboard().client.read.resolveIdOrSlug(id), "readable");

// ── for Connect ───────────────────────────────────────────────────────────

const REST_MS = 10_000;

/** The ids that were freed just now, each with the time to look again. */
const resting = new Map<string, NodeJS.Timeout>();

/** Until the id has stayed free for that long, whether anybody asks or not. */
function lookAgainLater(id: string): void {
  clearTimeout(resting.get(id));
  const timer = setTimeout(() => {
    resting.delete(id);
    void keepFree(id);
  }, REST_MS);
  timer.unref();
  resting.set(id, timer);
}

/**
 * Frees an id of ours for others than us, if somebody claims it. Any change of
 * the document that did claims it again, and costs its maker less than this
 * costs us. So it happens once in ten seconds at most, however often they do it.
 * Never fails, and nothing of ours has to wait for it.
 */
export async function keepFree(id: string): Promise<void> {
  if (resting.has(id)) return;
  try {
    await switchboard().client.read.resolveIdOrSlug(id);
  } catch (error) {
    try {
      const claim = await claimIn(error);
      if (claim && !resting.has(id)) await free(claim, "readable");
    } catch (another) {
      logFailure(`Document ${id} couldn't be freed from a slug`, another);
    }
  }
}

// ── the log ───────────────────────────────────────────────────────────────

/** Of so many documents that claim one id, the log has the names. */
const NAMED = 3;

/** How often each id was freed, and from which documents, as far as named. */
const history = new Map<string, { times: number; from: Set<string> }>();

/** Names each document once, but writes a few lines at most in a loop. */
function tell({ id, by }: Claim): void {
  const seen = history.get(id) ?? { times: 0, from: new Set<string>() };
  history.set(id, seen);
  seen.times++;
  const isNew = !seen.from.has(by) && seen.from.size < NAMED;
  // The 10th time, the 100th, and so on.
  if (!isNew && !/^10+$/.test(String(seen.times))) return;
  if (isNew) seen.from.add(by);
  const times = seen.times > 1 ? ` This was time number ${seen.times}.` : "";
  logFailure(
    `Document ${id}`,
    `document ${by} had its id as a slug, so that nobody could tell the two apart. Masthead has taken the slug away from it, and changed nothing else there.${times}`,
  );
}
