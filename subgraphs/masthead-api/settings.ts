/** A publication's settings, review rules and AI settings. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { tellSiteOfBlog } from "./blog/runtime.js";
import { problem } from "./errors.js";
import { withLock } from "./locks.js";
import { renameDrive } from "./permissions/drive.js";
import {
  actions,
  asMember,
  CALL,
  change,
  checkedLanguage,
  checkedTimezone,
  DONE,
  SLUGS,
  slugsById,
} from "./shared.js";
import { write } from "./writes.js";

export const settingsEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.mutation("mastheadUpdateSettings", {
    description: "Changes the settings that are given, and leaves the others.",
    args: {
      ...CALL,
      name: ph.String(),
      tagline: ph.String(),
      slug: ph.String({
        description: "Part of the blog's address, unique on this Switchboard.",
      }),
      language: ph.String(),
      timezone: ph.String(),
      styleGuide: ph.String(),
    },
    type: DONE,
    resolve: (call) =>
      asMember(call, "manageSettings", async ({ drive, publication }) => {
        const { args, request } = call;
        const update = actions.updateSettings({
          name: args.name,
          tagline: args.tagline,
          slug: args.slug,
          language:
            args.language == null ? null : checkedLanguage(args.language),
          timezone:
            args.timezone == null ? null : checkedTimezone(args.timezone),
          styleGuide: args.styleGuide,
        });
        const save = async () => {
          await write(request, Publication, publication, [update]);
          const { slug } = publication.state.global;
          if (args.slug != null && args.slug !== slug) {
            tellSiteOfBlog(publication.header.id);
          }
          if (args.name != null) await renameDrive(drive.id, args.name.trim());
          return true;
        };
        if (args.slug == null) return save();
        return withLock(SLUGS, async () => {
          const slugs = await slugsById();
          slugs.delete(publication.header.id);
          if (![...slugs.values()].includes(args.slug ?? "")) return save();
          throw problem(
            "SLUG_TAKEN",
            "This address is taken on this Switchboard. Choose another one.",
          );
        });
      }),
  }),

  schema.mutation("mastheadSetReviewRules", {
    args: {
      ...CALL,
      requiredApprovals: ph.Int({ required: true }),
      allowSelfApproval: ph.Boolean({ required: true }),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageSettings", () => [
        actions.setReviewRules({
          requiredApprovals: call.args.requiredApprovals,
          allowSelfApproval: call.args.allowSelfApproval,
        }),
      ]),
  }),

  schema.mutation("mastheadSetAiSettings", {
    description:
      "Changes the AI settings that are given. An empty model goes back to the Switchboard's default.",
    args: {
      ...CALL,
      textModel: ph.String(),
      imageModel: ph.String(),
      videoModel: ph.String(),
      monthlyBudgetUsd: ph.Float(),
    },
    type: DONE,
    resolve: (call) =>
      change(call, "manageSettings", () => [
        actions.setAiSettings({
          textModel: call.args.textModel,
          imageModel: call.args.imageModel,
          videoModel: call.args.videoModel,
          monthlyBudgetUsd: call.args.monthlyBudgetUsd,
        }),
      ]),
  }),
];
