/**
 * Puts a suggestion into the post, as an ordinary edit of whoever presses it.
 * It is about the text of that moment: what has come in since it was drawn is
 * looked at once more.
 */
import type { Field, Words } from "../../../lib/words.js";
import { useToaster } from "../../../ui/index.js";
import { useAskFirst } from "../AskFirst.js";
import type { Draft } from "../draft.js";
import { fitOf } from "./fit.js";

export interface Change {
  field: Field;
  next: string;
  /** The text when somebody asked, or null if nobody knows. */
  was: string | null;
}

/** What the headline calls when it changes, so that the address goes along. */
export type Follow = (typed: string, before: string) => void;

/** Which of them can take their place now. */
export const fitting = (changes: readonly Change[], words: Words) =>
  changes.filter(({ field, next, was }) => {
    const fit = fitOf(field, was, next, words[field] ?? "");
    return fit === "same" || fit === "beside";
  });

/** All of them, or none if one doesn't fit. Ends in the way back, or null. */
export function applyTo(
  draft: Pick<Draft, "view" | "replace">,
  changes: readonly Change[],
  follow: Follow,
): (() => void) | null {
  const { words } = draft.view();
  if (fitting(changes, words).length < changes.length) return null;
  const backs = changes.map(({ field, next, was }) => {
    const now = words[field] ?? "";
    const back = draft.replace(field, next, was ?? now);
    if (field !== "title") return back;
    const slug = draft.view().words.slug ?? "";
    follow(draft.view().words.title ?? "", now);
    const made = draft.view().words.slug ?? "";
    if (made === slug) return back;
    return () => {
      back();
      // Only if nobody has typed another one since.
      if (draft.view().words.slug === made) draft.replace("slug", slug, made);
    };
  });
  return () => {
    for (const back of backs.toReversed()) back();
  };
}

export function useApply(draft: Draft, follow: Follow) {
  const ask = useAskFirst();
  const { say } = useToaster();
  /** `settle` marks it as taken, and ends in the way back of that. */
  return (changes: readonly Change[], done: string, settle: () => () => void) =>
    ask(() => {
      const back = applyTo(draft, changes, follow);
      if (!back) {
        const text = "The text has just changed. Look at it again.";
        return say({ text, isRefusal: true });
      }
      const unsettle = settle();
      const undo = () => {
        back();
        unsettle();
      };
      say({ text: done, undo });
    });
}
