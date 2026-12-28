/**
 * What surrounds a publication, and isn't in its documents: the AI, the workflow
 * engine and the addresses.
 */
import type { BaseSubgraph, Context } from "@powerhousedao/reactor-api";
import { createHash } from "node:crypto";
import { blogUrl } from "../../../lib/blog/links.js";
import { can } from "../../../lib/roles.js";
import { aiStateFor, noAiYet, type AiState } from "../ai-api/state.js";
import { available } from "../engine/runtime.js";
import type { DriveId } from "../permissions/find.js";
import { isEnforcing } from "../permissions/switchboard.js";
import { addressOf } from "../publications.js";
import { brokenWarning, leftWarning } from "../replans.js";
import type { Actor, Room } from "./copy.js";
import { aiVersion, known } from "./facts.js";
import { siteAddressOf } from "./site.js";

export interface Around {
  ai: AiState;
  workflowsMissing: string | null;
  workflowsNearby: boolean;
  rolesByMastheadOnly: boolean;
  driveAddress: string | null;
  blogAddress: string | null;
  warning: string | null;
}

const WORKFLOWS = "workflow-runtime";

/**
 * Whoever sets it to `true` vouches that everybody who can sign in here and
 * create workflows may read all drafts. It only ends the warning, and gives
 * nobody any right.
 */
const TEAM_ONLY = "MASTHEAD_TEAM_ONLY";

/** Whether others can create workflows, which could read every draft. */
function hasWorkflowsNearby({ graphqlManager }: BaseSubgraph): boolean {
  // Whoever is signed in may create documents, and so workflows, on every
  // Switchboard that Masthead runs on. Who can sign in, only whoever runs it
  // can say.
  return (
    graphqlManager.hasSubgraphHandler(WORKFLOWS) &&
    process.env[TEAM_ONLY] !== "true"
  );
}

/** The Switchboard's own address, if it knows one that others can open. */
function originOf({ http }: Partial<Pick<BaseSubgraph, "http">>) {
  const address = http?.baseUrl;
  return address && URL.canParse(address) ? address : null;
}

export async function aroundOf(
  { request, subgraph }: { request: Context; subgraph: BaseSubgraph },
  {
    room,
    driveId,
    warning,
  }: {
    room: Room;
    driveId: DriveId;
    warning: string | null;
  },
  me: Actor,
): Promise<Around> {
  const { header, state } = room.publication;
  const { slug, textModel, imageModel, videoModel } = state.global;
  const { id } = header;
  // With all that it depends on, so that a change is never answered with what
  // was so before it.
  const aiKey = [
    ...["ai", id, me.role, aiVersion(id)],
    ...[textModel, imageModel, videoModel],
  ].join("\n");
  const isAdmin = can(me.role, "manageMembers", false);
  const [ai, workflowsMissing, site, left] = await Promise.all([
    known(
      aiKey,
      () => aiStateFor(subgraph, { ...me }, room.publication),
      noAiYet,
    ),
    known(
      "workflows",
      async () => {
        const engine = await available(subgraph);
        return engine.ok ? null : engine.reason;
      },
      () => null,
    ),
    siteAddressOf(id),
    isAdmin ? leftWarning(room.publication) : null,
  ]);
  const broken = isAdmin ? brokenWarning(room.publication) : null;
  const warnings = [isAdmin ? warning : null, broken, left].filter(Boolean);
  const base = originOf(subgraph);
  return {
    ...{ ai, workflowsMissing },
    workflowsNearby: hasWorkflowsNearby(subgraph),
    rolesByMastheadOnly: !isEnforcing(),
    driveAddress: request.headers.host ? addressOf(driveId, request) : null,
    blogAddress:
      site ?? (base && slug ? blogUrl({ slug }, `${base}/blog`) : null),
    warning: warnings.join(" ") || null,
  };
}

/** To tell whether somebody has it already. */
export const hashOf = (around: Around): string =>
  createHash("sha256")
    .update(JSON.stringify(around))
    .digest("hex")
    .slice(0, 12);
