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
import { createDocument } from "./create.js";
import { groupPolicy, postPolicy } from "./policy.js";
import { introduced, switchboard, whatIsAbsent } from "./switchboard.js";
import { systemDrive } from "./system-drive.js";

export type Enforcement = { ok: true } | { ok: false; missing: string[] };

const SIGN_IN =
  "Turn on sign-in: set AUTH_ENABLED=true on the Switchboard, and restart it.";
const PERMISSIONS =
  "Turn on access per document: set DOCUMENT_PERMISSIONS_ENABLED=true on the Switchboard, and restart it.";
const IDENTITY =
  "Sign the Switchboard in: run `ph login` in its folder, and restart it.";
const UNVERIFIED =
  "Let the Switchboard check who signs in: take away SKIP_CREDENTIAL_VERIFICATION, and restart it. Until then anybody can sign in as anybody.";
const FLAGS =
  "Turn on the reactor's permissions: set documentDecisions, authEnforcement, authGroups and authConditions to true in connect.reactor.featureFlags of powerhouse.config.json. Without that file, set REACTOR_DOCUMENT_DECISIONS, REACTOR_AUTH_ENFORCEMENT, REACTOR_AUTH_GROUPS and REACTOR_AUTH_CONDITIONS to true on the Switchboard. Then restart it.";
const NO_ANSWER =
  "The Switchboard couldn't test its permissions. Look at its log for the reason, and restart it.";
const NOT_TESTED =
  "Masthead hasn't tested the Switchboard's permissions yet. Try again in a moment. If that doesn't help, restart it.";

/** Set by this project's own tests, which sign nobody in with Renown. */
const TESTS_WITHOUT_RENOWN = "MASTHEAD_TESTS_TRUST_ANY_SIGN_IN";

/** What the settings lack, as they are now. */
function missingSettings(): string[] {
  const { host, authorization } = introduced();
  const policy = authorization?.config.policy;
  const missing: string[] = [];
  if (policy === AuthorizationPolicy.OPEN) missing.push(SIGN_IN);
  if (policy !== AuthorizationPolicy.DOCUMENT_PERMISSIONS) {
    missing.push(PERMISSIONS);
  }
  if (!host?.address) missing.push(IDENTITY);
  // Powerhouse goes by exactly this value, too.
  if (
    process.env.SKIP_CREDENTIAL_VERIFICATION === "true" &&
    process.env[TESTS_WITHOUT_RENOWN] !== "true"
  ) {
    missing.push(UNVERIFIED);
  }
  return missing;
}

/** What the test of each reactor found missing, for as long as it runs. */
const tested = new WeakMap<object, Promise<string | undefined>>();

/**
 * Tests the reactor, once in the life of the Switchboard's process. Only this
 * creates anything for it, and it is for the start: nobody can cause it from
 * outside. The flags behind the answer can't change until the next start.
 */
export async function testPermissions(): Promise<void> {
  const { client } = introduced();
  if (!client || tested.has(client) || missingSettings().length > 0) return;
  const test = probe();
  tested.set(client, test);
  await test;
}

/** Tells whether the reactor does what the policies say, or what is missing. */
export async function enforcement(): Promise<Enforcement> {
  const absent = whatIsAbsent();
  if (absent) return { ok: false, missing: [absent] };
  const missing = missingSettings();
  if (missing.length === 0) {
    const { client } = introduced();
    const test = client && tested.get(client);
    const failure = test ? await test : NOT_TESTED;
    if (failure !== undefined) missing.push(failure);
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
    if (!(await isEnforcing())) return FLAGS;
    const { evaluations } = await switchboard().client.write.evaluateActions(
      (await findProbe()) ?? (await createProbe()),
      "main",
      [comment(MEMBER), comment(SOMEBODY_ELSE)],
      { address: MEMBER, key: "did:key:probe" },
    );
    const [own, forged] = evaluations.map(({ decision }) => decision);
    return own === "allow" && forged === "deny" ? undefined : FLAGS;
  } catch (error) {
    logFailure("The permissions couldn't be tested", error);
    return NO_ANSWER;
  }
}

/**
 * Whether the reactor goes by policies at all, without creating anything. One
 * that doesn't says so before it looks for the document.
 */
async function isEnforcing(): Promise<boolean> {
  try {
    await switchboard().client.write.evaluateActions("masthead", "main", []);
  } catch (error) {
    return !(
      error instanceof Error && error.name === "AuthEnforcementDisabledError"
    );
  }
  return true;
}

/**
 * The one that an earlier start has made, whatever its policy says today. Not by
 * a search: with some of the flags off, the reactor hides it from everyone.
 */
async function findProbe(): Promise<string | undefined> {
  const { host, permissions } = switchboard();
  const documents = await permissions.getUserDocuments(MEMBER);
  const isNoted = (by: string) => by === host.key.toLowerCase();
  return documents.find(({ grantedBy }) => isNoted(grantedBy))?.documentId;
}

async function createProbe(): Promise<string> {
  const {
    host: { key },
    permissions,
  } = switchboard();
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
  const probeId = await createDocument({
    ...about,
    type: Post.documentModel.global.id,
    policy: postPolicy(key, groups),
    global: { ...global, driveId },
  });
  // For `findProbe`. The member doesn't exist, so this lets nobody in.
  await permissions.grantPermission(probeId, MEMBER, "READ", key);
  return probeId;
}
