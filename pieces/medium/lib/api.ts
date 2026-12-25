/**
 * Medium's old interface, read on 2026-12-25:
 * https://github.com/Medium/medium-api-docs, archived since 2023-03-02. Medium
 * gives out no new tokens.
 */
import {
  checkAnswer,
  type PlatformAnswers,
  request,
} from "../../shared/http.js";
import { Unclear } from "../../shared/errors.js";

/** An object, so that the tests can put their own server in its place. */
export const MEDIUM_API = { address: "https://api.medium.com" };

export interface MediumSignIn {
  token: string;
}

export const MEDIUM: PlatformAnswers = {
  name: "Medium",
  reason: ({ json }) =>
    (json as { errors?: { message?: unknown }[] } | null)?.errors?.[0]?.message,
  signInAdvice:
    "The integration token was revoked or is wrong. Medium gives out no new ones: use Medium's import instead.",
};

export const headersOf = ({ token }: MediumSignIn) => ({
  Authorization: `Bearer ${token.trim()}`,
});

export interface User {
  id: string;
  username: string;
  name?: string;
}

/** Whose token it is. */
export async function userOf(signIn: MediumSignIn): Promise<User> {
  const answer = await request({
    method: "GET",
    url: `${MEDIUM_API.address}/v1/me`,
    headers: headersOf(signIn),
    timeoutMs: 10_000,
  });
  checkAnswer(answer, MEDIUM);
  const user = (answer.json as { data?: Partial<User> } | null)?.data;
  if (typeof user?.id !== "string" || typeof user.username !== "string") {
    throw new Unclear("Medium's answer about the account can't be read.");
  }
  return user as User;
}
