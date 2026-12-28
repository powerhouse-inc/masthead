/** Whether Masthead can run here, and who the caller is in a publication. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import { aiFeatures } from "./ai-api/features.js";
import {
  lookTwice,
  mayProtect,
  requireCaller,
  requireDrive,
  requireMember,
} from "./access.js";
import { sharedWarning } from "./addresses.js";
import { available } from "./engine/runtime.js";
import { isAnswer } from "./errors.js";
import { askToFound, mayFound } from "./founders.js";
import { stateOf } from "./permissions/drive.js";
import { enforcement, requireEnforcement } from "./permissions/enforcement.js";
import {
  driveOf,
  findPublication,
  type PublicationDocument,
} from "./permissions/find.js";
import { MastheadFeatures, MastheadMe } from "./schema.js";
import { writersWarning } from "./publications.js";
import { publishingState } from "./publishing/runtime.js";
import type { Call } from "./shared.js";

const NO_PUBLIC_ADDRESS =
  "This Switchboard has no public https address. Links to the blog lead nowhere, teasers of blog posts don't go out, and channels can't load images. Whoever runs it has to set PUBLIC_URL to its public address, and restart it.";

const NOTHING = {
  member: null,
  publicationId: null,
  mayCreate: false,
  mayProtect: false,
  reason: null,
  warning: null,
};

/** What only an admin can do something about. */
async function warningFor(
  publication: PublicationDocument,
): Promise<string | null> {
  const warnings = [
    await writersWarning(driveOf(publication)),
    await sharedWarning(publication),
  ].filter((one) => one !== null);
  return warnings.length > 0 ? warnings.join(" ") : null;
}

/** Who the caller is here, or what they can do instead, and whom to ask. */
async function whoAmI({
  args,
  request,
  subgraph,
}: Omit<Call, "args"> & { args: { driveId?: string | null } }) {
  const answer = { ...NOTHING };
  try {
    await requireEnforcement();
    const person = requireCaller(request, "use Masthead");
    answer.mayCreate = mayFound(person);
    if (args.driveId == null) {
      return {
        ...answer,
        reason: answer.mayCreate ? null : askToFound(person),
      };
    }
    const driveId = await requireDrive(subgraph, request, args.driveId);
    answer.mayProtect =
      mayProtect(person) &&
      (await findPublication(driveId)) !== undefined &&
      (await stateOf(driveId)) === "open";
    const { actor, publication } = await lookTwice(driveId, () =>
      requireMember(subgraph, request, driveId),
    );
    return {
      ...answer,
      member: { id: actor.id, name: actor.name, role: actor.role },
      publicationId: publication.header.id,
      warning: actor.role === "ADMIN" ? await warningFor(publication) : null,
    };
  } catch (error) {
    if (!isAnswer(error)) throw error;
    return { ...answer, reason: error.message };
  }
}

/** These answer everywhere: they are how the app finds out what is missing. */
export const statusEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadFeatures", {
    description: "Whether Masthead can run on this Switchboard, or why not.",
    type: ph.ref(MastheadFeatures, { required: true }),
    resolve: async ({ subgraph }) => {
      const state = await enforcement();
      const workflows = await available(subgraph);
      const publishing = publishingState();
      return {
        ready: state.ok,
        missing: state.ok ? [] : state.missing,
        workflows: workflows.ok,
        workflowsMissing: workflows.ok ? null : workflows.reason,
        publishing: publishing.isOn,
        publishingTroubles: publishing.troubles,
        publicAddressMissing: subgraph.http?.baseUrl.startsWith("https://")
          ? null
          : NO_PUBLIC_ADDRESS,
        ...aiFeatures(),
      };
    },
  }),

  schema.query("mastheadTime", {
    description:
      "The server's time. What people sign has to be dated by it, and not by their own clock.",
    type: ph.DateTime({ required: true }),
    resolve: () => new Date().toISOString(),
  }),

  schema.query("mastheadMe", {
    description:
      "Who the caller is in a drive's publication, and whether they may create one.",
    args: { driveId: ph.String() },
    type: ph.ref(MastheadMe, { required: true }),
    resolve: whoAmI,
  }),
];
