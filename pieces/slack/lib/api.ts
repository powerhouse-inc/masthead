/**
 * Slack's Web API, read on 2026-12-25:
 * - https://docs.slack.dev/reference/methods/chat.postMessage, /files.getUploadURLExternal,
 *   /files.completeUploadExternal, /chat.getPermalink, /auth.test and
 *   /conversations.info
 * - https://docs.slack.dev/apis/web-api/rate-limits
 */
import {
  PostRefused,
  RateLimited,
  SignInExpired,
  Unclear,
} from "../../shared/errors.js";
import {
  type Answer,
  checkAnswer,
  type PlatformAnswers,
  request,
  type RequestOptions,
} from "../../shared/http.js";

export interface SlackSignIn {
  botToken: string;
  channel: string;
  allowEveryone?: boolean;
}

export const API = "https://slack.com/api";

type Json = Record<string, unknown> | null | undefined;
export const jsonOf = (answer: Answer) => answer.json as Json;

export const SLACK: PlatformAnswers = {
  name: "Slack",
  reason: (answer) => jsonOf(answer)?.error,
  signInAdvice: "Copy the bot token from your Slack app again and connect.",
};

const EXPIRED = new Set([
  "account_inactive",
  "invalid_auth",
  "not_authed",
  "token_expired",
  "token_revoked",
]);

/** What to do about an error that says that nothing was done. */
const INVITE = "In the channel, write /invite @ and your app's name.";
const REFUSED: Partial<Record<string, string>> = {
  channel_not_found: `Slack doesn't know this channel. Check its id. For a private channel: ${INVITE}`,
  invalid_channel: "Slack doesn't know this channel. Check its id.",
  not_in_channel: `The app isn't in the channel. ${INVITE}`,
  no_permission: `The app may not post there. ${INVITE}`,
  is_archived: "The channel is archived. Choose another one.",
  missing_scope:
    "The app lacks a permission. Add chat:write and files:write, install it again and copy the token.",
};
/** Others that say so, which need no advice of their own. */
const ALSO_REFUSED = new Set([
  "access_denied",
  "alt_txt_too_large",
  "blocked_file_type",
  "ekm_access_denied",
  "file_type_not_allowed",
  "file_upload_quota_exceeded",
  "file_upload_size_restricted",
  "file_uploads_disabled",
  "file_uploads_except_images_disabled",
  "invalid_arguments",
  "invalid_blocks",
  "invalid_blocks_format",
  "messages_tab_disabled",
  "msg_blocks_too_long",
  "msg_too_long",
  "no_text",
  "not_allowed_token_type",
  "org_login_required",
  "posting_to_channel_denied",
  "restricted_action",
  "restricted_action_read_only_channel",
  "restricted_action_thread_only_channel",
  "storage_limit_reached",
  "team_access_not_granted",
  "user_is_external_guest",
]);

/**
 * Slack says no with status 200 and `ok: false`. Only the errors listed say for
 * certain that nothing happened. Others, such as `internal_error`, don't: "some
 * aspect of the operation succeeded before the error was raised".
 */
export function checkSlack(answer: Answer): void {
  checkAnswer(answer, SLACK);
  const json = jsonOf(answer);
  if (json?.ok === true) return;
  const code = typeof json?.error === "string" ? json.error : "";
  if (EXPIRED.has(code)) {
    throw new SignInExpired(
      `Slack doesn't accept this sign-in. ${SLACK.signInAdvice}`,
      code,
    );
  }
  if (code === "ratelimited" || code === "rate_limited") {
    const seconds = Number(answer.headers["retry-after"]) || undefined;
    throw new RateLimited("Slack wants fewer requests.", seconds);
  }
  if (code === "message_limit_exceeded") {
    throw new RateLimited("The workspace has sent too many messages.");
  }
  const advice = REFUSED[code];
  if (advice !== undefined || ALSO_REFUSED.has(code)) {
    throw new PostRefused(advice ?? "Slack refused this.", code);
  }
  throw new Unclear("Slack couldn't say what it did.", code);
}

export const bearer = ({ botToken }: SlackSignIn) => ({
  Authorization: `Bearer ${botToken.trim()}`,
});

/** The channel's id, such as C0123ABCD. */
export function channelOf({ channel }: SlackSignIn): string {
  const id = channel.trim();
  if (!/^[CGD][A-Z0-9]{6,}$/.test(id)) {
    throw new PostRefused(
      "Enter the channel's id, such as C0123ABCD, not its name.",
    );
  }
  return id;
}

/** Calls a method and returns its answer, or throws what it means. */
export async function call(
  auth: SlackSignIn,
  method: string,
  options: Omit<RequestOptions, "url" | "headers" | "method"> & {
    method?: "GET" | "POST";
  },
): Promise<Answer> {
  const answer = await request({
    method: "POST",
    ...options,
    url: `${API}/${method}`,
    headers: bearer(auth),
  } as RequestOptions);
  checkSlack(answer);
  return answer;
}
