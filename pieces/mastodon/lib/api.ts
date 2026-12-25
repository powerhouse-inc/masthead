/**
 * Mastodon's API, read on 2026-12-25:
 * - https://docs.joinmastodon.org/methods/statuses/#create
 * - https://docs.joinmastodon.org/methods/media/#v2
 * - https://docs.joinmastodon.org/api/rate-limits/
 */
import { type PlatformAnswers, typedAddress } from "../../shared/http.js";

export interface MastodonSignIn {
  address: string;
  accessToken: string;
}

const errorOf = (json: unknown) => (json as { error?: unknown } | null)?.error;

export const MASTODON: PlatformAnswers = {
  name: "Mastodon",
  reason: ({ json }) => errorOf(json),
  /** `X-RateLimit-Reset` is the time at which posting is possible again. */
  retryAfter: ({ headers }) => {
    const reset = Date.parse(String(headers["x-ratelimit-reset"]));
    return Number.isNaN(reset) ? undefined : (reset - Date.now()) / 1000;
  },
  // Mastodon saves a post first and its hashtags after that, and this error can
  // come from the second step (`postprocess_status!` in post_status_service.rb).
  mayBeOnline: ({ json }) => errorOf(json) === "Duplicate record",
};

/** The server, whatever page of it was pasted, and the header to sign in. */
export function access({ address, accessToken }: MastodonSignIn) {
  return {
    server: typedAddress(address).origin,
    headers: { Authorization: `Bearer ${accessToken.trim()}` },
  };
}
