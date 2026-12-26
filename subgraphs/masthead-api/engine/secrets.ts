/**
 * The secrets of a channel's connection. The engine keeps them, encrypted, and
 * the document has only references. Masthead saves them as itself: only whoever
 * saved a secret can delete it, and an admin may leave.
 */
import { switchboard } from "../permissions/switchboard.js";
import { apply } from "./documents.js";
import { ask, tell, type Host } from "./runtime.js";
import { act, type Connection } from "./workflows.js";

interface Stored {
  ref: string;
  ownerId: string | null;
  status: string;
}

/**
 * Every secret that was saved for the connection, also those that a crash kept
 * from getting into the document.
 */
async function secretsOf(host: Host, connectionId: string): Promise<string[]> {
  const { secrets } = await ask<{ secrets: Stored[] }>(
    host,
    "query { workflowRuntime { secrets { ref ownerId status } } }",
  );
  return secrets
    .filter(
      ({ ownerId, status }) => ownerId === connectionId && status === "ACTIVE",
    )
    .map(({ ref }) => ref);
}

/**
 * Deletes the connection's secrets. That has to come before the document is
 * deleted: afterwards nobody can.
 */
export async function deleteSecrets(
  host: Host,
  connectionId: string,
  except: ReadonlySet<string> = new Set(),
): Promise<void> {
  for (const ref of await secretsOf(host, connectionId)) {
    if (!except.has(ref)) await tell(host, "deleteSecret", { ref });
  }
}

/** Gives the connection these secrets, by their names, and takes all others. */
export async function replaceSecrets(
  host: Host,
  connectionId: string,
  values: ReadonlyMap<string, string>,
): Promise<void> {
  const saved = new Map<string, string>();
  for (const [name, value] of values) {
    const { ref } = await tell<{ ref: string }>(host, "createSecret", {
      value,
      label: "Masthead channel",
      documentId: connectionId,
    });
    saved.set(name, ref);
  }
  const { read } = switchboard().client;
  const { state } = await read.get<Connection>(connectionId);
  await apply(connectionId, [
    ...state.global.secretRefs.map(({ id }) =>
      act("REMOVE_SECRET_REF", { id }),
    ),
    ...[...saved].map(([name, ref]) =>
      act("SET_SECRET_REF", { id: crypto.randomUUID(), name, ref }),
    ),
  ]);
  await deleteSecrets(host, connectionId, new Set(saved.values()));
}
