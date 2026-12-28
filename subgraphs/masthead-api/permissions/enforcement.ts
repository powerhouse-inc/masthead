/**
 * Whether Masthead can run on the Switchboard: people sign in, and the
 * permission tables say who gets at a document. If the reactor enforces the
 * policies in documents as well, it has to do it completely: they would look
 * protected otherwise, and wouldn't be.
 */
import {
  AuthorizationPolicy,
  type BaseSubgraph,
  type SchemaBuilder,
} from "@powerhousedao/reactor-api";
import { groupDocumentType } from "@powerhousedao/shared/document-model";
import { Post } from "../../../document-models/post/index.js";
import { logFailure, problem } from "../errors.js";
import { makeDocument, remember, remembered } from "./create.js";
import { formerKeys } from "./find.js";
import { withOwnId } from "./own-id.js";
import { policyOf } from "./policy.js";
import {
  introduce,
  introduced,
  isEnforcing,
  switchboard,
  whatIsAbsent,
} from "./switchboard.js";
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
  "The reactor's permissions are on in part only. Turn on all of them: set documentDecisions, authEnforcement, authGroups and authConditions to true in connect.reactor.featureFlags of powerhouse.config.json. Without that file, set REACTOR_DOCUMENT_DECISIONS, REACTOR_AUTH_ENFORCEMENT, REACTOR_AUTH_GROUPS and REACTOR_AUTH_CONDITIONS to true on the Switchboard. Then restart it.";
const NO_ANSWER =
  "The Switchboard couldn't test its permissions. Look at its log for the reason, and restart it.";
const NOT_TESTED =
  "Masthead hasn't tested the Switchboard's permissions yet. Try again in a moment. If that doesn't help, restart it.";

/** The former keys that whoever runs the Switchboard has given up. */
const LOST_KEYS = "MASTHEAD_LOST_KEYS";

const otherKey = (keys: string) =>
  `The publications on this Switchboard belong to another key of it, ${keys}, and only that key can change them. Put that key back, as .ph/.keypair.json in the Switchboard's folder or in PH_RENOWN_PRIVATE_KEY, and restart the Switchboard. If it is lost, nobody can work on them again. To go on without them, set ${LOST_KEYS}=${keys} and restart it.`;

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
  // Only policies name an address. Without them, its key is enough.
  if (!host?.address && isEnforcing()) missing.push(IDENTITY);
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

/** Whether Masthead can run here, or what is missing. */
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

/** Refuses the call where Masthead can't run. */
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
    await askTheReactor();
    // Before anything is made with a key that is there by mistake.
    const former = await missingKeys();
    if (former.length > 0) return otherKey(former.join(","));
    if (!isEnforcing()) {
      // The index waits for it. There is nothing else to test.
      await systemDrive();
      return undefined;
    }
    const ask = (id: string) =>
      switchboard().client.write.evaluateActions(
        id,
        "main",
        [comment(MEMBER), comment(SOMEBODY_ELSE)],
        { address: MEMBER, key: "did:key:probe" },
      );
    const probeId = (await remembered(PROBE)) ?? (await createProbe());
    const { evaluations } = await withOwnId(() => ask(probeId), "readable");
    const [own, forged] = evaluations.map(({ decision }) => decision);
    return own === "allow" && forged === "deny" ? undefined : FLAGS;
  } catch (error) {
    logFailure("The permissions couldn't be tested", error);
    return NO_ANSWER;
  }
}

/** The keys of older publications, but for those that are lost. */
async function missingKeys(): Promise<string[]> {
  const lost = (process.env[LOST_KEYS] ?? "")
    .split(",")
    .map((key) => key.trim().toLowerCase());
  return (await formerKeys()).filter(
    (key) => !lost.includes(key.toLowerCase()),
  );
}

/**
 * Finds out whether the reactor goes by policies at all, without creating
 * anything. One that doesn't says so before it looks for the document.
 */
export async function askTheReactor(): Promise<void> {
  try {
    await introduced().client?.write.evaluateActions("masthead", "main", []);
    introduce({ isEnforcing: true });
  } catch (error) {
    const isOff =
      error instanceof Error && error.name === "AuthEnforcementDisabledError";
    introduce({ isEnforcing: !isOff });
  }
}

/** Made once for all starts, whatever its policy says today. */
const PROBE = "probe";

async function createProbe(): Promise<string> {
  const { key } = switchboard().host;
  const driveId = await systemDrive();
  // The member is there from the start: without the reactor's permissions, the
  // Switchboard couldn't add anyone. Nor could it give them a place in the
  // drive, and nobody looks for them there.
  const group = await makeDocument({
    type: groupDocumentType,
    policy: policyOf(groupDocumentType, key),
    global: {
      name: "Permission test",
      description: driveId,
      members: [MEMBER],
    },
    driveId,
  });
  const groups = { admins: group, editors: group, authors: group };
  const { global } = Post.utils.createDocument().state;
  const probeId = await makeDocument({
    type: Post.documentModel.global.id,
    policy: policyOf(Post.documentModel.global.id, key, groups),
    global: { ...global, driveId },
    driveId,
    isTest: true,
  });
  await remember(probeId, PROBE);
  return probeId;
}
