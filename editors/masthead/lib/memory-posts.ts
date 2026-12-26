/** Posts in memory, changed by the real reducer and nothing else. */
import { generateId, type Action, type DocumentOf } from "document-model";
import type { ReviewRules } from "../../../document-models/post/approval.js";
import {
  destinationFingerprint,
  fingerprint,
} from "../../../document-models/post/fingerprint.js";
import { Post } from "../../../document-models/post/index.js";
import type { Publication } from "../../../document-models/publication/index.js";
import {
  tooLongIn,
  tooMuchAfter,
  WHAT_TO_DO,
  type Limit,
} from "../../../lib/limits.js";
import { versionOf } from "./approved.js";
import { authorsAfter } from "./authors.js";
import type { PostDoc, PostState } from "./newsroom.js";
import { wordsOf } from "./words.js";

export type PostDocument = DocumentOf<typeof Post>;
export type PublicationDocument = DocumentOf<typeof Publication>;

export type StoredPost = Pick<PostDoc, "approved" | "authors" | "changedBy"> & {
  document: PostDocument;
};

/** A rule of the document's says no. `message` is the declared error's name. */
export class Refused extends Error {}

type Reducer<D> = (document: D, action: Action) => D;
interface Logged {
  operations: { global: { error?: string; errorName?: string }[] };
}

/** It is more than a post or a publication can hold, as the API has it. */
export class TooMuch extends Error {
  constructor(what: Limit) {
    super(WHAT_TO_DO[what]);
  }
}

/** Applies an action, or throws what the reducer has against it. */
export function applied<D>(reducer: Reducer<D>, document: D, action: Action) {
  const what = tooLongIn(action.type, action);
  if (what) throw new TooMuch(what);
  const next = reducer(document, action);
  const { error, errorName } = (next as Logged).operations.global.at(-1) ?? {};
  if (error) throw new Refused(errorName ?? error);
  return next;
}

/** The version that is approved after the change, for the colors of the words. */
function approvedAfter({ approved }: StoredPost, state: PostState) {
  if (state.status === "APPROVED") return versionOf(state);
  if (approved === null || state.status !== "PUBLISHING") return approved;
  // A place that was changed after publishing started is approved by itself.
  const destinations = approved.destinations.map((place) => {
    const now = state.destinations.find(
      ({ channelId }) => channelId === place.channelId,
    );
    const delivery = state.deliveries.find(
      ({ channelId }) => channelId === place.channelId,
    );
    return now && delivery?.approved ? now : place;
  });
  return { ...approved, destinations };
}

export type PostStep = Action | ((state: PostState) => Action);

/** Whose words they are after the change, and who made it. */
function writersAfter(stored: StoredPost, now: PostState, { input }: Action) {
  const { authors, changedBy } = stored;
  const before = stored.document.state.global;
  const { by } = input as { by?: { id: string } };
  if (!by) return { authors, changedBy };
  const isChange =
    now.contentRevision !== before.contentRevision ||
    now.brief !== before.brief ||
    now.destinations !== before.destinations;
  return {
    authors: isChange
      ? authorsAfter(authors, wordsOf(before), wordsOf(now), by.id)
      : authors,
    changedBy: isChange ? by.id : changedBy,
  };
}

export function played(stored: StoredPost, ...steps: PostStep[]): StoredPost {
  return steps.reduce((current, step) => {
    const action =
      typeof step === "function" ? step(current.document.state.global) : step;
    const document = applied(Post.reducer, current.document, action);
    const now = document.state.global;
    const what = tooMuchAfter(current.document.state.global, now);
    if (what) throw new TooMuch(what);
    const approved = approvedAfter(current, now);
    return { document, approved, ...writersAfter(current, now, action) };
  }, stored);
}

export function emptyPost(id?: string): StoredPost {
  const document = Post.utils.createDocument();
  if (id !== undefined) document.header.id = id;
  return { document, approved: null, authors: {}, changedBy: null };
}

const docs = new WeakMap<StoredPost, PostDoc>();

/** The post for the app: the same object as long as nothing changes in it. */
export function asDoc(stored: StoredPost): PostDoc {
  const { document, approved, authors, changedBy } = stored;
  const doc = docs.get(stored) ?? {
    id: document.header.id,
    revision: document.header.revision.global,
    state: document.state.global,
    approved,
    authors,
    changedBy,
    outside: [],
  };
  docs.set(stored, doc);
  return doc;
}

export interface VerdictOn {
  by: { id: string };
  at: string;
  rules: ReviewRules;
  /** The text that was read, if it isn't the one that is there now. */
  read?: PostState;
  /** Asks for changes instead of approving. */
  comment?: string;
}

/** A verdict on the post, or on one of its places. */
export function verdict(on: VerdictOn, channelId?: string) {
  const { read, comment, rules, by, at } = on;
  const said = {
    ...(comment === undefined
      ? { verdict: "APPROVE" as const }
      : { verdict: "REQUEST_CHANGES" as const, comment }),
    rules: { ...rules, reviewers: [...rules.reviewers] },
    by,
    at,
  };
  return (state: PostState): Action =>
    channelId === undefined
      ? Post.actions.review({
          id: generateId(),
          contentHash: fingerprint(read ?? state),
          ...said,
        })
      : Post.actions.reviewDestination({
          channelId,
          contentHash: destinationFingerprint(read ?? state, channelId),
          ...said,
        });
}
