/**
 * What has come through the door already. Somebody on a slow connection sends
 * the very same thing again when no answer comes, and gets the first answer.
 */
import type { Action, Operation } from "document-model";
import { createHash } from "node:crypto";
import { timeOf } from "./door-checks.js";
import { withOwnId } from "./permissions/own-id.js";
import { switchboard } from "./permissions/switchboard.js";
import type { PostTables } from "./post-tables.js";

/** The `contentRevision` before and after a batch. */
export interface Step {
  madeOn: number;
  contentRevision: number;
}

/** Nobody waits longer than that for an answer. */
const KEPT_MS = 7 * 24 * 60 * 60_000;

const signatureOf = ({ context }: Action): string | undefined =>
  context?.signer?.signatures.at(-1)?.at(-1);

/** The same for the same signed actions only. */
const keyOf = (actions: readonly Action[]): string =>
  createHash("sha256").update(actions.map(signatureOf).join()).digest("hex");

/**
 * Notes what the actions are about to do. Before they do it, so that no crash
 * comes in between. Hold the post's lock.
 */
export async function noteSent(
  db: PostTables,
  postId: string,
  actions: readonly Action[],
  { madeOn, contentRevision }: Step,
): Promise<void> {
  const old = new Date(Date.now() - KEPT_MS).toISOString();
  await db
    .deleteFrom("sent")
    .where("post_id", "=", postId)
    .where("sent_at", "<", old)
    .execute();
  const row = {
    made_on: madeOn,
    content_revision: contentRevision,
    sent_at: new Date().toISOString(),
  };
  await db
    .insertInto("sent")
    .values({ post_id: postId, key: keyOf(actions), ...row })
    .onConflict((conflict) =>
      conflict.columns(["post_id", "key"]).doUpdateSet(row),
    )
    .execute();
}

/** What these very actions have done, if all of them are in the post already. */
export async function sentBefore(
  db: PostTables,
  postId: string,
  actions: readonly Action[],
): Promise<Step | undefined> {
  const row = await db
    .selectFrom("sent")
    .select(["made_on", "content_revision"])
    .where("post_id", "=", postId)
    .where("key", "=", keyOf(actions))
    .executeTakeFirst();
  if (!row || !(await areIn(postId, actions))) return undefined;
  return { madeOn: row.made_on, contentRevision: row.content_revision };
}

/** Whether the post's history has them, and they count. */
async function areIn(
  postId: string,
  actions: readonly Action[],
): Promise<boolean> {
  const { read } = switchboard().client;
  const dates = actions.map(({ timestampUtcMs }) => timestampUtcMs);
  // With any other date they can't have got in.
  if (dates.some((date) => timeOf(date) === undefined)) return false;
  const [timestampFrom] = dates.toSorted();
  const found: Operation[] = [];
  let cursor: string | undefined = "";
  while (cursor !== undefined) {
    const paging = { cursor, limit: 200 };
    const page: Awaited<ReturnType<typeof read.getOperations>> =
      await withOwnId(
        () =>
          read.getOperations(
            postId,
            { scopes: ["global"] },
            { timestampFrom },
            paging,
          ),
        "readable",
      );
    found.push(...page.results);
    cursor = page.nextCursor;
  }
  return actions.every((action) =>
    found.some(
      ({ action: stored, error, deniedReason }) =>
        stored.id === action.id &&
        signatureOf(stored) === signatureOf(action) &&
        !error &&
        !deniedReason,
    ),
  );
}
