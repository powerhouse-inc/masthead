import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { MAX_LENGTH } from "../../../integrations/mastodon/limits.js";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { checkAnswer, request } from "../../shared/http.js";
import { access, MASTODON, type MastodonSignIn } from "./api.js";

/** One of each row is enough. */
const SCOPES = [
  ["profile", "read", "read:accounts"],
  ["write", "write:statuses"],
  ["write", "write:media"],
];

/** The three checks together stay under the engine's 30 seconds. */
function get(signIn: MastodonSignIn, path: string) {
  const { server, headers } = access(signIn);
  return request({
    method: "GET",
    url: server + path,
    headers,
    timeoutMs: 8000,
  });
}

/** https://docs.joinmastodon.org/methods/instance/#v2 */
async function instanceOf(signIn: MastodonSignIn) {
  const answer = await get(signIn, "/api/v2/instance");
  if (answer.status !== 404) checkAnswer(answer, MASTODON);
  const instance = answer.json as {
    domain?: string;
    configuration?: { statuses?: { max_characters?: number } };
  } | null;
  const limit = instance?.configuration?.statuses?.max_characters;
  if (typeof limit !== "number") {
    throw new PostRefused(
      "This isn't a Mastodon server, or one older than version 4. Check the address.",
    );
  }
  return { domain: instance?.domain, limit };
}

/** https://docs.joinmastodon.org/methods/accounts/#verify_credentials */
async function accountOf(signIn: MastodonSignIn) {
  const answer = await get(signIn, "/api/v1/accounts/verify_credentials");
  checkAnswer(answer, MASTODON);
  return answer.json as { username: string };
}

/**
 * Whether the token may post. Servers older than 4.3 don't say.
 * https://docs.joinmastodon.org/methods/apps/#verify_credentials
 */
async function checkScopes(signIn: MastodonSignIn) {
  const { json } = await get(signIn, "/api/v1/apps/verify_credentials");
  const scopes = (json as { scopes?: unknown } | null)?.scopes;
  if (!Array.isArray(scopes)) return;
  if (!SCOPES.every((row) => row.some((scope) => scopes.includes(scope)))) {
    throw new PostRefused(
      "This access token may not post. In Mastodon, open Preferences, Development and your application, tick profile, write:statuses and write:media, and save. Then copy the new access token.",
    );
  }
}

const props = {
  address: Property.ShortText({
    displayName: "Server address",
    description: "Where you use Mastodon in the browser.",
    required: true,
  }),
  accessToken: PieceAuth.SecretText({
    displayName: "Access token",
    description: "It lets Masthead post in your name. Nobody else sees it.",
    required: true,
  }),
  visibility: Property.StaticDropdown({
    displayName: "Who sees the posts",
    required: false,
    defaultValue: "public",
    options: {
      options: [
        { label: "Everyone", value: "public" },
        { label: "Everyone, but not in public feeds", value: "unlisted" },
        { label: "Followers only", value: "private" },
      ],
    },
  }),
};

export const mastodonAuth = PieceAuth.CustomAuth({
  description:
    "Masthead posts with an access token that you make yourself. That is free. 1. Open your Mastodon server in the browser, open Preferences, then Development, and press New application. 2. Enter Masthead as its name. 3. Tick profile, write:statuses and write:media, and submit. 4. Open the application and copy “Your access token” into this form. 5. Enter the address of your server, such as https://mastodon.social.",
  required: true,
  props,
  ...connectionChecks<MastodonSignIn>({
    props,
    check: async (signIn) => {
      const { limit } = await instanceOf(signIn);
      if (limit < MAX_LENGTH) {
        throw new PostRefused(
          `This server takes only ${limit} characters per post, and Masthead plans with ${MAX_LENGTH}. Use an account on another server.`,
        );
      }
      await checkScopes(signIn);
      await accountOf(signIn);
    },
    account: async (signIn) => {
      const { username } = await accountOf(signIn);
      const { domain } = await instanceOf(signIn);
      return `@${username}@${domain ?? new URL(access(signIn).server).host}`;
    },
  }),
});
