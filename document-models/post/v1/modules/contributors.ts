/**
 * Whose words the post holds, and who else has approved them. `approval.ts`
 * decides from this whether the post is approved.
 */
import { currentReviews, standingApprovals } from "../../approval.js";
import { isBlank, type State } from "./checks.js";

type Contributors = State["contributors"];
type Reviews = Parameters<typeof standingApprovals>[0];

/** Notes, for each contributor, which others have approved the text. */
export function withApprovals(
  contributors: Contributors,
  reviews: Reviews,
): Contributors {
  const approvers = standingApprovals(reviews).map(
    ({ reviewer }) => reviewer.id,
  );
  return contributors.map(({ id, approvedBy }) => ({
    id,
    approvedBy: [...new Set([...approvedBy, ...approvers])].filter(
      (approver) => approver !== id,
    ),
  }));
}

/** Whoever changes something needs approval for all of their words again. */
export function withChangeBy(
  contributors: Contributors,
  id: string,
): Contributors {
  const changed = { id, approvedBy: [] };
  return contributors.some((contributor) => contributor.id === id)
    ? contributors.map((other) => (other.id === id ? changed : other))
    : [...contributors, changed];
}

/** Somebody who requests changes takes back what they approved before. */
export function withoutApprovalsBy(
  contributors: Contributors,
  reviewer: string,
): Contributors {
  return contributors.map(({ id, approvedBy }) => ({
    id,
    approvedBy: approvedBy.filter((approver) => approver !== reviewer),
  }));
}

/** Combines two texts of one post: only who approved both counts. */
export function inBoth(
  contributors: Contributors,
  others: Contributors,
): Contributors {
  const kept = contributors.map(({ id, approvedBy }) => {
    const other = others.find((candidate) => candidate.id === id);
    return {
      id,
      approvedBy: approvedBy.filter(
        (approver) =>
          other === undefined || other.approvedBy.includes(approver),
      ),
    };
  });
  const added = others.filter(
    ({ id }) => !contributors.some((contributor) => contributor.id === id),
  );
  return [...kept, ...added];
}

/** Whether the body or a destination has any text. */
export const hasText = (state: State) =>
  !isBlank(state.body) ||
  state.destinations.some((destination) => !isBlank(destination.text));

/**
 * Call this after every change to something that gets published. It raises the
 * revision, so approvals of the old text stop counting for the new one.
 */
export function recordChange(state: State, by: { id: string }, at: string) {
  state.contributors = withChangeBy(
    withApprovals(state.contributors, currentReviews(state)),
    by.id,
  );
  state.contentRevision += 1;
  state.updatedAt = at;
  if (state.status === "APPROVED") state.status = "IN_REVIEW";
  if (state.status === "IDEA" && hasText(state)) state.status = "DRAFT";
}
