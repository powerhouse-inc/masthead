/**
 * Buttondown's API, read on 2026-12-25:
 * - https://docs.buttondown.com/api-authentication
 * - https://docs.buttondown.com/api-versioning
 * - https://docs.buttondown.com/api-emails-introduction
 * - https://docs.buttondown.com/api-subscribers-introduction
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import {
  type Answer,
  checkAnswer,
  type PlatformAnswers,
  request,
} from "../../shared/http.js";

/** Without it, each key has a version of its own. */
const VERSION = "2026-11-10";

export interface ButtondownSignIn {
  apiKey: string;
}

interface Refusal {
  code?: unknown;
  /** A text, or a list with what is wrong in each field. */
  detail?: unknown;
}

/** Another run is sending the same email, or has sent it. */
const MAY_BE_SENT = ["idempotency_key_in_use", "email_duplicate"];

const BUTTONDOWN: PlatformAnswers = {
  name: "Buttondown",
  reason: ({ json }) => {
    const detail = (json as Refusal | null)?.detail;
    if (!Array.isArray(detail)) return detail;
    return (detail as { loc?: unknown[]; msg?: string }[])
      .map(({ loc, msg }) => `${String(loc?.at(-1))}: ${msg}`)
      .join(". ");
  },
  signInAdvice:
    "Copy the API key again from Buttondown, under API, Keys, and enter it in the connection.",
  mayBeOnline: ({ json }) =>
    MAY_BE_SENT.includes(String((json as Refusal | null)?.code)),
};

/** One request to Buttondown. Throws unless Buttondown accepted it. */
export async function call(
  { apiKey }: ButtondownSignIn,
  options: {
    method: "GET" | "POST" | "PATCH";
    path: string;
    headers?: Record<string, string>;
    json?: unknown;
    timeoutMs?: number;
  },
): Promise<Answer> {
  const { method, path, headers, json, timeoutMs = 20_000 } = options;
  const answer = await request({
    method,
    url: `https://api.buttondown.com/v1${path}`,
    headers: {
      Authorization: `Token ${apiKey.trim()}`,
      "X-API-Version": VERSION,
      ...headers,
    },
    json,
    timeoutMs,
  });
  checkAnswer(answer, BUTTONDOWN);
  return answer;
}

/** The entries of a page of results. */
export function resultsOf<T>({ json }: Answer): T[] {
  const { results } = (json ?? {}) as { results?: unknown };
  if (!Array.isArray(results)) {
    throw new Unclear("Buttondown's answer can't be read. Nothing was sent.");
  }
  return results as T[];
}

export interface Newsletter {
  name: string;
  /** Only one newsletter has it. It is part of the archive's address. */
  username?: string;
  test_mode?: boolean;
  archive_visibility?: string;
  /** Only for the key that is this newsletter's primary one. */
  api_key?: string | null;
}

/** The newsletter that the key belongs to. */
export async function newsletterOf(
  signIn: ButtondownSignIn,
  timeoutMs?: number,
): Promise<Newsletter> {
  const answer = await call(signIn, {
    method: "GET",
    path: "/newsletters",
    timeoutMs,
  });
  const all = resultsOf<Newsletter>(answer);
  const own = all.find(({ api_key }) => api_key === signIn.apiKey.trim());
  const newsletter = own ?? all.at(0);
  if (!newsletter) {
    throw new PostRefused(
      "There is no newsletter for this API key. Check it in Buttondown, under API, Keys.",
    );
  }
  if (!own && all.length > 1) {
    throw new PostRefused(
      "This API key reaches more than one newsletter. Use the primary key of the one that Masthead should write to.",
    );
  }
  return newsletter;
}

/** https://docs.buttondown.com/test-mode */
export function checkTestMode({ test_mode }: Newsletter): void {
  if (!test_mode) return;
  throw new PostRefused(
    "Buttondown's test mode is on, so subscribers wouldn't get the email. Nothing was sent. Switch it off in Buttondown under Settings, Danger Zone.",
  );
}

/** Those whom Buttondown sends nothing. */
const GET_NOTHING = [
  "blocked",
  "complained",
  "removed",
  "unactivated",
  "undeliverable",
  "unsubscribed",
];

/** How many people get an email. */
export async function readersOf(
  signIn: ButtondownSignIn,
  timeoutMs?: number,
): Promise<number> {
  const without = new URLSearchParams(
    GET_NOTHING.map((type): [string, string] => ["-type", type]),
  );
  const { json } = await call(signIn, {
    method: "GET",
    path: `/subscribers?${without}`,
    timeoutMs,
  });
  const { count } = (json ?? {}) as { count?: unknown };
  if (typeof count !== "number") {
    throw new Unclear("Buttondown doesn't say how many subscribers there are.");
  }
  return count;
}
