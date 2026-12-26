/** What a draft is made of, and what a screen sees of it. */
import type {
  Answering,
  PostDoc,
  PostState,
  Ready,
  Refusal,
  SeenWithPlaces,
} from "../../lib/newsroom.js";
import type { Field, Words } from "../../lib/words.js";
import type { Merged } from "./merge.js";
import type { News } from "./news.js";
import type { Back } from "./texts.js";

/** Words that have no place in the post any more. */
export interface Leftover {
  field: Field;
  text: string;
  /**
   * The place or file is `gone`, the post is `locked` because it goes out, the
   * words are of an `older` session and touch what was typed since, they are too
   * `close` to what has just come in, or an Undo has brought them back and they
   * no longer fit.
   */
  why: "gone" | "locked" | "older" | "close" | "undone";
}

/** What the device keeps until the server has it. */
export interface Kept {
  at: number;
  /** For finding it again. */
  title: string;
  /** The unsaved texts, and what each of them was made from. */
  mine: Words;
  base: Words;
  /** On their way. Whether they arrived isn't known. */
  sent: Words;
  leftovers: readonly Leftover[];
}

export type Saving =
  | { is: "saved" | "waiting" | "saving" }
  /** The post is approved, and a change would take that back. */
  | { is: "held" }
  /** Somebody else has changed the same words. */
  | { is: "clash" }
  | { is: "unsaved"; why: Refusal };

/** It won't be saved unless somebody does something, or the net comes back. */
export const isStuck = ({ is }: Saving): boolean =>
  is === "held" || is === "clash" || is === "unsaved";

/** Which approval a post has, by its time, or null. */
export const approvalOf = ({ status, approvedAt }: PostState) =>
  status === "APPROVED" ? (approvedAt ?? null) : null;

export interface DraftView {
  /** The post as the server has it. What is typed since is in `words`. */
  post: PostDoc;
  words: Words;
  saving: Saving;
  /** Whether this device has all that the server doesn't have. */
  isKept: boolean;
  /** By field, both versions of what nobody but a person can decide. */
  clashes: ReadonlyMap<Field, Merged>;
  refused: ReadonlyMap<Field, Refusal>;
  /** What others have changed, until one has read it. */
  news: readonly News[];
  /** How often it has changed other than by typing since the draft is open. */
  foreign: number;
  leftovers: readonly Leftover[];
}

export interface ChangeOptions {
  /** The text that goes with the change, such as that of a place. */
  takesAway?: Field;
  /** What it was on the screen, if that isn't what was drawn last. */
  seen?: string;
  /** The approval that the person knew of, if it was some time ago. */
  approval?: string | null;
}

/** What an Undo needs of the draft that is open by then. */
interface Again {
  restore: (back: Back) => void;
  change: <T>(
    task: (on: SeenWithPlaces, post: PostDoc) => Answering<T>,
    options: ChangeOptions,
  ) => Answering<T>;
}

export interface DraftOptions {
  postId: string;
  /** What there is at this moment, or null once one is signed out. */
  ready: () => Ready | null;
  /** Keeps it on the device, or deletes it. False if the device can't. */
  keep: (kept: Kept | null) => boolean;
  /**
   * The draft that is open for the post once this one is closed, for an Undo
   * that somebody presses then. Null if there can't be one.
   */
  again?: () => Again | null;
}
