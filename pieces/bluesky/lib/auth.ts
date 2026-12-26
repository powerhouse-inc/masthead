import { PieceAuth, Property } from "@powerhousedao/pieces-framework";
import { connectionChecks } from "../../shared/connection.js";
import { type BlueskySignIn, signIn } from "./api.js";

// The menu and its labels, as the official app has them, read on 2026-12-25:
// https://github.com/bluesky-social/social-app (src/routes.ts and
// src/screens/Settings/components/AddAppPasswordDialog.tsx)
const props = {
  handle: Property.ShortText({
    displayName: "Handle",
    description:
      "It decides which server gets your app password, so type it exactly.",
    required: true,
  }),
  appPassword: PieceAuth.SecretText({
    displayName: "App password",
    description: "Not your own password.",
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
    "Masthead signs in with an app password. That is free, and you can delete it in Bluesky at any time. 1. Open https://bsky.app/settings/app-passwords. In Bluesky, it is under Settings, Privacy and security, App passwords. 2. Press Add App Password and name it Masthead. 3. Leave “Allow access to your direct messages” off. 4. Copy the password that is shown into this form. 5. Enter your handle, as your profile shows it after the @, such as name.bsky.social.",
  required: true,
  props,
  ...connectionChecks<BlueskySignIn>({
    props,
    check: signIn,
    account: async (auth) => `@${(await signIn(auth)).handle}`,
  }),
});
