/** What more than one operation takes, and the check of the ids in it. */
import { ph } from "document-model";
import { assertLowerCase } from "../../../shared/checks.js";

export const PersonInput = ph.input("PersonInput", {
  description:
    "Whoever signs the action. Their name comes from the publication: here it would be whatever the sender writes.",
  fields: { id: ph.OID({ required: true }) },
});

export const ReviewRulesInput = ph.input("ReviewRulesInput", {
  description: "The publication's review rules at this moment.",
  fields: {
    requiredApprovals: ph.Int({ required: true }),
    allowSelfApproval: ph.Boolean({ required: true }),
    reviewers: ph.list(ph.OID({ required: true }), {
      required: true,
      description: "The ids of everyone who may review right now.",
    }),
  },
});

/** Who did it, and when. */
export const byAndAt = {
  by: ph.ref(PersonInput, { required: true }),
  at: ph.DateTime({ required: true }),
};

/**
 * Every operation that names people starts with this. Ids are compared as they
 * are, so only one spelling of each is let in.
 */
export function assertIds(input: {
  by?: { id: string } | null;
  rules?: { reviewers: readonly string[] };
}) {
  if (input.by != null) assertLowerCase(input.by.id);
  input.rules?.reviewers.forEach(assertLowerCase);
}
