/**
 * Talks to the Switchboard's own workflow engine, in process and as Masthead
 * itself. Queries go through `executeSubgraph`, which is public. Mutations
 * can't, so they call the engine's resolvers: `pnpm test:engine` notices when a
 * new version of Powerhouse moves them.
 */
import type { BaseSubgraph } from "@powerhousedao/reactor-api";
import { randomUUID } from "node:crypto";
import { isAnswer } from "../errors.js";

/**
 * Whom Masthead acts as towards the engine. Nobody has a key for this address,
 * so nobody can sign in as it. Only it may use the drive of the channels.
 */
export const SYSTEM = "0x000000000000000000000000000000000a570ead";

const CALLER = { address: SYSTEM, chainId: 1, networkId: "eip155", appKey: "" };

/** What gives access to the engine: any subgraph of this Switchboard. */
export type Host = Pick<BaseSubgraph, "graphqlManager">;

/**
 * Nobody can say right now. That never means that nothing was sent: ask for the
 * outcome again later.
 */
export class AskLater extends Error {
  override name = "AskLater";
}

const RUNTIME = "workflow-runtime";

export const OFF =
  "Workflows aren't running on this Switchboard, and Masthead posts to other places with them. Whoever runs it has to set PH_WORKFLOWS_ENABLED=true and restart it. After a restart they can take a minute.";
const NO_JOURNAL =
  "The workflow engine can't write down what it does right now, so Masthead sends nothing with it. Whoever runs this Switchboard finds the reason in its log.";

const NO_MASTER_KEY =
  "Channels can't be connected or posted to, because PH_WORKFLOWS_SECRETS_MASTER_KEY is missing or isn't 64 hex characters. Whoever runs the Switchboard has to set it, for example with `openssl rand -hex 32`, and restart it.";
/** What the engine of 6.3.9 says if it has no key that it can use. */
const BAD_MASTER_KEY =
  /MASTER_KEY must be set|Secrets master key must be 64 hex/;

type Mutation = (parent: null, args: object, context: object) => unknown;

export type Mutations =
  | "fire"
  | "cancelRun"
  | "createSecret"
  | "deleteSecret"
  | "checkConnection"
  | "startOAuth";

function mutationsOf({ graphqlManager }: Host) {
  if (!graphqlManager.hasSubgraphHandler(RUNTIME)) return undefined;
  const { resolvers } = graphqlManager.getSubgraphByName(RUNTIME) ?? {};
  return resolvers?.WorkflowRuntimeMutations as
    | Partial<Record<Mutations, Mutation>>
    | undefined;
}

/**
 * Calls a mutation of the engine. What it throws is never an answer for the
 * caller of our API, also if it looks like one: only we know what has changed by
 * then.
 */
export async function tell<T>(
  host: Host,
  mutation: Mutations,
  args: object,
): Promise<T> {
  const resolve = mutationsOf(host)?.[mutation];
  if (!resolve) throw new AskLater(OFF);
  try {
    return (await resolve(null, args, { headers: {}, user: CALLER })) as T;
  } catch (error) {
    throw isAnswer(error) ? new Error(error.message, { cause: error }) : error;
  }
}

/** Asks the engine something. The query selects from `workflowRuntime`. */
export async function ask<T>(
  host: Host,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  if (!mutationsOf(host)) throw new AskLater(OFF);
  const { data, errors } = await host.graphqlManager.executeSubgraph(RUNTIME, {
    query,
    variables,
    user: CALLER,
  });
  if (errors?.length || !data) {
    throw new AskLater(errors?.[0].message ?? "The engine gave no answer");
  }
  return (data as { workflowRuntime: T }).workflowRuntime;
}

/**
 * Makes sure that the engine can read its journal. If it can't, it answers that
 * there are no runs, and sends without writing it down. Only a mutation tells
 * the difference, so this cancels a run that doesn't exist.
 */
export async function requireJournal(host: Host): Promise<void> {
  const runId = randomUUID();
  try {
    await tell(host, "cancelRun", { runId });
  } catch (error) {
    if (error instanceof AskLater) throw error;
    if ((error as Error).message === `Run "${runId}" not found`) return;
  }
  throw new AskLater(NO_JOURNAL);
}

/** Where the secret store has opened. The key can't change until a restart. */
const opened = new WeakSet<Host["graphqlManager"]>();

/**
 * Makes sure that the engine has a key for its secrets. It decides that itself,
 * when it first opens them: we only listen to what it says.
 */
async function requireMasterKey(host: Host): Promise<void> {
  if (opened.has(host.graphqlManager)) return;
  try {
    await ask(host, "query { workflowRuntime { secrets { ref } } }");
    opened.add(host.graphqlManager);
  } catch (error) {
    // Any other trouble shows where the secrets are used.
    if (BAD_MASTER_KEY.test((error as Error).message)) {
      throw new AskLater(NO_MASTER_KEY, { cause: error });
    }
  }
}

/** Whether the engine can send, or what whoever runs the Switchboard can do. */
export async function available(
  host: Host,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  try {
    await requireJournal(host);
    await requireMasterKey(host);
    return { ok: true };
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
}
