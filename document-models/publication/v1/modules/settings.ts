/** Setting a publication up, and its settings, review rules and AI choices. */
import { ph } from "document-model";
import {
  assertLowerCase,
  assertRequiredApprovals,
} from "../../../shared/checks.js";
import { publicationModel } from "../definition.js";
import {
  AlreadySetUp,
  BlankName,
  InvalidBudget,
  InvalidId,
  InvalidRules,
  InvalidSlug,
  NotSetUp,
} from "../errors.js";
import { checkedName, checkedSlug } from "./checks.js";

/** Every operation except `setUp` needs a publication that is set up. */
export function assertSetUp(state: { name?: string | null }) {
  if (state.name === null) {
    throw new NotSetUp("The publication has not been set up.");
  }
}

export const SetUpOwnerInput = ph.input("SetUpOwnerInput", {
  fields: {
    id: ph.OID({ required: true }),
    name: ph.String({ required: true }),
  },
});

export const publicationSettings = publicationModel.module("settings", {
  operations: ({ global }) => ({
    setUp: global({
      input: ph.input({
        fields: {
          driveId: ph.PHID({ required: true }),
          name: ph.String({ required: true }),
          slug: ph.String({ required: true }),
          timezone: ph.String({ required: true }),
          language: ph.String({ required: true }),
          owner: ph.ref(SetUpOwnerInput, { required: true }),
          at: ph.DateTime({ required: true }),
        },
      }),
      errors: [AlreadySetUp, InvalidId, BlankName, InvalidSlug],
      reduce(state, input, { errors }) {
        if (state.name !== null) {
          throw new errors.AlreadySetUp("The publication has been set up.");
        }
        assertLowerCase(input.owner.id);
        const name = checkedName(input.name);
        const slug = checkedSlug(input.slug);
        const ownerName = checkedName(input.owner.name);
        state.driveId = input.driveId;
        state.name = name;
        state.slug = slug;
        state.timezone = input.timezone;
        state.language = input.language;
        state.members.push({
          id: input.owner.id,
          name: ownerName,
          role: "ADMIN",
          addedAt: input.at,
        });
        state.channels.push({
          id: "blog",
          moduleId: "blog",
          name: "Blog",
          enabled: true,
          connectionState: "CONNECTED",
          accountLabel: null,
          settings: [],
        });
      },
    }),

    updateSettings: global({
      input: ph.input({
        fields: {
          name: ph.String(),
          tagline: ph.String(),
          slug: ph.String(),
          language: ph.String(),
          timezone: ph.String(),
          styleGuide: ph.String(),
        },
      }),
      errors: [NotSetUp, BlankName, InvalidSlug],
      reduce(state, input) {
        assertSetUp(state);
        const name = input.name != null ? checkedName(input.name) : null;
        const slug = input.slug != null ? checkedSlug(input.slug) : null;
        if (name !== null) state.name = name;
        if (input.tagline != null) state.tagline = input.tagline;
        if (slug !== null) state.slug = slug;
        if (input.language != null) state.language = input.language;
        if (input.timezone != null) state.timezone = input.timezone;
        if (input.styleGuide != null) state.styleGuide = input.styleGuide;
      },
    }),

    setReviewRules: global({
      input: ph.input({
        fields: {
          requiredApprovals: ph.Int({ required: true }),
          allowSelfApproval: ph.Boolean({ required: true }),
        },
      }),
      errors: [NotSetUp, InvalidRules],
      reduce(state, input) {
        assertSetUp(state);
        assertRequiredApprovals(input.requiredApprovals);
        state.requiredApprovals = input.requiredApprovals;
        state.allowSelfApproval = input.allowSelfApproval;
      },
    }),

    setAiSettings: global({
      input: ph.input({
        fields: {
          /** An empty model goes back to the Switchboard's default. */
          textModel: ph.String(),
          imageModel: ph.String(),
          videoModel: ph.String(),
          monthlyBudgetUsd: ph.Float(),
        },
      }),
      errors: [NotSetUp, InvalidBudget],
      reduce(state, input, { errors }) {
        assertSetUp(state);
        const budget = input.monthlyBudgetUsd;
        if (budget != null && !(Number.isFinite(budget) && budget >= 0)) {
          throw new errors.InvalidBudget(`A budget can't be ${budget}.`);
        }
        if (input.textModel != null) state.textModel = input.textModel || null;
        if (input.imageModel != null) {
          state.imageModel = input.imageModel || null;
        }
        if (input.videoModel != null) {
          state.videoModel = input.videoModel || null;
        }
        if (budget != null) state.monthlyBudgetUsd = budget;
      },
    }),
  }),
});
