/** What a draft is made of, and what a screen sees of it. */
import type { PostDoc, Ready, Refusal } from "../../lib/newsroom.js";
import type { Field, Words } from "../../lib/words.js";
import type { Merged } from "./merge.js";
import type { News } from "./news.js";

/** Words that have no place in the post any more. */
export interface Leftover {
  field: Field;
  text: string;
  /**
   * The place or file is `gone`, the post is `locked` because it goes out, or
   * the words are of an `older` session and touch what was typed since.
   */
  why: "gone" | "locked" | "older";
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

export interface Shift {
  from: string;
  /** Where a place in that text is now. */
  moved: (offset: number) => number;
}

export interface DraftView {
  /** The post as the server has it. What is typed since is in `words`. */
  post: PostDoc;
  words: Words;
  saving: Saving;
  /** By field, both versions of what nobody but a person can decide. */
  clashes: ReadonlyMap<Field, Merged>;
  refused: ReadonlyMap<Field, Refusal>;
  /** What others have changed, until one has read it. */
  news: readonly News[];
  leftovers: readonly Leftover[];
  /** For the cursor, where a text changed without being typed in. */
  shifts: ReadonlyMap<Field, Shift>;
}

export interface DraftOptions {
  postId: string;
  /** What there is at this moment, or null once one is signed out. */
  ready: () => Ready | null;
  /** Keeps it on the device, or deletes it. */
  keep: (kept: Kept | null) => void;
}
