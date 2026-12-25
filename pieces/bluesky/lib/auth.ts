import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { type BlueskySignIn, signIn } from "./api.js";

const props = {
  handle: Property.ShortText({
    displayName: "Handle",
    description:
      "Your name on Bluesky, such as name.bsky.social. You see it on your profile, after the @.",
    required: true,
  }),
  appPassword: PieceAuth.SecretText({
    displayName: "App password",
    description:
      "Not your own password. In Bluesky, open Settings, Privacy and security, then App passwords, and press Add app password. Name it Masthead, leave “Allow access to your direct messages” off, and copy the password shown.",
    required: true,
  }),
  service: Property.ShortText({
    displayName: "Service address",
    description:
      "Leave it empty: Masthead finds your server from your handle. Fill it in only if you run your own server and connecting fails.",
    required: false,
  }),
  language: Property.ShortText({
    displayName: "Language of your posts",
    description:
      "Two letters such as en or de, or up to three of them with commas. Leave it empty to say nothing.",
    required: false,
  }),
};

export const blueskyAuth = PieceAuth.CustomAuth({
  description:
    "Masthead signs in with an app password, which you make in Bluesky and can delete there at any time.",
  required: true,
  props,
  ...connectionChecks<BlueskySignIn>({
    props,
    check: signIn,
    account: async (auth) => `@${(await signIn(auth)).handle}`,
  }),
});
