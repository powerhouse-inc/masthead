/** Checks on values that more than one operation takes. */
import { checkedSlug as checkedSlugUpTo } from "../../../shared/checks.js";
import { BlankName } from "../errors.js";

/** The name as it is stored: trimmed, and not blank. */
export function checkedName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") throw new BlankName("A name can't be blank.");
  return trimmed;
}

/** The publication's slug, up to 60 characters. */
export const checkedSlug = (slug: string) => checkedSlugUpTo(slug, 60);
