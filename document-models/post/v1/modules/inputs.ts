/** Input types that more than one operation takes. */
import { ph } from "document-model";

export const PersonInput = ph.input("PersonInput", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
  },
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
