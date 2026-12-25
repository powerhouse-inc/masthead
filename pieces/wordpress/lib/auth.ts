import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { checkAnswer, typedAddress } from "../../shared/http.js";
import { connect, WORDPRESS, type WordPressSignIn } from "./api.js";

interface Me {
  name?: unknown;
  capabilities?: Record<string, unknown>;
}

async function meOf(signIn: WordPressSignIn): Promise<Me> {
  const api = await connect(signIn);
  const answer = await api("GET", {
    route: "wp/v2/users/me",
    query: { context: "edit" },
  });
  checkAnswer(answer, WORDPRESS);
  const me = answer.json as Me | null;
  if (typeof me?.name !== "string") {
    throw new PostRefused(
      "This doesn't answer as a WordPress site does. Check the address.",
    );
  }
  return me;
}

/** Posting needs both; tags need no more. */
async function checkRights(signIn: WordPressSignIn) {
  const { capabilities } = await meOf(signIn);
  if (!capabilities?.publish_posts || !capabilities.upload_files) {
    throw new PostRefused(
      "This user may not publish posts with images. In WordPress, open Users, choose the user and set the role to Author or higher.",
    );
  }
}

const props = {
  address: Property.ShortText({
    displayName: "Site address",
    description:
      "The front page of your site, starting with https://, such as https://example.com.",
    required: true,
  }),
  username: Property.ShortText({
    displayName: "User name",
    description:
      "The name you sign in to WordPress with. A user with the role Author is enough.",
    required: true,
  }),
  applicationPassword: PieceAuth.SecretText({
    displayName: "Application password",
    description: "Not your own password. Its spaces may stay.",
    required: true,
  }),
  firstPublishedLine: Property.Checkbox({
    displayName: "End a copy with “First published at …”",
    description:
      "WordPress itself can't tell search engines where a post appeared first.",
    required: false,
    defaultValue: true,
  }),
};

export const wordpressAuth = PieceAuth.CustomAuth({
  description:
    "You make an application password in WordPress. Sign in to your site's admin pages, open Users, then Profile, and scroll to Application Passwords. Enter Masthead as the name, press Add New Application Password and copy the password shown. It works only for sites on https.",
  required: true,
  props,
  ...connectionChecks<WordPressSignIn>({
    props,
    check: checkRights,
    account: async (signIn) => {
      const { name } = await meOf(signIn);
      return `${String(name)} on ${typedAddress(signIn.address).host}`;
    },
  }),
});
