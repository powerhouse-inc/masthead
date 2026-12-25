import { createPiece } from "@powerhousedao/pieces-framework";
import { mediumPublishAction } from "./lib/actions/publish.js";
import { mediumAuth } from "./lib/auth.js";
import { MEDIUM_LOGO } from "./lib/logo.js";

export const medium = createPiece({
  displayName: "Masthead: Medium",
  description:
    "Publishes stories on Medium, with an existing integration token.",
  auth: mediumAuth,
  minimumSupportedRelease: "0.30.0",
  logoUrl: MEDIUM_LOGO,
  authors: [],
  actions: [mediumPublishAction],
  triggers: [],
});

export default medium;
