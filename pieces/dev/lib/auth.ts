import { PieceAuth } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { DEV, DEV_API, type DevSignIn, headersOf } from "./api.js";

/** The one harmless request that says whose key it is. */
async function userOf(signIn: DevSignIn): Promise<string> {
  const answer = await request({
    method: "GET",
    url: `${DEV_API.address}/api/users/me`,
    headers: headersOf(signIn),
    timeoutMs: 10_000,
  });
  checkAnswer(answer, DEV);
  const name = (answer.json as { username?: unknown } | null)?.username;
  if (typeof name !== "string") {
    throw new PostRefused("DEV's answer can't be read. Try again later.");
  }
  return name;
}

const props = {
  apiKey: PieceAuth.SecretText({
    displayName: "API key",
    description:
      "It lets Masthead publish in your name. DEV has one kind of key, which can also edit your articles. You can revoke it at any time on the same page.",
    required: true,
  }),
};

export const devAuth = PieceAuth.CustomAuth({
  description:
    "Masthead publishes with a key that you make on DEV. That is free. 1. Sign in to dev.to and open https://dev.to/settings/extensions. 2. Scroll to “DEV Community API Keys”, enter Masthead as the description and press “Generate API Key”. 3. Copy the key that appears into this form.",
  required: true,
  props,
  ...connectionChecks<DevSignIn>({
    props,
    check: userOf,
    account: async (signIn) => `@${await userOf(signIn)} on DEV`,
  }),
});
