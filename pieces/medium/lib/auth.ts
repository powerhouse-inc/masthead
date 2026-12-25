import { PieceAuth } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { type MediumSignIn, userOf } from "./api.js";

const props = {
  token: PieceAuth.SecretText({
    displayName: "Integration token",
    description:
      "A token you made before. It lets Masthead publish in your name. You can revoke it in the same place.",
    required: true,
  }),
};

export const mediumAuth = PieceAuth.CustomAuth({
  description:
    "Only for people who already have an integration token: Medium gives out no new ones. Yours is in your Medium settings, https://medium.com/me/settings, under Security and apps, then Integration tokens. Without a token, use “Medium (import)”.",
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
