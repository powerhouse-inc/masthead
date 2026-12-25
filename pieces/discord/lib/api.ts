/**
 * Discord's webhooks, read on 2026-12-25:
 * - https://docs.discord.com/developers/resources/webhook
 * - https://docs.discord.com/developers/topics/rate-limits
 */
import { PostRefused } from "../../shared/errors.js";
import {
  type Answer,
  checkAnswer,
  type PlatformAnswers,
  request,
  typedAddress,
} from "../../shared/http.js";

export interface DiscordSignIn {
  webhookUrl: string;
  allowEveryone?: boolean;
}

type Json = Record<string, unknown> | null | undefined;
export const jsonOf = (answer: Answer) => answer.json as Json;

export const DISCORD: PlatformAnswers = {
  name: "Discord",
  reason: (answer) => jsonOf(answer)?.message,
  signInAdvice: "Make a new webhook in Discord and connect with its address.",
  retryAfter: (answer) => {
    const seconds = jsonOf(answer)?.retry_after;
    return typeof seconds === "number" ? seconds : undefined;
  },
};

const WEBHOOK = /^\/api(?:\/v\d+)?\/webhooks\/\d+\/[\w-]+\/?$/;

/** The webhook's address, and the thread it names, if any. */
export function webhookOf({ webhookUrl }: DiscordSignIn) {
  const url = typedAddress(webhookUrl);
  if (!WEBHOOK.test(url.pathname)) {
    throw new PostRefused(
      "Enter the webhook's address as Discord copies it. It contains /api/webhooks/.",
    );
  }
  return {
    address: url.origin + url.pathname.replace(/\/$/, ""),
    thread: url.searchParams.get("thread_id"),
  };
}

/** What the webhook is, without posting. */
export async function webhookInfo(auth: DiscordSignIn) {
  const answer = await request({
    method: "GET",
    url: webhookOf(auth).address,
    timeoutMs: 10_000,
  });
  checkAnswer(answer, DISCORD);
  const info = jsonOf(answer);
  if (typeof info?.channel_id !== "string") {
    throw new PostRefused(
      "Discord doesn't say which channel this webhook posts to. Copy its address again.",
    );
  }
  return {
    guild: info.guild_id,
    name: typeof info.name === "string" ? info.name : "",
  };
}
