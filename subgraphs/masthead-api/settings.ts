/** A publication's settings, review rules and AI settings. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { Publication } from "../../document-models/publication/index.js";
import { moveTo } from "./addresses.js";
import { hadReaders } from "./blog/readers.js";
import { tellSiteOfBlog } from "./blog/runtime.js";
import { requireStorable } from "./door-checks.js";
import { renameDrive } from "./permissions/drive.js";
import { driveOf, type PublicationDocument } from "./permissions/find.js";
import { requireSettled } from "./replans.js";
import {
  actions,
  asMember,
  CALL,
  change,
  checkedLanguage,
  checkedTimezone,
  DONE,
} from "./shared.js";
import { rehearse, write } from "./writes.js";

export interface SettingsArgs {
  name?: string | null;
  tagline?: string | null;
  slug?: string | null;
  language?: string | null;
  timezone?: string | null;
  styleGuide?: string | null;
  /** Whether they want an address that another blog had before. */
  takeOver?: boolean | null;
}

export const settingsStep = (args: SettingsArgs) =>
  actions.updateSettings({
    name: args.name,
    tagline: args.tagline,
    slug: args.slug,
    language: args.language == null ? null : checkedLanguage(args.language),
    timezone: args.timezone == null ? null : checkedTimezone(args.timezone),
    styleGuide: args.styleGuide,
  });

/**
 * Saves settings with `write`. An address is entered first, so that no two
 * publications have one (`addresses.ts`). The drive gets its new name last, as
 * nobody else has to wait for that.
 */
export async function savingSettings(
  args: SettingsArgs,
  publication: PublicationDocument,
  write: () => Promise<void>,
): Promise<true> {
  const { name, slug, takeOver } = args;
  const { id } = publication.header;
  if (slug == null) await write();
  else {
    // Refused input must not get as far as the table.
    const step = settingsStep(args);
    requireStorable([step]);
    rehearse(Publication, publication, [step]);
    await moveTo(publication, slug, write, {
      takeOver: takeOver ?? false,
      hadReaders: await hadReaders(id),
    });
    if (slug !== publication.state.global.slug) tellSiteOfBlog(id);
  }
  if (name != null) await renameDrive(driveOf(publication), name.trim());
  return true;
}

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
        const step = settingsStep(call.args);
        const { timezone } = step.input;
        // The page sends all settings, also those that stay as they are.
        if (timezone && timezone !== publication.state.global.timezone) {
          requireSettled(drive.id);
        }
        return savingSettings(call.args, publication, () =>
          write(call.request, Publication, publication, [step]),
        );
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
