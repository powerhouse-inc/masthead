/**
 * LinkedIn's interface, read on 2026-12-25:
 * - https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api
 * - https://learn.microsoft.com/en-us/linkedin/marketing/versioning
 * - https://learn.microsoft.com/en-us/linkedin/consumer/integrations/self-serve/sign-in-with-linkedin-v2
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import {
  type Answer,
  checkAnswer,
  type PlatformAnswers,
  request,
} from "../../shared/http.js";

/** LinkedIn keeps a version for at least a year. Raise it before November 2027. */
const VERSION = "202611";

export const LINKEDIN: PlatformAnswers = {
  name: "LinkedIn",
  reason: ({ json }) => (json as { message?: unknown } | null)?.message,
  signInAdvice:
    "A sign-in lasts 60 days. Open the connection and sign in to LinkedIn again.",
  // "Content is a duplicate of urn:li:share:…" is about a post that is online.
  mayBeOnline: ({ text }) => /duplicate/i.test(text),
};

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** One request to LinkedIn. Throws unless LinkedIn accepted it. */
export async function call(
  token: string,
  options: {
    method: "GET" | "POST";
    /** From `/rest/` on it is the interface with versions. */
    path: string;
    json?: unknown;
    timeoutMs: number;
    /** A status that doesn't throw, although it is a refusal. */
    alsoTake?: number;
  },
): Promise<Answer> {
  const { method, path, json, timeoutMs, alsoTake } = options;
  const answer = await request({
    method,
    url: `https://api.linkedin.com${path}`,
    headers: {
      ...bearer(token),
      ...(path.startsWith("/rest/") && {
        "LinkedIn-Version": VERSION,
        "X-Restli-Protocol-Version": "2.0.0",
      }),
    },
    json,
    timeoutMs,
  });
  if (answer.status === 426) {
    throw new PostRefused(
      `LinkedIn has switched off version ${VERSION} of its interface. Nothing was posted. Update Masthead.`,
    );
  }
  if (answer.status !== alsoTake) checkAnswer(answer, LINKEDIN);
  return answer;
}

/** Whose sign-in it is. */
export async function memberOf(token: string) {
  const { json } = await call(token, {
    method: "GET",
    path: "/v2/userinfo",
    timeoutMs: 10_000,
  });
  const { sub, name } = (json ?? {}) as { sub?: unknown; name?: unknown };
  if (typeof sub !== "string" || typeof name !== "string") {
    throw new Unclear("LinkedIn's answer about your profile can't be read.");
  }
  // Names aren't unique, and the app has to tell one account from another.
  return { urn: `urn:li:person:${sub}`, name: `${name} (${sub})` };
}
