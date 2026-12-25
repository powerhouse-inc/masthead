import { createPiece } from "@powerhousedao/pieces-framework";
import { blueskyPublishAction } from "./lib/actions/publish.js";
import { blueskyAuth } from "./lib/auth.js";
import { BLUESKY_LOGO } from "./lib/logo.js";

export const bluesky = createPiece({
  displayName: "Masthead: Bluesky",
  description: "Posts to a Bluesky account.",
  auth: blueskyAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: BLUESKY_LOGO,
  authors: [],
  actions: [blueskyPublishAction],
  triggers: [],
});

export default bluesky;
