import { PieceAuth } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { type MediumSignIn, userOf } from "./api.js";

const props = {
  token: PieceAuth.SecretText({
    displayName: "Integration token",
    description:
      "It lets Masthead publish in your name. You can revoke it in the same place.",
    required: true,
  }),
};

export const mediumAuth = PieceAuth.CustomAuth({
  description:
    "Only for people who already have an integration token: Medium gives out no new ones. Without one, use “Medium (import)”. 1. Open https://medium.com/me/settings and choose Security and apps. 2. Open Integration tokens. 3. Copy the token that you made before into this form.",
  required: true,
  props,
  ...connectionChecks<MediumSignIn>({
    props,
    check: userOf,
    account: async (signIn) => {
      const { name, username } = await userOf(signIn);
      return typeof name === "string" && name
        ? `${name} (@${username})`
        : `@${username}`;
    },
  }),
});
