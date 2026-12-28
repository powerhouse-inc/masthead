/**
 * Whether what the AI made of a text can still take its place. Between the
 * question and the answer somebody may have written on, and none of that is
 * ever thrown away for a suggestion.
 */
import type { Field } from "../../../lib/words.js";
import { mergeField } from "../fields.js";

export type Fit =
  /** Nothing has changed since the question. */
  | "same"
  /** Something has, and it stays beside the suggestion. */
  | "beside"
  /** The same words have changed. */
  | "changed"
  /** The page was loaded anew since, and nobody knows what it was made from. */
  | "unknown"
  /** It stands there already. */
  | "there";

/** `was` is what the text was when somebody asked, or null if nobody knows. */
export function fitOf(
  field: Field,
  was: string | null,
  next: string,
  now: string,
): Fit {
  if (now === next) return "there";
  if (was === null) return now.trim() === "" ? "same" : "changed";
  if (now === was) return "same";
  // Whoever has deleted a text wants none of it, or a new one: both fit.
  if (now.trim() === "" && was.trim() === "") return "same";
  const { clashes } = mergeField(field, was, next, now);
  return clashes.length === 0 ? "beside" : "changed";
}

/** The whole text with the suggestion in the place of what was marked. */
export const withPart = (
  text: string,
  from: number,
  part: string | null,
  next: string,
): string =>
  part === null
    ? next
    : text.slice(0, from) + next + text.slice(from + part.length);

/** Where a quote stands now: where it stood, or the only other place. */
export function findQuote(
  text: string,
  quote: string,
): [from: number, to: number] | null {
  const from = text.indexOf(quote);
  return from < 0 || quote === "" ? null : [from, from + quote.length];
}
