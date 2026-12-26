/**
 * When a post counts as approved. The reducers, the API and the browser app
 * all use this file, so it imports nothing that needs a server or React.
 *
 * The reactor places an action by the date its sender wrote on it, so an edit
 * can be slipped in before an approval that was already given. That is why an
 * approval names its text by a hash, and counts for nothing else.
 *
 * That isn't all a wrong date can do. It can still change who counts as the
 * writer of a text, so that somebody approves their own words, and it can undo
 * a request for changes. Nothing here can tell. So the API has to check the
 * post's history before it publishes.
 */
import {
  destinationFingerprint,
  fingerprint,
  type Publishable,
} from "./fingerprint.js";
import { isAfter } from "./times.js";

/** The publication's review rules, and who may review right now. */
export interface ReviewRules {
  requiredApprovals: number;
  allowSelfApproval: boolean;
  /** The ids of everyone who may review right now. */
  reviewers: readonly string[];
}

export interface ApprovalState {
  /** Nothing is missing, and nobody asks for changes. */
  approved: boolean;
  /** How many approvals count for the text as it is now. */
  count: number;
  /** The largest number of approvals that any contributor still lacks. */
  missing: number;
  /**
   * The ids of the contributors whose approval would be refused. Empty once
   * nothing is missing.
   */
  blocked: string[];
  /**
   * The ids of the reviewers who asked for changes to the text as it is now.
   * It isn't approved until they approve it themselves, or it is changed.
   */
  changesRequestedBy: string[];
}

interface Contributor {
  id: string;
  /** The others who approved their words since they last changed something. */
  approvedBy: readonly string[];
}

interface Review {
  reviewer: { id: string };
  verdict: "APPROVE" | "REQUEST_CHANGES";
  /** The hash of the text it is about. */
  contentHash: string;
  at: string;
}

/** A post or a destination, with the reviews of its text as it is now. */
interface Reviewed<R extends Review> {
  contributors: readonly Contributor[];
  reviews: readonly R[];
}

interface ReviewedPost<R extends Review> extends Reviewed<R>, Publishable {
  contentRevision: number;
}

/**
 * The reviews of the post's current revision, for the notes on who approved
 * whose words. What decides also compares the text: see `reviewsOfText`.
 */
export function currentReviews<R extends Review & { contentRevision: number }>({
  contentRevision,
  reviews,
}: Pick<ReviewedPost<R>, "contentRevision" | "reviews">): R[] {
  return reviews.filter((review) => review.contentRevision === contentRevision);
}

/** Those of `reviews` that are about exactly this text. */
const about = <R extends Review>(reviews: readonly R[], contentHash: string) =>
  reviews.filter((review) => review.contentHash === contentHash);

/** The reviews that are about the post exactly as it is now. */
export const reviewsOfText = <R extends Review & { contentRevision: number }>(
  post: ReviewedPost<R>,
): R[] => about(currentReviews(post), fingerprint(post));

/** Each reviewer's latest verdict, in the order given. */
function latestVerdicts<R extends Review>(reviews: readonly R[]): R[] {
  return reviews.filter(
    ({ reviewer }, index) =>
      !reviews
        .slice(index + 1)
        .some((later) => later.reviewer.id === reviewer.id),
  );
}

/** Each reviewer's latest verdict if it is an approval, in the order given. */
export const standingApprovals = <R extends Review>(reviews: readonly R[]) =>
  latestVerdicts(reviews).filter(({ verdict }) => verdict === "APPROVE");

/** Each reviewer's latest verdict if it asks for changes. */
export const openRequests = <R extends Review>(reviews: readonly R[]) =>
  latestVerdicts(reviews).filter(
    ({ verdict }) => verdict === "REQUEST_CHANGES",
  );

/** Those of `reviews` by people who may review right now. */
const byReviewers = <R extends Review>(
  reviews: readonly R[],
  rules: ReviewRules,
) => reviews.filter(({ reviewer }) => rules.reviewers.includes(reviewer.id));

/** The approvals of `reviews` that count under the rules. */
const countingApprovals = <R extends Review>(
  reviews: readonly R[],
  rules: ReviewRules,
) => byReviewers(standingApprovals(reviews), rules);

/** How many more people have to approve this contributor's words. */
function lacking(
  contributor: Contributor,
  approvers: readonly string[],
  rules: ReviewRules,
  without?: string,
): number {
  const others = new Set([...contributor.approvedBy, ...approvers]);
  others.delete(contributor.id);
  if (without !== undefined) others.delete(without);
  const count = [...others].filter((id) => rules.reviewers.includes(id)).length;
  return Math.max(0, rules.requiredApprovals - count);
}

