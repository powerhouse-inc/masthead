import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { checkAnswer } from "../../shared/http.js";
import { connect, GHOST, type GhostSignIn } from "./api.js";

async function get(signIn: GhostSignIn, path: string) {
  const answer = await connect(signIn)("GET", path);
  checkAnswer(answer, GHOST);
  return answer.json as {
    posts?: unknown;
    site?: { title?: unknown };
  } | null;
}

/** A key of an integration that may read posts may also write them. */
async function checkKey(signIn: GhostSignIn) {
  const body = await get(signIn, "posts/?limit=1&fields=id");
  if (!Array.isArray(body?.posts)) {
    throw new PostRefused(
      "This doesn't answer as a Ghost site does. Enter the API URL of your integration.",
    );
  }
}

const props = {
  address: Property.ShortText({
    displayName: "API URL",
    description:
      "The API URL of your integration, such as https://example.ghost.io.",
    required: true,
  }),
  adminKey: PieceAuth.SecretText({
    displayName: "Admin API key",
    description:
      "The longer key with a colon in it, not the Content API key. It lets Masthead write posts and upload images.",
    required: true,
  }),
};

export const ghostAuth = PieceAuth.CustomAuth({
  description:
    "You make the key in Ghost. In Ghost Admin, open Settings, then Integrations, and press Add custom integration. Name it Masthead. Then copy the Admin API key and the API URL shown there.",
  required: true,
  props,
  ...connectionChecks<GhostSignIn>({
    props,
    check: checkKey,
    account: async (signIn) => {
      const { site } = (await get(signIn, "site/")) ?? {};
      return typeof site?.title === "string" ? site.title : "";
    },
  }),
});
