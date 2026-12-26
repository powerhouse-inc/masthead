/** Submitting a post, and the verdicts on it. */
import type { InputOf } from "document-model";
import { ph } from "document-model";
import { assertRequiredApprovals } from "../../../shared/checks.js";
import { approvalState, type ApprovalState } from "../../approval.js";
import { fingerprint } from "../../fingerprint.js";
import { postModel, Verdict } from "../definition.js";
import {
  CommentRequired,
  DestinationNeeded,
  DuplicateReview,
  InvalidId,
  InvalidRules,
  LinkNotFilled,
  NotAReviewer,
  NotSetUp,
  OtherText,
  OwnWords,
  TextNeeded,
  TitleNeeded,
  WrongStatus,
} from "../errors.js";
import { isBlank } from "../../complete.js";
import { assertComplete, assertSameText, assertStatus } from "./checks.js";
import { takeBackApprovals } from "./contributors.js";
import {
  assertIds,
  byAndAt,
  type PersonInput,
  ReviewRulesInput,
} from "./inputs.js";

interface VerdictInput {
  verdict: InputOf<typeof Verdict>;
  comment?: string | null;
  contentHash: string;
  rules: InputOf<typeof ReviewRulesInput>;
  by: InputOf<typeof PersonInput>;
  at: string;
}

/** Checks a verdict on a post or a destination, and returns it as stored. */
export function checkedVerdict(
  { verdict, comment, contentHash, rules, by, at }: VerdictInput,
  { blocked }: ApprovalState,
) {
  if (!rules.reviewers.includes(by.id)) {
    throw new NotAReviewer("You may not review.");
  }
  if (verdict === "REQUEST_CHANGES" && isBlank(comment)) {
    throw new CommentRequired("Say what should change.");
  }
  if (verdict === "APPROVE" && blocked.includes(by.id)) {
    throw new OwnWords("Somebody else has to approve your own words.");
  }
  return {
    reviewer: { id: by.id },
    verdict,
    comment: comment ?? null,
    contentHash,
    at,
  };
}

export const postReview = postModel.module("review", {
  operations: ({ global }) => ({
    submit: global({
      input: ph.input({ fields: byAndAt }),
      errors: [
        InvalidId,
        NotSetUp,
        WrongStatus,
        DestinationNeeded,
        TextNeeded,
        TitleNeeded,
        LinkNotFilled,
      ],
      reduce(state, input) {
        assertIds(input);
        assertStatus(state, "IDEA", "DRAFT", "CHANGES_REQUESTED");
        assertComplete(state);
        state.status = "IN_REVIEW";
        state.returnReason = null;
      },
    }),

    withdraw: global({
      input: ph.input({ fields: byAndAt }),
      errors: [InvalidId, NotSetUp, WrongStatus],
      reduce(state, input) {
        assertIds(input);
        assertStatus(state, "IN_REVIEW", "APPROVED");
        state.status = "DRAFT";
        state.approvedAt = null;
      },
    }),

    review: global({
      input: ph.input({
        fields: {
          id: ph.OID({ required: true }),
          verdict: ph.ref(Verdict, { required: true }),
          comment: ph.String(),
          contentHash: ph.String({
            required: true,
            description: "The `fingerprint` of the post that was read.",
          }),
          rules: ph.ref(ReviewRulesInput, { required: true }),
          ...byAndAt,
        },
      }),
      errors: [
        InvalidId,
        NotSetUp,
        WrongStatus,
        OtherText,
        InvalidRules,
        DuplicateReview,
        NotAReviewer,
        CommentRequired,
        OwnWords,
      ],
      reduce(state, input, { errors }) {
        assertIds(input);
        assertStatus(state, "IN_REVIEW");
        assertSameText(input.contentHash, fingerprint(state));
        assertRequiredApprovals(input.rules.requiredApprovals);
        if (state.reviews.some((review) => review.id === input.id)) {
          throw new errors.DuplicateReview(`Review ${input.id} exists.`);
        }
        const verdict = checkedVerdict(
          input,
          approvalState(state, input.rules),
        );
        state.reviews.push({
          id: input.id,
          ...verdict,
          contentRevision: state.contentRevision,
        });
        if (input.verdict === "REQUEST_CHANGES") {
          takeBackApprovals(state.contributors, input.by.id);
          state.status = "CHANGES_REQUESTED";
        } else if (approvalState(state, input.rules).approved) {
          state.status = "APPROVED";
          state.approvedAt = input.at;
          state.returnReason = null;
        }
      },
    }),

    returnToReview: global({
      input: ph.input({
        description:
          "For the scheduler, when an approved post no longer satisfies the publication's rules.",
        fields: {
          reason: ph.String({ required: true }),
          at: ph.DateTime({ required: true }),
        },
      }),
      errors: [NotSetUp, WrongStatus],
      reduce(state, input) {
        assertStatus(state, "APPROVED");
        state.status = "IN_REVIEW";
        state.approvedAt = null;
        state.returnReason = input.reason;
      },
    }),
  }),
});
