/**
 * The AT Protocol's HTTP interface, read on 2026-12-25:
 * - https://bsky.network/docs/advanced-guides/posts
 * - https://bsky.network/docs/advanced-guides/resolving-identities
 * - https://atproto.com/specs/did and https://atproto.com/specs/xrpc
 * - https://bsky.network/docs/advanced-guides/rate-limits
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import {
  type Answer,
  checkAnswer,
  type PlatformAnswers,
  request,
  serverAddress,
} from "../../shared/http.js";

export interface BlueskySignIn {
  handle: string;
  appPassword: string;
  service?: string;
  language?: string;
}

/** Answers names without an account, so it needs no sign-in. */
const RESOLVER = "https://public.api.bsky.app";
const DIRECTORY = "https://plc.directory";

type Json = Record<string, unknown> | null | undefined;
export const jsonOf = (answer: Answer) => answer.json as Json;

/** A session's tokens look like this, and a server may quote one back. */
const TOKEN = /eyJ[\w-]+(?:\.[\w-]+)*/g;

const messageOf = (answer: Answer) => {
  const json = jsonOf(answer);
  const said = json?.message ?? json?.error;
  return typeof said === "string" ? said.replace(TOKEN, "…") : undefined;
};

export const BLUESKY: PlatformAnswers = {
  name: "Bluesky",
  reason: messageOf,
  signInAdvice:
    "Check the handle, or make a new app password and connect again.",
  /** `RateLimit-Reset` is the time at which posting is possible again. */
  retryAfter: ({ headers }) => {
    const reset = Number(headers["ratelimit-reset"]);
    return reset ? reset - Date.now() / 1000 : undefined;
  },
  // The record key was taken: an earlier request made the post.
  mayBeOnline: (answer) =>
    /already (?:a value|exists)/i.test(messageOf(answer) ?? ""),
};

// The two look-ups and the sign-in stay under the engine's 30 seconds, which a
// connection check has.
async function lookUp(url: string) {
  const answer = await request({ method: "GET", url, timeoutMs: 6000 });
  checkAnswer(answer, BLUESKY);
  return jsonOf(answer);
}

/** The server that keeps a person's posts, as their handle leads to it. */
async function serverOf(handle: string): Promise<string> {
  const query = new URLSearchParams({ handle });
  const resolved = await lookUp(
    `${RESOLVER}/xrpc/com.atproto.identity.resolveHandle?${query}`,
  );
  const did = String(resolved?.did);
  const web = /^did:web:([^:/?#%]+)$/.exec(did)?.[1];
  if (!web && !/^did:plc:[a-z0-9]+$/.test(did)) {
    throw new PostRefused(
      "Masthead can't find the server of this handle. Enter your server's address as the service address.",
    );
  }
  const document = await lookUp(
    web ? `https://${web}/.well-known/did.json` : `${DIRECTORY}/${did}`,
  );
  // The handle's domain says which account it is, and the account's document
  // must say the same: https://atproto.com/specs/handle#handle-resolution
  const names = document?.alsoKnownAs;
  const isNamed =
    Array.isArray(names) &&
    names.some((name) => String(name).toLowerCase() === `at://${handle}`);
  if (!isNamed) {
    throw new PostRefused(
      "The account behind this handle doesn't name it. Check that the handle is typed exactly as on your profile.",
    );
  }
  const services = (document?.service ?? []) as {
    id?: string;
    serviceEndpoint?: unknown;
  }[];
  const server = services.find(({ id }) => id?.endsWith("#atproto_pds"));
  if (typeof server?.serviceEndpoint !== "string") {
    throw new PostRefused(
      "Masthead can't find the server of this handle. Enter your server's address as the service address.",
    );
  }
  return serverAddress(server.serviceEndpoint);
}

export interface Session {
  /** The server's address. */
  server: string;
  did: string;
  /** The handle as it is now. */
  handle: string;
  headers: Record<string, string>;
}

/** An app password, as Bluesky makes it. */
const APP_PASSWORD = /^[a-z0-9]{4}(?:-[a-z0-9]{4}){3}$/i;

/** Signs in. Posts nothing. */
export async function signIn(auth: BlueskySignIn): Promise<Session> {
  const handle = auth.handle.trim().replace(/^@/, "").toLowerCase();
  const password = auth.appPassword.trim();
  // The account's own password would open everything.
  if (!APP_PASSWORD.test(password)) {
    throw new PostRefused(
      "Enter an app password, not the account's own password. It looks like abcd-efgh-ijkl-mnop.",
    );
  }
  const given = auth.service?.trim();
  if (!given && !handle.includes(".")) {
    throw new PostRefused("Enter your whole handle, such as name.bsky.social.");
  }
  const server = given ? serverAddress(given) : await serverOf(handle);
  const answer = await request({
    method: "POST",
    url: `${server}/xrpc/com.atproto.server.createSession`,
    json: { identifier: handle, password },
    timeoutMs: 12_000,
  });
  checkAnswer(answer, BLUESKY);
  const session = jsonOf(answer);
  const { did, accessJwt, active } = session ?? {};
  if (typeof did !== "string" || typeof accessJwt !== "string") {
    throw new Unclear("Bluesky's answer to the sign-in can't be read.");
  }
  if (active === false) {
    throw new PostRefused(
      "This account is deactivated or suspended. Nothing was posted. Look at the account in Bluesky.",
    );
  }
  const current = session?.handle;
  return {
    server,
    did,
    handle:
      typeof current === "string" && current !== "handle.invalid"
        ? current
        : handle,
    headers: { Authorization: `Bearer ${accessJwt}` },
  };
}
