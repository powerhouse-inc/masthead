/**
 * X's interface, read on 2026-12-25:
 * - https://docs.x.com/x-api/posts/create-post
 * - https://docs.x.com/x-api/users/get-my-user
 * - https://docs.x.com/x-api/fundamentals/response-codes-and-errors
 * - https://docs.x.com/x-api/fundamentals/rate-limits
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import {
  type Answer,
  checkAnswer,
  type PlatformAnswers,
  request,
  type RequestOptions,
} from "../../shared/http.js";

interface Problem {
  type?: unknown;
  title?: unknown;
  detail?: unknown;
}

const problemOf = ({ json }: Answer) => (json ?? {}) as Problem;
const typeOf = (answer: Answer) => String(problemOf(answer).type);

const X: PlatformAnswers = {
  name: "X",
  reason: (answer) => {
    const { title, detail } = problemOf(answer);
    return detail ?? title;
  },
  signInAdvice: "Open the connection and sign in to X again.",
  /** The time at which X takes requests again, in seconds. */
  retryAfter: ({ headers }) => {
    const reset = Number(headers["x-rate-limit-reset"] ?? NaN);
    return Number.isNaN(reset) ? undefined : reset - Date.now() / 1000;
  },
  // The key of this post was used before, so an earlier try reached X.
  mayBeOnline: (answer) => typeOf(answer).includes("/problems/idempotency-"),
};

/** One request to X. Throws unless X accepted it. */
export async function call(
  token: string,
  options: {
    method: "GET" | "POST";
    path: string;
    headers?: Record<string, string>;
    timeoutMs: number;
  } & Pick<RequestOptions, "json" | "form">,
): Promise<Answer> {
  const { path, headers, method, timeoutMs, json, form } = options;
  const answer = await request({
    method,
    url: `https://api.x.com${path}`,
    headers: { Authorization: `Bearer ${token}`, ...headers },
    timeoutMs,
    ...(form ? { form } : { json }),
  });
  const said = X.reason(answer);
  const words = typeof said === "string" ? said : "";
  if (
    answer.status === 402 ||
    /\/(?:credits-depleted|spend-cap-reached)$/.test(typeOf(answer))
  ) {
    throw new PostRefused(
      "There is no credit left for your X app, or its spending limit is reached. Nothing was posted. Add credit at https://console.x.com.",
      words,
    );
  }
  // X's documentation doesn't list this answer. Developers also report it for
  // posts that did go online.
  if (answer.status >= 400 && /duplicate content/i.test(answer.text)) {
    throw new Unclear(
      "X says that the same text was posted before. Look at the account: if this post is there, nothing is left to do. If it isn't, change the text.",
    );
  }
  checkAnswer(answer, X);
  return answer;
}

/** The account's name, without the `@`. */
export async function userNameOf(token: string): Promise<string> {
  const { json } = await call(token, {
    method: "GET",
    path: "/2/users/me",
    timeoutMs: 10_000,
  });
  const name = (json as { data?: { username?: unknown } } | null)?.data
    ?.username;
  if (typeof name !== "string" || !/^\w+$/.test(name)) {
    throw new Unclear("X's answer about your account can't be read.");
  }
  return name;
}
