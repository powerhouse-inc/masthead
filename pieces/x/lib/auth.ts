import {
  OAuth2AuthorizationMethod,
  PieceAuth,
  Property,
} from "@powerhousedao/pieces-framework";
import { LONG_LENGTH, MAX_LENGTH } from "../../../integrations/x/limits.js";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { userNameOf } from "./api.js";

/** What the engine hands over, as far as the checks need it. */
interface XSignIn {
  access_token: string;
  data: { scope?: unknown };
}

/**
 * `media` was called `media.write` before. `offline.access` lets the engine
 * renew the sign-in, which ends after two hours without it.
 * https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code
 */
const SCOPES = [
  "tweet.read",
  "tweet.write",
  "users.read",
  "media",
  "offline.access",
];

async function check({ access_token, data }: XSignIn) {
  if (typeof data.scope === "string") {
    const granted = data.scope
      .split(/\s+/)
      .map((scope) => (scope === "media.write" ? "media" : scope));
    const missing = SCOPES.filter((scope) => !granted.includes(scope));
    if (missing.length > 0) {
      throw new PostRefused(
        `This sign-in lacks permissions: ${missing.join(", ")}. Set your X app to Read and write, and sign in again.`,
      );
    }
  }
  await userNameOf(access_token);
}

const number = (value: number) => value.toLocaleString("en-GB");

/**
 * https://docs.x.com/fundamentals/developer-apps, read on 2026-12-25. OAuth
 * 1.0a, with its four keys, is closed to new apps and ends on 2027-03-31.
 */
export const xAuth = PieceAuth.OAuth2({
  description:
    "Masthead posts through a developer app of your own, and X charges for each post. 1. Open https://console.x.com, sign in and press Create App. 2. In the app's authentication settings, switch on OAuth 2.0 and choose the type Web App, which gives you a Client Secret. If X asks for permissions, choose Read and write. 3. As callback URL, add this connection's redirect address, letter by letter. It is your Switchboard's own address and ends with /oauth/callback; the query oauthRedirectUri shows it. 4. Buy credit in the console, or X refuses every post. 5. Under Keys and tokens, copy the OAuth 2.0 Client ID and Client Secret into this form. 6. Before you connect, make sure that this browser is signed in to X with the right account: Masthead then posts as that one.",
  required: true,
  authUrl: "https://x.com/i/oauth2/authorize",
  tokenUrl: "https://api.x.com/2/oauth2/token",
  scope: SCOPES,
  pkce: true,
  authorizationMethod: OAuth2AuthorizationMethod.HEADER,
  prompt: "omit",
  props: {
    longPosts: Property.StaticDropdown({
      displayName: "Longest post",
      description:
        "Only accounts with X Premium may post more than 280 characters.",
      required: false,
      defaultValue: "no",
      options: {
        options: [
          { label: `${number(MAX_LENGTH)} characters`, value: "no" },
          {
            label: `${number(LONG_LENGTH)} characters, with X Premium`,
            value: "yes",
          },
        ],
      },
    }),
  },
  ...connectionChecks<XSignIn>({
    props: {},
    check,
    account: async ({ access_token }) => `@${await userNameOf(access_token)}`,
  }),
});
