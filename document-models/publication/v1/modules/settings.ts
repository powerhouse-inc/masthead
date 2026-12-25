/** Setting a publication up, and its settings, review rules and AI choices. */
import { ph } from "document-model";
import { publicationModel } from "../definition.js";
import { AlreadySetUp, InvalidRules, NotSetUp } from "../errors.js";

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
          name: ph.String({ required: true }),
          slug: ph.String({ required: true }),
          timezone: ph.String({ required: true }),
          language: ph.String({ required: true }),
          owner: ph.ref(SetUpOwnerInput, { required: true }),
          at: ph.DateTime({ required: true }),
        },
      }),
      errors: [AlreadySetUp],
      reduce(state, input, { errors }) {
        if (state.name !== null) {
          throw new errors.AlreadySetUp("The publication has been set up.");
        }
        state.name = input.name;
        state.slug = input.slug;
        state.timezone = input.timezone;
        state.language = input.language;
        state.members.push({
          id: input.owner.id,
          name: input.owner.name,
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
      errors: [NotSetUp],
      reduce(state, input) {
        assertSetUp(state);
        if (input.name != null) state.name = input.name;
        if (input.tagline != null) state.tagline = input.tagline;
        if (input.slug != null) state.slug = input.slug;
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
      reduce(state, input, { errors }) {
        assertSetUp(state);
        const count = input.requiredApprovals;
        if (!Number.isInteger(count) || count < 1 || count > 5) {
          throw new errors.InvalidRules(
            `Required approvals must be 1 to 5, not ${count}.`,
          );
        }
        state.requiredApprovals = count;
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
      errors: [NotSetUp],
      reduce(state, input) {
        assertSetUp(state);
        if (input.textModel != null) state.textModel = input.textModel || null;
        if (input.imageModel != null) {
          state.imageModel = input.imageModel || null;
        }
        if (input.videoModel != null) {
          state.videoModel = input.videoModel || null;
        }
        if (input.monthlyBudgetUsd != null) {
          state.monthlyBudgetUsd = input.monthlyBudgetUsd;
        }
      },
    }),
  }),
});
