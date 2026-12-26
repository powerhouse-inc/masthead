/** A publication's settings, review rules and AI settings. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { createNames } from "./blog/names.js";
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
      takeOver: ph.Boolean({
        description:
          "Takes the address although another blog had it before. Without that, the answer is `SLUG_USED_BEFORE`.",
      }),
      language: ph.String(),
      timezone: ph.String(),
      styleGuide: ph.String(),
    },
    type: DONE,
    resolve: (call) =>
      asMember(call, "manageSettings", async ({ drive, publication }) => {
        const { args, request, subgraph } = call;
        const names = createNames(subgraph.relationalDb);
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
          const { slug } = publication.state.global;
          const { id } = publication.header;
          const isMoving = args.slug != null && args.slug !== slug;
          if (isMoving) await names.leave(id, slug);
          await write(request, Publication, publication, [update]);
          if (isMoving) tellSiteOfBlog(id);
          if (args.name != null) await renameDrive(drive.id, args.name.trim());
          return true;
        };
        if (args.slug == null) return save();
        return withLock(SLUGS, async () => {
          const slugs = await slugsById();
          slugs.delete(publication.header.id);
          const slug = args.slug ?? "";
          if ([...slugs.values()].includes(slug)) {
            throw problem(
              "SLUG_TAKEN",
              "This address is taken on this Switchboard. Choose another one.",
            );
          }
          const { id } = publication.header;
          await names.requireUnused(id, slug, args.takeOver ?? false);
          return save();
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
