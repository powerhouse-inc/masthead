/**
 * DEV's API, which is Forem's, read on 2026-12-25:
 * - https://developers.forem.com/api/v1
 * - https://github.com/forem/forem/blob/main/app/controllers/concerns/api/articles_controller.rb
 * - https://github.com/forem/forem/blob/main/app/models/article.rb
 */
import type { PlatformAnswers } from "../../shared/http.js";

/** An object, so that the tests can put their own server in its place. */
export const DEV_API = {
  address: "https://dev.to",
  /** DEV takes one write a second with one key. */
  pauseMs: 1100,
};

export interface DevSignIn {
  apiKey: string;
}

export const headersOf = ({ apiKey }: DevSignIn) => ({
  accept: "application/vnd.forem.api-v1+json",
  "api-key": apiKey.trim(),
});

const errorOf = (json: unknown): string => {
  const error = (json as { error?: unknown } | null)?.error;
  return typeof error === "string" ? error : "";
};

/**
 * DEV takes one title once in five minutes and one canonical address once, so
 * it answers a repeated request with these errors: the article is there.
 */
const REPEATED =
  /already been used in the last five minutes|canonical url has already been taken/i;

export const DEV: PlatformAnswers = {
  name: "DEV",
  reason: ({ json }) => errorOf(json),
  signInAdvice: "Make a new API key on dev.to and connect again.",
  mayBeOnline: ({ json }) => REPEATED.test(errorOf(json)),
};
