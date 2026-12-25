import { PieceAuth } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { memberOf } from "./api.js";

/** What the engine hands over, as far as the checks need it. */
interface LinkedInSignIn {
  access_token: string;
  data: { scope?: unknown };
}

const TO_POST = "w_member_social";

async function check({ access_token, data }: LinkedInSignIn) {
  // LinkedIn's page and its answers differ in how they separate the names.
  const { scope } = data;
  if (typeof scope === "string" && !scope.includes(TO_POST)) {
    throw new PostRefused(
      "This sign-in may not post. In your LinkedIn app, open Products and add “Share on LinkedIn”. Then sign in again.",
    );
  }
  await memberOf(access_token);
}

/**
 * https://learn.microsoft.com/en-us/linkedin/shared/authentication/authorization-code-flow
 * and, for the app and its page, https://www.linkedin.com/help/linkedin/answer/a1667239,
 * read on 2026-12-25.
 */
export const linkedinAuth = PieceAuth.OAuth2({
  description:
    "Masthead posts through a LinkedIn app of your own. 1. Open https://www.linkedin.com/developers/apps and press Create app. Enter any name, such as Masthead, and choose your LinkedIn page. An app needs one; if you have none, make a page first. 2. Open Products and add “Share on LinkedIn” and “Sign In with LinkedIn using OpenID Connect”. 3. Open Auth and add this connection's redirect address under the authorized redirect URLs. It is your Switchboard's own address and ends with /oauth/callback; the query oauthRedirectUri shows it. 4. Copy the Client ID and the Primary Client Secret from the same page into this form. Then connect, signed in to LinkedIn as the person who posts. The sign-in lasts 60 days.",
  required: true,
  authUrl: "https://www.linkedin.com/oauth/v2/authorization",
  tokenUrl: "https://www.linkedin.com/oauth/v2/accessToken",
  // `openid` and `profile` say whose profile it is.
  scope: ["openid", "profile", TO_POST],
  prompt: "omit",
  ...connectionChecks<LinkedInSignIn>({
    props: {},
    check,
    account: async ({ access_token }) => (await memberOf(access_token)).name,
  }),
});
