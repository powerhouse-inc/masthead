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
    description: "With https:// at the start, as Ghost shows it.",
    required: true,
  }),
  adminKey: PieceAuth.SecretText({
    displayName: "Admin API key",
    description: "It lets Masthead write posts and upload images.",
    required: true,
  }),
};

export const ghostAuth = PieceAuth.CustomAuth({
  description:
    "Masthead publishes with a key that you make in Ghost. On Ghost(Pro), that needs the Publisher plan or higher. 1. Open Ghost Admin, then Settings, then Integrations, and press Add custom integration. 2. Name it Masthead. 3. Copy the API URL that is shown there, such as https://example.ghost.io, into this form. 4. Copy the Admin API key as well. It is the longer one with a colon in it, not the Content API key.",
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
