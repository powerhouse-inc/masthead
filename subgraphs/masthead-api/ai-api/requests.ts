/**
 * Every call that costs money has a `request` id from the page, and is paid
 * once: the same id again, after a second click or a lost answer, gets the
 * first answer. A call that a restart has cut off is never sent again, because
 * nobody knows whether it was charged.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createHash, createHmac } from "node:crypto";
import { GraphQLError } from "graphql";
import { isAnswer } from "../errors.js";
import {
  answerGone,
  badRequestId,
  requestLost,
  requestReused,
} from "./problems.js";
import type { Runtime } from "./runtime.js";
import { openAnswer, sealAnswer } from "./secrets.js";
import type { ApiDB } from "./tables.js";

export type ActionName =
  | "ideas"
  | "draft"
  | "rewrite"
  | "teasers"
  | "check"
  | "imagePrompt"
  | "images"
  | "video";

const DAY = 86_400_000;
const REQUEST_ID = /^[\w-]{16,200}$/;

/** Whose request it is. */
export interface Owner {
  publicationId: string;
  actorId: string;
}

/** What is left of a day-old answer is its id, so that it isn't paid again. */
export async function expireAnswers(
  db: IRelationalDb<ApiDB>,
  now: Date,
): Promise<void> {
  await db
    .updateTable("requests")
    .set({
      state: "GONE",
      answer: null,
      error_code: null,
      error: null,
      error_more: null,
    })
    .where("state", "in", ["DONE", "FAILED"])
    .where("created_at", "<", new Date(now.getTime() - DAY).toISOString())
    .execute();
}

const keyOf = ({ publicationId, actorId }: Owner, id: string) =>
  [publicationId, actorId, id].join("\n");

/** How an id is stored. */
const hashOf = (id: string) => createHash("sha256").update(id).digest("hex");

const rowOf = (db: IRelationalDb<ApiDB>, owner: Owner, id: string) =>
  db
    .selectFrom("requests")
    .selectAll()
    .where("publication_id", "=", owner.publicationId)
    .where("actor_id", "=", owner.actorId)
    .where("request_id", "=", hashOf(id))
    .executeTakeFirst();

/** Records how a running request ended. */
function close(
  db: IRelationalDb<ApiDB>,
  { publicationId, actorId }: Owner,
  id: string,
  end: Partial<ApiDB["requests"]>,
) {
  return db
    .updateTable("requests")
    .set(end)
    .where("publication_id", "=", publicationId)
    .where("actor_id", "=", actorId)
    .where("request_id", "=", hashOf(id))
    .where("state", "=", "RUNNING")
    .execute();
}

/** The code and words of a failure, as they are kept and given again. */
function failureOf(error: unknown) {
  const code = isAnswer(error) ? error.extensions.code : undefined;
  if (typeof code !== "string") {
    return {
      error_code: "INTERNAL_SERVER_ERROR",
      error: "Something went wrong on the Switchboard. Try again in a moment.",
      error_more: null,
    };
  }
  const { extensions, message } = error as GraphQLError;
  const { code: _, ...more } = extensions;
  return {
    error_code: code,
    error: message,
    error_more: Object.keys(more).length > 0 ? JSON.stringify(more) : null,
  };
}

const again = ({ error, error_code, error_more }: ApiDB["requests"]) =>
  new GraphQLError(error ?? "", {
    extensions: {
      ...(JSON.parse(error_more ?? "{}") as object),
      code: error_code,
    },
  });

/**
 * Records how a request ended. A failure to do so is logged, and no more:
 * what was paid for is given to the person all the same.
 */
async function keep(
  { db, kit }: Runtime,
  owner: Owner,
  id: string,
  end: () => Partial<ApiDB["requests"]>,
) {
  try {
    await close(db, owner, id, end());
  } catch {
    // Without the database's words, which may quote what was to be stored.
    kit.log("An AI answer couldn't be kept");
  }
}

/** Runs a task once there is a place for it, or refuses it. */
export type Place = <T>(task: () => Promise<T>) => Promise<T>;

/**
 * Makes the call once for this id, and gives what it gave. `input` is all that
 * was asked for. A place is taken only for a call that still has to be made,
 * and a refusal of one stores nothing.
 */
