import { createPiece } from "@powerhousedao/pieces-framework";
import { mastodonPublishAction } from "./lib/actions/publish.js";
import { mastodonAuth } from "./lib/auth.js";
import { MASTODON_LOGO } from "./lib/logo.js";

export const mastodon = createPiece({
  displayName: "Masthead: Mastodon",
  description: "Posts to an account on any Mastodon server.",
  auth: mastodonAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: MASTODON_LOGO,
  authors: [],
  actions: [mastodonPublishAction],
  triggers: [],
});

export default mastodon;
