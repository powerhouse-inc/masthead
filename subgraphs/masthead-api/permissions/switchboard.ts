/**
 * What the API needs to know of the Switchboard it runs in, and gets from two
 * sides: a processor is told the Switchboard's key and gets a client that works
 * without a request, a subgraph gets the permission tables. Both hand them over
 * with `introduce`.
 */
import type {
  IDocumentIndexer,
  IDocumentView,
  IReactorClient,
} from "@powerhousedao/reactor";
import type {
  DocumentPermissionService,
  IAuthorizationService,
} from "@powerhousedao/reactor-api";
import { base58Decode } from "@powerhousedao/shared/document-model";
import type { ProcessorHostInfo } from "@powerhousedao/shared/processors";
import { ECDH } from "node:crypto";

export interface Switchboard {
  /** Its `did:key`, and the address it is signed in with, as they are now. */
  host: Pick<ProcessorHostInfo, "key" | "address">;
  /** Reads and writes as the Switchboard, also outside a request. */
  client: Pick<IReactorClient, "read" | "write">;
  /** What hangs under what. The client's own methods for it know slugs, too. */
  relations: Pick<IDocumentIndexer, "getIncoming" | "getOutgoing">;
  /** The documents by id only, also those that are deleted. */
  view: Pick<IDocumentView, "get">;
  authorization: IAuthorizationService;
  /** Only where the Switchboard decides access per document. */
  permissions?: DocumentPermissionService;
  /** Whether its reactor enforces the policies in documents. */
  isEnforcing: boolean;
}

interface Holder {
  parts: Partial<Switchboard>;
  waiting: (() => void)[];
}

/** Kept on `globalThis`: processors and subgraphs may be separate bundles. */
const KEY = Symbol.for("masthead.switchboard");
const global = globalThis as { [KEY]?: Holder };
const holder = (global[KEY] ??= { parts: {}, waiting: [] });

const complete = (parts: Partial<Switchboard>): parts is Switchboard =>
  Boolean(parts.host && parts.client && parts.authorization);

/** Hands over what the caller knows of the Switchboard. */
export function introduce(parts: Partial<Switchboard>): void {
  Object.assign(holder.parts, parts);
  if (complete(holder.parts)) {
    for (const go of holder.waiting.splice(0)) go();
  }
}

/**
 * Whether the reactor enforces policies. Where it doesn't, documents are made
 * without: the permission tables keep others out, and the API alone goes by the
 * roles. The test at the start finds it out, before anything is made.
 */
export const isEnforcing = (): boolean => holder.parts.isEnforcing ?? true;

/** What is known so far. */
export const introduced = (): Partial<Switchboard> => holder.parts;

/** How long the Switchboard gets to load its processors and subgraphs. */
export const PATIENCE_MS = 30_000;
const since = Date.now();

/** Says who hasn't introduced the Switchboard yet, and what to do about it. */
export function whatIsAbsent(): string | undefined {
  const { parts } = holder;
  if (complete(parts)) return undefined;
  if (Date.now() - since < PATIENCE_MS) {
    return "Masthead is starting. Try again in a moment.";
  }
  if (!parts.authorization) {
    return "Masthead's API didn't load. Look for masthead-api in the Switchboard's log, and restart it.";
  }
  if (!parts.client) {
    return "Masthead's processor didn't load, and the API needs it. Look for post-index in the Switchboard's log, and restart it.";
  }
  return "The Switchboard has no key of its own. Run `ph login` in its folder, and restart it.";
}

/** Resolves once both sides have handed over what they know. */
export const isIntroduced = (): Promise<void> =>
  complete(holder.parts)
    ? Promise.resolve()
    : new Promise((go) => holder.waiting.push(go));

const LOOK_AGAIN_MS = 5_000;

/** Resolves once somebody has signed the Switchboard in, also while it runs. */
export async function isSignedIn(): Promise<void> {
  while (!holder.parts.host?.address) {
    await new Promise<void>((go) => {
      setTimeout(go, LOOK_AGAIN_MS).unref();
    });
  }
}

/**
 * The Switchboard, with its permission tables. `enforcement` has found both
 * before anything else gets to run, so their absence is a mistake here.
 */
export function switchboard(): Switchboard & {
  permissions: DocumentPermissionService;
} {
  const { parts } = holder;
  if (!complete(parts) || !parts.permissions) {
    throw new Error("The Switchboard's permissions aren't known here");
  }
  return { ...parts, permissions: parts.permissions };
}

/** The public key that a `did:key` spells, as a document's header holds it. */
export function publicKeyOf(did: string): JsonWebKey {
  const bytes = base58Decode(did.replace(/^did:key:z/, ""));
  // Two bytes say that it is a P-256 key; a compressed point follows.
  if (bytes?.length !== 35 || bytes[0] !== 0x80 || bytes[1] !== 0x24) {
    throw new Error("The Switchboard's key isn't a P-256 key");
  }
  const point = ECDH.convertKey(
    bytes.subarray(2),
    "prime256v1",
    undefined,
    undefined,
    "uncompressed",
  ) as Buffer;
  return {
    kty: "EC",
    crv: "P-256",
    x: point.subarray(1, 33).toString("base64url"),
    y: point.subarray(33).toString("base64url"),
  };
}
