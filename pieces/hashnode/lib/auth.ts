import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { PostRefused } from "../../shared/errors.js";
import { graphql, type HashnodeSignIn, hostOf } from "./api.js";
import { blogOf } from "./blog.js";

interface Me {
  id?: unknown;
  username?: unknown;
  publications?: { edges?: { node?: { id?: unknown } }[] };
}

async function meOf(signIn: HashnodeSignIn, fields: string): Promise<Me> {
  const { me } = await graphql(signIn, `query { me { ${fields} } }`);
  return me ?? {};
}

/**
 * The token works, the blog is on the Pro plan, and the account may publish
 * there: it owns the blog, or is a member who is more than a contributor.
 */
async function checkBlog(signIn: HashnodeSignIn) {
  const me = await meOf(
    signIn,
    "id publications(first: 50) { edges { node { id } } }",
  );
  const blog = await blogOf(
    signIn,
    "id members(first: 100) { edges { node { role user { id } } } }",
  );
  if (me.publications?.edges?.some(({ node }) => node?.id === blog.id)) return;

  const member = blog.members?.edges?.find(
    ({ node }) => node?.user?.id === me.id,
  );
  if (!member) {
    throw new PostRefused(
      "This account isn't a member of that blog, or its membership is hidden. Check the blog's address.",
    );
  }
  if (String(member.node?.role).toUpperCase() === "CONTRIBUTOR") {
    throw new PostRefused(
      "A contributor can't publish on Hashnode. Ask the blog's owner to make you an editor.",
    );
  }
}

const props = {
  token: PieceAuth.SecretText({
    displayName: "Personal access token",
    description:
      "It lets Masthead publish in your name. Hashnode has one kind of token, which can also edit and delete. You can revoke it at any time.",
    required: true,
  }),
  blog: Property.ShortText({
    displayName: "Blog address",
    description: "Where your readers find it.",
    required: true,
  }),
};

export const hashnodeAuth = PieceAuth.CustomAuth({
  description:
    "Masthead publishes with a token that you make on Hashnode. This costs money: posting from outside needs a Pro plan on your blog. 1. In your blog's dashboard, open Billing and choose Upgrade to Pro. 2. Open https://hashnode.com/settings/developer. It is under Account Settings, Developer. 3. Create a new personal access token and copy it into this form. 4. Enter the address where your blog is read, such as yourname.hashnode.dev or your own domain.",
  required: true,
  props,
  ...connectionChecks<HashnodeSignIn>({
    props,
    check: checkBlog,
    account: async (signIn) => {
      const { username } = await meOf(signIn, "username");
      return typeof username === "string"
        ? `@${username} on ${hostOf(signIn)}`
        : "";
    },
  }),
});