function approvalOf<R extends Review>(
  { contributors, reviews }: Reviewed<R>,
  rules: ReviewRules,
): ApprovalState {
  const approvers = countingApprovals(reviews, rules).map(
    ({ reviewer }) => reviewer.id,
  );
  const count = approvers.length;

  // Nobody is a contributor before the post is set up.
  const missing =
    rules.allowSelfApproval || contributors.length === 0
      ? Math.max(0, rules.requiredApprovals - count)
      : Math.max(
          ...contributors.map((contributor) =>
            lacking(contributor, approvers, rules),
          ),
        );
  // Their own earlier approval is left out, so that someone whose approval
  // is needed can give it again after a post was withdrawn.
  const mayApprove = (id: string) =>
    rules.reviewers.includes(id) &&
    (rules.allowSelfApproval ||
      contributors.some(
        (other) => other.id !== id && lacking(other, approvers, rules, id) > 0,
      ));
  // Once all words are covered, anybody who may review can confirm it. The
  // rules may have got looser since the last approval.
  const blocked =
    missing === 0
      ? []
      : contributors.map(({ id }) => id).filter((id) => !mayApprove(id));
  const changesRequestedBy = byReviewers(openRequests(reviews), rules).map(
    ({ reviewer }) => reviewer.id,
  );
  const approved = missing === 0 && changesRequestedBy.length === 0;
  return { approved, count, missing, blocked, changesRequestedBy };
}

/**
 * Whether the post's text, as it is now, is approved under the rules.
 *
 * Unless the publication allows self-approval, enough others must have
 * approved the words of everyone who changed the post. So two people who both
 * wrote can approve each other's words, and nobody approves their own.
 *
 * Whoever asked for changes has to approve it themselves, unless the text was
 * changed since or they may no longer review.
 */
export function approvalState<R extends Review & { contentRevision: number }>(
  post: ReviewedPost<R>,
  rules: ReviewRules,
): ApprovalState {
  return approvalOf(
    { contributors: post.contributors, reviews: reviewsOfText(post) },
    rules,
  );
}

/** The reviews that are about what a place would get exactly as it is now. */
export const reviewsOfDestination = <R extends Review>(
  post: Publishable,
  {
    channelId,
    reviews,
  }: Pick<Reviewed<R>, "reviews"> & {
    channelId: string;
  },
): R[] => about(reviews, destinationFingerprint(post, channelId));

/** The same, for a destination that was changed after publishing started. */
export function destinationApprovalState<R extends Review>(
  post: Publishable,
  destination: Reviewed<R> & { channelId: string },
  rules: ReviewRules,
): ApprovalState {
  const { contributors } = destination;
  const reviews = reviewsOfDestination(post, destination);
  return approvalOf({ contributors, reviews }, rules);
}

/**
 * When the post had the approvals it needs, or null if it isn't approved under
 * the rules. It can become `APPROVED` later than that, for example once
 * somebody takes back a request for changes.
 */
export function countCompletedAt<
  R extends Review & { contentRevision: number },
>(post: ReviewedPost<R>, rules: ReviewRules): string | null {
  if (approvalState(post, rules).changesRequestedBy.length > 0) return null;
  const { contributors } = post;
  const approvals = countingApprovals(reviewsOfText(post), rules);
  const completing = approvals.find(
    (_, index) =>
      approvalOf(
        { contributors, reviews: approvals.slice(0, index + 1) },
        rules,
      ).approved,
  );
  return completing?.at ?? null;
}

/**
 * When the post was approved, if that was after its slot. Then it doesn't go
 * out at that slot any more. Null if it was in time, or isn't approved.
 *
 * It can become `APPROVED` later than its count was completed, for example once
 * somebody takes back a request for changes, so both have to be in time.
 */
export function approvedTooLateAt<
  R extends Review & { contentRevision: number },
>(
  post: ReviewedPost<R> & { approvedAt?: string | null },
  rules: ReviewRules,
  slotAt: string,
): string | null {
  const completedAt = countCompletedAt(post, rules);
  if (post.approvedAt == null || completedAt === null) return null;
  const late = [post.approvedAt, completedAt].find((time) =>
    isAfter(time, slotAt),
  );
  return late ?? null;
}