export async function once<T>(
  runtime: Runtime,
  owner: Owner,
  id: string,
  action: ActionName,
  input: object,
  make: () => Promise<T>,
  place?: Place,
): Promise<T> {
  const { db, now, running } = runtime;
  if (!REQUEST_ID.test(id)) throw badRequestId();
  // Only the hash is kept: what was asked may hold a post.
  const hash = createHmac("sha256", id)
    .update(
      JSON.stringify([
        action,
        ...Object.entries(input)
          .filter(([, value]) => value !== null && value !== undefined)
          .sort(([a], [b]) => a.localeCompare(b)),
      ]),
    )
    .digest("hex");
  const key = keyOf(owner, id);
  const already = running.get(key);
  if (already) {
    if (already.hash !== hash) throw requestReused();
    return already.answer as Promise<T>;
  }

  async function claimAndMake(): Promise<T> {
    await expireAnswers(db, now());
    const claimed = await db
      .insertInto("requests")
      .values({
        publication_id: owner.publicationId,
        actor_id: owner.actorId,
        request_id: hashOf(id),
        action,
        input_hash: hash,
        state: "RUNNING",
        answer: null,
        error_code: null,
        error: null,
        error_more: null,
        created_at: now().toISOString(),
      })
      .onConflict((conflict) =>
        conflict
          .columns(["publication_id", "actor_id", "request_id"])
          .doNothing(),
      )
      .returning("request_id")
      .executeTakeFirst();
    if (!claimed) return before();
    let answer: T;
    try {
      answer = await make();
    } catch (error) {
      await keep(runtime, owner, id, () => ({
        state: "FAILED",
        ...failureOf(error),
      }));
      throw error;
    }
    await keep(runtime, owner, id, () => ({
      state: "DONE",
      answer: sealAnswer(answer, id, keyOf(owner, "")),
    }));
    return answer;
  }

  /** What came of the call that had this id first. */
  async function before(): Promise<T> {
    const row = await rowOf(db, owner, id);
    if (!row || row.input_hash !== hash) throw requestReused();
    if (row.state === "DONE" && row.answer !== null) {
      return openAnswer(row.answer, id, keyOf(owner, "")) as T;
    }
    if (row.state === "GONE") throw answerGone();
    if (row.state === "FAILED") throw again(row);
    const lost = requestLost();
    await close(db, owner, id, { state: "FAILED", ...failureOf(lost) });
    throw lost;
  }

  /** What was made before needs no place. */
  async function inItsPlace(take: Place): Promise<T> {
    await expireAnswers(db, now());
    return (await rowOf(db, owner, id)) ? before() : take(claimAndMake);
  }

  const answer = place ? inItsPlace(place) : claimAndMake();
  running.set(key, { hash, answer });
  try {
    return await answer;
  } finally {
    running.delete(key);
  }
}

export interface Kept {
  state: "RUNNING" | "DONE" | "FAILED" | "UNKNOWN";
  action: ActionName | null;
  code: string | null;
  error: string | null;
  answer: unknown;
}

const NOTHING = { action: null, code: null, error: null, answer: null };

/** What a request has come to so far, for the person who sent it. */
export async function keptAnswer(
  { db, now, running }: Runtime,
  owner: Owner,
  id: string,
): Promise<Kept> {
  await expireAnswers(db, now());
  const row = await rowOf(db, owner, id);
  if (!row) return { ...NOTHING, state: "UNKNOWN" };
  const found = { ...NOTHING, action: row.action as ActionName };
  const failed = (code: string | null, error: string | null): Kept => ({
    ...found,
    state: "FAILED",
    code,
    error,
  });
  if (row.state === "DONE" && row.answer !== null) {
    return {
      ...found,
      state: "DONE",
      answer: openAnswer(row.answer, id, keyOf(owner, "")),
    };
  }
  if (row.state === "FAILED") return failed(row.error_code, row.error);
  if (row.state === "GONE") {
    const { error_code, error } = failureOf(answerGone());
    return failed(error_code, error);
  }
  if (running.has(keyOf(owner, id))) return { ...found, state: "RUNNING" };
  const { error_code, error } = failureOf(requestLost());
  return failed(error_code, error);
}
