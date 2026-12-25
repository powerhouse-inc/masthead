/** Checks on values that more than one operation takes. */
import { BlankName, InvalidSlug } from "../errors.js";

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The name as it is stored: trimmed, and not blank. */
export function checkedName(name: string): string {
  const trimmed = name.trim();
  if (trimmed === "") throw new BlankName("A name can't be blank.");
  return trimmed;
}

/** A slug is part of public URLs. */
export function checkedSlug(slug: string): string {
  if (slug.length > 60 || !SLUG.test(slug)) {
    throw new InvalidSlug(
      "A slug is up to 60 lowercase letters and digits, joined by single hyphens.",
    );
  }
  return slug;
}
