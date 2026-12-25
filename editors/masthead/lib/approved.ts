/** Which version of a post counts as approved, so that its words are black. */
import {
  approvalState,
  reviewsOfText,
  standingApprovals,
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
 * Who asked for changes since the version was approved, and so took back what
 * they had approved before. Not whoever has approved the text of this moment
 * after that: it includes the approved words that are still there.
 */
function whoTookItBack(state: PostState, approved: ApprovedVersion): string[] {
  const then = new Set(approved.reviews.map(({ id }) => id));
  const now = standingApprovals(reviewsOfText(state)).map(
    ({ reviewer }) => reviewer.id,
  );
  return state.reviews
    .filter(({ id, verdict }) => !then.has(id) && verdict === "REQUEST_CHANGES")
    .map(({ reviewer }) => reviewer.id)
    .filter((id) => !now.includes(id));
}

/** The version as if these people had never approved it. */
const without = (
  version: ApprovedVersion,
  ids: readonly string[],
): ApprovedVersion => ({
  ...version,
  reviews: version.reviews.filter(({ reviewer }) => !ids.includes(reviewer.id)),
  contributors: version.contributors.map(({ id, approvedBy }) => ({
    id,
    approvedBy: approvedBy.filter((approver) => !ids.includes(approver)),
  })),
});

/**
 * The version that was approved last, or null if there is none that counts.
 *
 * It counts only under the rules as they are today, and only with the
 * approvals that nobody took back: if they ask for more now, or one of its
 * reviewers may no longer review or has asked for changes since, then nobody
 * has approved it, as far as the publication is concerned. Once publishing has
 * started, the rules of that moment have decided, and what is out doesn't
 * become blue again.
 */
export function blackVersion(
  { state, approved }: Pick<PostDoc, "state" | "approved">,
  rules: ReviewRules,
): ApprovedVersion | null {
  if (approved === null) return null;
  if (state.publishingStartedAt != null) return approved;
  const left = without(approved, whoTookItBack(state, approved));
  return approvalState(left, rules).approved ? approved : null;
}
