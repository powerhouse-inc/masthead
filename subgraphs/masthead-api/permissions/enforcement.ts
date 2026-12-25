/**
 * Whether the Switchboard enforces the policies. Masthead refuses to run where
 * it doesn't: the documents would look protected, and wouldn't be.
 */
import {
  AuthorizationPolicy,
  type BaseSubgraph,
  type SchemaBuilder,
} from "@powerhousedao/reactor-api";
import { groupDocumentType } from "@powerhousedao/shared/document-model";
import { Post } from "../../../document-models/post/index.js";
import { logFailure, problem } from "../errors.js";
import { withLock } from "../locks.js";
import { createDocument, isOurs } from "./create.js";
import { findAll } from "./find.js";
import { groupPolicy, groupsOf, postPolicy } from "./policy.js";
import { introduced, switchboard } from "./switchboard.js";
import { systemDrive } from "./system-drive.js";

export type Enforcement = { ok: true } | { ok: false; missing: string[] };

const SIGN_IN =
  "Turn on sign-in: set AUTH_ENABLED=true on the Switchboard, and restart it.";
const PERMISSIONS =
  "Turn on access per document: set DOCUMENT_PERMISSIONS_ENABLED=true on the Switchboard, and restart it.";
const IDENTITY =
  "Sign the Switchboard in: run `ph login` in its folder, and restart it.";
const FLAGS =
  "Turn on the reactor's permissions: set documentDecisions, authEnforcement, authGroups and authConditions to true in connect.reactor.featureFlags of powerhouse.config.json. Without that file, set REACTOR_DOCUMENT_DECISIONS, REACTOR_AUTH_ENFORCEMENT, REACTOR_AUTH_GROUPS and REACTOR_AUTH_CONDITIONS to true on the Switchboard. Then restart it.";
const NO_ANSWER =
  "The Switchboard couldn't test its permissions. Look at its log for the reason, and restart it.";

/** Tells whether the reactor does what the policies say, or what is missing. */
export async function enforcement(): Promise<Enforcement> {
  const { host, client, authorization } = introduced();
  const policy = authorization?.config.policy;
  const missing: string[] = [];
  if (policy === AuthorizationPolicy.OPEN) missing.push(SIGN_IN);
  if (policy !== AuthorizationPolicy.DOCUMENT_PERMISSIONS) {
    missing.push(PERMISSIONS);
  }
  if (!host?.address) missing.push(IDENTITY);
  // The probe can only be created where it can be protected.
  if (missing.length === 0 && !(client && passed.has(client))) {
    const failure = await withLock("masthead-probe", probe);
    if (failure !== undefined) missing.push(failure);
    else if (client) passed.add(client);
  }
  return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

/** Refuses the call where the policies aren't enforced. */
export async function requireEnforcement(): Promise<void> {
  const state = await enforcement();
  if (state.ok) return;
  throw problem(
    "NOT_READY",
    `Masthead can't run on this Switchboard yet. Whoever runs it has to do this first: ${state.missing.join(" ")}`,
  );
}

const onlyIfEnforced =
  <TCall, TResult>(resolve: (call: TCall) => TResult | Promise<TResult>) =>
  async (call: TCall): Promise<TResult> => {
    await requireEnforcement();
    return resolve(call);
  };

/** The builders for the API's schema. Nothing built with them runs without. */
export const withEnforcement = <TSubgraph extends BaseSubgraph>(
  schema: SchemaBuilder<TSubgraph>,
): SchemaBuilder<TSubgraph> => ({
  ...schema,
  query: (name, spec) =>
    schema.query(name, { ...spec, resolve: onlyIfEnforced(spec.resolve) }),
  mutation: (name, spec) =>
    schema.mutation(name, { ...spec, resolve: onlyIfEnforced(spec.resolve) }),
});

// ── the probe ─────────────────────────────────────────────────────────────

/** Addresses that nobody has a key for. */
const MEMBER = `0x${"1".padStart(40, "0")}`;
const SOMEBODY_ELSE = `0x${"2".padStart(40, "0")}`;

/** Who passed. The settings behind it can't change while the process runs. */
const passed = new WeakSet<object>();

/**
 * Asks the reactor about a post that nobody ever sees: a member may comment in
 * their own name, and not in somebody else's. Without the groups or the
 * conditions, the answer to both is no. Returns what is missing.
 */
async function probe(): Promise<string | undefined> {
  const comment = (id: string) => ({
    scope: "global",
    type: "ADD_COMMENT",
    input: { by: { id } },
  });
  try {
    const { evaluations } = await switchboard().client.write.evaluateActions(
      (await findProbe()) ?? (await createProbe()),
      "main",
      [comment(MEMBER), comment(SOMEBODY_ELSE)],
      { address: MEMBER, key: "did:key:probe" },
    );
    const [own, forged] = evaluations.map(({ decision }) => decision);
    return own === "allow" && forged === "deny" ? undefined : FLAGS;
  } catch (error) {
    if (
      error instanceof Error &&
      error.name === "AuthEnforcementDisabledError"
    ) {
      return FLAGS;
    }
    logFailure("The permissions couldn't be tested", error);
    return NO_ANSWER;
  }
}

const POST = Post.documentModel.global.id;

async function findProbe(): Promise<string | undefined> {
  const { key } = switchboard().host;
  const parentId = await systemDrive();
  for (const post of await findAll({ type: POST, parentId })) {
    const groups = groupsOf(post.state.auth.grants);
    if (groups && (await isOurs(post, postPolicy(key, groups), parentId))) {
      return post.header.id;
    }
  }
  return undefined;
}

async function createProbe(): Promise<string> {
  const { key } = switchboard().host;
  const driveId = await systemDrive();
  const about = { listed: false, driveId };
  // The member is there from the start: without the reactor's permissions, the
  // Switchboard couldn't add anyone.
  const group = await createDocument({
    ...about,
    type: groupDocumentType,
    policy: groupPolicy(key),
    global: {
      name: "Permission test",
      description: driveId,
      members: [MEMBER],
    },
  });
  const groups = { admins: group, editors: group, authors: group };
  const { global } = Post.utils.createDocument().state;
  return createDocument({
    ...about,
    type: POST,
    policy: postPolicy(key, groups),
    global: { ...global, driveId },
  });
}
