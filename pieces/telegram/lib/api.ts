/**
 * Telegram's Bot API, read on 2026-12-25: https://core.telegram.org/bots/api
 */
import { PostRefused, Unclear } from "../../shared/errors.js";
import {
  type Answer,
  checkAnswer,
  type PlatformAnswers,
  request,
} from "../../shared/http.js";

export interface TelegramSignIn {
  botToken: string;
  chat: string;
}

interface Body {
  ok?: unknown;
  result?: unknown;
  description?: unknown;
  parameters?: { retry_after?: unknown };
}

const bodyOf = ({ json }: Answer) => (json ?? {}) as Body;

export const TELEGRAM: PlatformAnswers = {
  name: "Telegram",
  reason: (answer) => bodyOf(answer).description,
  signInAdvice: "Copy the bot token from @BotFather again and connect.",
  retryAfter: (answer) => {
    const seconds = bodyOf(answer).parameters?.retry_after;
    return typeof seconds === "number" ? seconds : undefined;
  },
};

/** A chat's `@name` or number, also from its t.me address. */
export function chatOf(typed: string): string {
  const text = typed
    .trim()
    .replace(/^(?:https:\/\/)?t\.me\//i, "")
    .replace(/\/$/, "");
  if (/^-?\d+$/.test(text)) return text;
  const name = text.replace(/^@/, "");
  if (!/^[A-Za-z]\w{3,31}$/.test(name)) {
    throw new PostRefused(
      "Enter the chat as @name, or as its number, such as -1001234567890.",
    );
  }
  return `@${name}`;
}

/** The address of one of the Bot API's methods. It holds the token. */
export function methodUrl(
  { botToken }: TelegramSignIn,
  method: string,
): string {
  const token = botToken.trim();
  if (!/^\d+:[\w-]+$/.test(token)) {
    throw new PostRefused(
      "Enter the bot token as @BotFather shows it, such as 123456:ABC-def.",
    );
  }
  return `https://api.telegram.org/bot${token}/${method}`;
}

/** Asks Telegram something. Posts nothing. */
export async function ask(
  auth: TelegramSignIn,
  method: "getMe" | "getChat" | "getChatMember",
  params: Record<string, string> = {},
): Promise<unknown> {
  const answer = await request({
    method: "GET",
    url: `${methodUrl(auth, method)}?${new URLSearchParams(params)}`,
    timeoutMs: 8000,
  });
  checkAnswer(answer, TELEGRAM);
  const { ok, result } = bodyOf(answer);
  if (ok !== true) throw new Unclear("Telegram's answer can't be read.");
  return result;
}

/** A message as sent, of which only these are used. */
export interface Message {
  message_id?: unknown;
  chat?: { type?: unknown; username?: unknown };
}

export const messageOf = (answer: Answer): Message | undefined => {
  const { ok, result } = bodyOf(answer);
  return ok === true ? (result as Message | undefined) : undefined;
};
