/** Which version of a post counts as approved, so that its words are black. */
import {
  approvalState,
  standingApprovals,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { reviewsOfText } from "./of-state.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import type { ApprovedVersion, PostDoc, PostState } from "./newsroom.js";

/** What an approval covers, and who wrote and approved it. */
export function versionOf(state: PostState): ApprovedVersion {
  const { title, slug, excerpt, body, tags, media, coverId } = state;
  const { destinations, contentRevision, contributors, reviews } = state;
  const text = { title, slug, excerpt, body, tags, media, coverId };
  return { ...text, destinations, contentRevision, contributors, reviews };
}

const reviewersOf = (reviews: readonly { reviewer: { id: string } }[]) =>
  reviews.map(({ reviewer }) => reviewer.id);

/**
 * The version with the approvals that its words have now. Whoever has asked for
 * changes since then took theirs back. Whoever has approved the text of this
 * moment approved with it all that is still there of the version.
 */
function asOfNow(state: PostState, version: ApprovedVersion): ApprovedVersion {
  const then = new Set(version.reviews.map(({ id }) => id));
  const later = state.reviews.filter(({ id }) => !then.has(id));
  const tookBack = reviewersOf(
    later.filter(({ verdict }) => verdict === "REQUEST_CHANGES"),
  );
  const contentHash = fingerprint(version);
  const { contentRevision } = version;
  return {
    ...version,
    reviews: [
      ...version.reviews.filter(
        ({ reviewer }) => !tookBack.includes(reviewer.id),
      ),
      ...standingApprovals(reviewsOfText(state)).map((review) => ({
        ...review,
        contentHash,
        contentRevision,
      })),
    ],
    contributors: version.contributors.map(({ id, approvedBy }) => ({
      id,
      approvedBy: approvedBy.filter((other) => !tookBack.includes(other)),
    })),
  };
}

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
  return approvalState(asOfNow(state, approved), rules).missing === 0
    ? approved
    : null;
}
