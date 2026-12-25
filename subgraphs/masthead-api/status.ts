/** Whether Masthead can run here, and who the caller is in a publication. */
import type {
  BaseSubgraph,
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { ph } from "document-model";
import {
  mayProtect,
  requireCaller,
  requireDrive,
  requireMember,
} from "./access.js";
import { isAnswer } from "./errors.js";
import { stateOf } from "./permissions/drive.js";
import { enforcement, requireEnforcement } from "./permissions/enforcement.js";
import { findPublication } from "./permissions/find.js";
import { MastheadFeatures, MastheadMe } from "./schema.js";
import { whyNotSetUp, writersWarning } from "./setup.js";
import { CALL, type Call } from "./shared.js";

const NOTHING = {
  member: null,
  publicationId: null,
  maySetUp: false,
  mayProtect: false,
  reason: null,
  warning: null,
};

/** Who the caller is here, or what they can do instead, and whom to ask. */
async function whoAmI({ args, request, subgraph }: Call) {
  const answer = { ...NOTHING };
  try {
    await requireEnforcement();
    const person = requireCaller(request, "work on this publication");
    const driveId = await requireDrive(subgraph, request, args.driveId);
    const isPublication = Boolean(await findPublication(driveId));
    answer.mayProtect =
      isPublication &&
      mayProtect(person) &&
      (await stateOf(driveId)) === "open";
    if (!isPublication) {
      const reason = await whyNotSetUp(driveId, person);
      return {
        ...answer,
        maySetUp: reason === null,
        reason: reason?.message ?? null,
      };
    }
    const { actor, publication } = await requireMember(
      subgraph,
      request,
      driveId,
    );
    return {
      ...answer,
      member: { id: actor.id, name: actor.name, role: actor.role },
      publicationId: publication.header.id,
      warning: actor.role === "ADMIN" ? await writersWarning(driveId) : null,
    };
  } catch (error) {
    if (!isAnswer(error)) throw error;
    return { ...answer, reason: error.message };
  }
}

/**
 * These two answer everywhere: they are how the app finds out what is missing.
 */
export const statusEntries = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SubgraphSchemaEntry<TSubgraph>[] => [
  schema.query("mastheadFeatures", {
    description: "Whether Masthead can run on this Switchboard, or why not.",
    type: ph.ref(MastheadFeatures, { required: true }),
    resolve: async () => {
      const state = await enforcement();
      return { ready: state.ok, missing: state.ok ? [] : state.missing };
    },
  }),

  schema.query("mastheadMe", {
    description:
      "Who the caller is in a drive's publication, or whether they may set one up.",
    args: CALL,
    type: ph.ref(MastheadMe, { required: true }),
    resolve: whoAmI,
  }),
];
