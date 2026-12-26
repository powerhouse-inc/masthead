/**
 * What takes long to work out about a post, remembered for as long as its state
 * is the same object. A state in a snapshot never changes, so it stays true.
 * Only for these: the reducers change theirs while they work.
 */
import {
  approvalState as approvalStateOf,
  reviewsOfText as reviewsOf,
  type ApprovalState,
  type ReviewRules,
} from "../../../document-models/post/approval.js";
import { fingerprint } from "../../../document-models/post/fingerprint.js";
import type { PostState } from "./newsroom.js";

function remembered<T>(find: (state: PostState) => T) {
  const known = new WeakMap<PostState, T>();
  return (state: PostState): T => {
    const before = known.get(state);
    if (before !== undefined) return before;
    const found = find(state);
    known.set(state, found);
    return found;
  };
}

export const fingerprintOf = remembered(fingerprint);

/** The reviews that are about the post exactly as it is now. */
export const reviewsOfText = remembered((state): PostState["reviews"] =>
  reviewsOf(state),
);

const byRules = remembered(() => new WeakMap<ReviewRules, ApprovalState>());

export function approvalState(
  state: PostState,
  rules: ReviewRules,
): ApprovalState {
  const known = byRules(state);
  const found = known.get(rules) ?? approvalStateOf(state, rules);
  known.set(rules, found);
  return found;
}
