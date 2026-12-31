/**
 * Whose words a post holds, from its history. That takes every change that was
 * ever made, so it goes on from where it was the last time, if it can.
 */
import type { GlobalStateOf, Operation } from "document-model";
import { Post } from "../../../document-models/post/index.js";
import {
  authorsAfter,
  fits,
  NOBODY,
  writersAfter,
  type Writers,
} from "../../../lib/authors.js";
import { wordsOf } from "../../../lib/words.js";
import { logFailure } from "../errors.js";
import { standingRows } from "../permissions/audit.js";
import { withOwnId } from "../permissions/own-id.js";
import { switchboard } from "../permissions/switchboard.js";
import type { PostDocument } from "../post-access.js";

type State = GlobalStateOf<typeof Post>;

/** A post as it was, and whose words it held then. */
export interface Known extends Writers {
  revision: number;
  state: State;
}

/** Whose words they are, and whether the history leads to this very text. */
export interface Found extends Writers {
  isSure: boolean;
}

/** Others get their turn after so long, also while a long history is read. */
const TURN_MS = 10;

const pause = () =>
  new Promise<void>((go) => {
    setImmediate(go);
  });

/** The rows of a scope from an index on, the oldest first. */
async function rowsOf(
  postId: string,
  scope: string,
  from: number,
): Promise<Operation[]> {
  const { read } = switchboard().client;
  const found: Operation[] = [];
  let cursor: string | undefined = String(from);
  while (cursor !== undefined) {
    const paging = { cursor, limit: 200 };
    const page: Awaited<ReturnType<typeof read.getOperations>> =
      // Somebody can have taken the post's id as a slug.
      await withOwnId(
        () =>
          read.getOperations(postId, { scopes: [scope] }, undefined, paging),
        "readable",
      );
    found.push(...page.results);
    cursor = page.nextCursor;
  }
  return found;
}

/** The post as it was created. */
async function firstOf(postId: string): Promise<State | undefined> {
  for (const { action } of await rowsOf(postId, "document", 0)) {
    const { initialState } = Object(action.input) as {
      initialState?: { global?: State };
    };
    if (initialState?.global) return initialState.global;
  }
  return undefined;
}

/** Whose words they are at first: all of whoever has created the post. */
const atFirst = (first: State): Writers =>
  writersAfter(NOBODY, Post.utils.createDocument().state.global, first, {
    input: { by: first.author },
  });

/**
 * Plays the rows, and says whose words the post holds after them. If one can't
 * be played, it ends there: one post mustn't keep a whole publication away.
 */
async function played(
  start: State,
  writers: Writers,
  rows: readonly Operation[],
): Promise<Known> {
  let state = start;
  let since = performance.now();
  for (const { action } of rows) {
    try {
      const document = Post.utils.createDocument({ global: state });
      const next = Post.reducer(document, action).state.global;
      writers = writersAfter(writers, state, next, action);
      state = next;
    } catch (error) {
      logFailure("Whose words a post holds isn't known any more", error);
      break;
    }
    if (performance.now() - since > TURN_MS) {
      await pause();
      since = performance.now();
    }
  }
  return { ...writers, state, revision: 0 };
}

const areSame = (one: State, other: State) => {
  const [mine, theirs] = [wordsOf(one), wordsOf(other)];
  const fields = Object.keys({ ...mine, ...theirs }) as (keyof typeof mine)[];
  return fields.every((field) => mine[field] === theirs[field]);
};

/**
 * Whose words the post holds. If the history doesn't lead to this very text,
 * nobody can tell of what is different, and it stays unnamed. That can be over
 * at the next reading: for a moment the reactor gives the new revision with the
 * old text. So nothing goes on from what wasn't sure.
 */
export async function writersOf(
  { header, state: { global: now } }: PostDocument,
  known?: Known & { isSure: boolean },
): Promise<Found> {
  const { id } = header;
  const { global: revision = 0 } = header.revision;
  const until = (rows: Operation[]) =>
    rows.filter(({ index }) => index < revision);
  const standing = (rows: Operation[]) =>
    standingRows(rows).filter(
      ({ error, deniedReason }) => !error && !deniedReason,
    );

  if (known?.isSure && known.revision <= revision) {
    if (known.revision === revision && fits(known.authors, wordsOf(now))) {
      return known;
    }
    const rows = until(await rowsOf(id, "global", known.revision));
    // Something was put in before what is known already.
    const goesBack = rows.some(
      ({ index, skip }) => index - skip < known.revision,
    );
    if (!goesBack) {
      const end = await played(known.state, known, standing(rows));
      if (areSame(end.state, now)) return { ...end, isSure: true };
    }
  }
  const first = await firstOf(id);
  if (first) {
    const rows = until(await rowsOf(id, "global", 0));
    const end = await played(first, atFirst(first), standing(rows));
    if (areSame(end.state, now)) return { ...end, isSure: true };
    return {
      isSure: false,
      authors: authorsAfter(
        end.authors,
        wordsOf(end.state),
        wordsOf(now),
        null,
      ),
      changedBy: end.changedBy,
    };
  }
  return known
    ? {
        isSure: false,
        authors: authorsAfter(
          known.authors,
          wordsOf(known.state),
          wordsOf(now),
          null,
        ),
        changedBy: known.changedBy,
      }
    : { ...NOBODY, isSure: false };
}
