/** Submitting a post, and the verdicts on it. */
import type { InputOf } from "document-model";
import { ph } from "document-model";
import { assertRequiredApprovals } from "../../../shared/checks.js";
import { approvalState, type ApprovalState } from "../../approval.js";
import { postModel, Verdict } from "../definition.js";
import {
  CommentRequired,
  DestinationNeeded,
  DuplicateReview,
  InvalidRules,
  LinkNotFilled,
  NotAReviewer,
  NotSetUp,
  OwnWords,
  TextNeeded,
  TitleNeeded,
  WrongStatus,
} from "../errors.js";
import { assertComplete, assertStatus, isBlank } from "./checks.js";
import { takeBackApprovals } from "./contributors.js";
import { byAndAt, type PersonInput, ReviewRulesInput } from "./inputs.js";

interface VerdictInput {
  verdict: InputOf<typeof Verdict>;
  comment?: string | null;
  rules: InputOf<typeof ReviewRulesInput>;
  by: InputOf<typeof PersonInput>;
  at: string;
}

/** Checks a verdict on a post or a destination, and returns it as stored. */
export function checkedVerdict(
  { verdict, comment, rules, by, at }: VerdictInput,
  { blocked }: ApprovalState,
) {
  if (!rules.reviewers.includes(by.id)) {
    throw new NotAReviewer(`${by.name} may not review.`);
  }
  if (verdict === "REQUEST_CHANGES" && isBlank(comment)) {
    throw new CommentRequired("Say what should change.");
  }
  if (verdict === "APPROVE" && blocked.includes(by.id)) {
    throw new OwnWords("Somebody else has to approve your own words.");
  }
  const reviewer = { id: by.id, name: by.name };
  return { reviewer, verdict, comment: comment ?? null, at };
}

export const postReview = postModel.module("review", {
  operations: ({ global }) => ({
    submit: global({
      input: ph.input({ fields: byAndAt }),
      errors: [
        NotSetUp,
        WrongStatus,
        DestinationNeeded,
        TextNeeded,
        TitleNeeded,
        LinkNotFilled,
      ],
      reduce(state) {
        assertStatus(state, "IDEA", "DRAFT", "CHANGES_REQUESTED");
        assertComplete(state);
        state.status = "IN_REVIEW";
        state.returnReason = null;
      },
    }),

    withdraw: global({
      input: ph.input({ fields: byAndAt }),
      errors: [NotSetUp, WrongStatus],
      reduce(state) {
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
          rules: ph.ref(ReviewRulesInput, { required: true }),
          ...byAndAt,
        },
      }),
      errors: [
        NotSetUp,
        WrongStatus,
        InvalidRules,
        DuplicateReview,
        NotAReviewer,
        CommentRequired,
        OwnWords,
      ],
      reduce(state, input, { errors }) {
        assertStatus(state, "IN_REVIEW");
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
