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
    description: "With https:// at the start.",
    required: true,
  }),
  username: Property.ShortText({
    displayName: "User name",
    description:
      "The name you sign in to WordPress with. Posts appear under this user.",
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
    "Masthead publishes as a user of your site. That is free with your own WordPress site. On WordPress.com, it works only on plans that allow plugins. 1. Sign in to your site's admin pages as the user who is to publish. The role has to be Author or higher. 2. Open Users, then Profile, and scroll to Application Passwords. They work only for sites on https. 3. Enter Masthead as the name and press Add New Application Password. 4. Copy the password that is shown into this form. 5. Enter the address of your site's front page, such as https://example.com, and the name you sign in with.",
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
