/** Which version of a post counts as approved, so that its words are black. */
import {
  approvalState,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import type { ApprovedVersion, PostDoc, PostState } from "./newsroom.js";

/** What an approval covers, and who wrote and approved it. */
export function versionOf(state: PostState): ApprovedVersion {
  const { title, slug, excerpt, body, tags, media, coverId } = state;
  const { destinations, contentRevision, contributors, reviews } = state;
  const text = { title, slug, excerpt, body, tags, media, coverId };
  return { ...text, destinations, contentRevision, contributors, reviews };
}

/**
 * The version that was approved last, or null if there is none that counts.
 *
 * It counts only under the rules as they are today: if they ask for more now,
 * or one of its reviewers may no longer review, then nobody has approved it, as
 * far as the publication is concerned. Once publishing has started, the rules
 * of that moment have decided, and what is out doesn't become blue again.
 */
export function blackVersion(
  { state, approved }: Pick<PostDoc, "state" | "approved">,
  rules: ReviewRules,
): ApprovedVersion | null {
  if (approved === null) return null;
  const isOnItsWay = state.publishingStartedAt != null;
  return isOnItsWay || approvalState(approved, rules).approved
    ? approved
    : null;
}
